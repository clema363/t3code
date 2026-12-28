import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { IssueBoardColumn } from "@t3tools/contracts/issue";
import { useGT, useMessages } from "gt-react";
import { useContext, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "~/lib/utils";
import { useServerConfigs } from "~/state/entities";
import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";

import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import {
  PullRequestActorAvatar,
  PullRequestLabelChip,
} from "../pullRequest/pullRequestPresentation";
import { toastManager } from "../ui/toast";
import {
  ISSUE_BOARD_COLUMN_LABELS,
  issueBoardCards,
  issueBoardTargetState,
  type IssueBoardMove,
} from "./issueBoard.logic";
import { IssueStateGlyph } from "./issuePresentation";
import type { IssueRowTarget } from "./IssueRow";

/** One tracker's issues by workflow stage. Dropping a card moves the issue in the tracker itself. */
export function IssueBoard({
  rows,
  selected,
  partial,
  onSelect,
}: {
  rows: ReadonlyArray<EnvironmentIssueEntry>;
  selected: EnvironmentIssueEntry | null;
  /** More rows can be loaded, so the counts are of what is shown. */
  partial: boolean;
  onSelect: (entry: IssueRowTarget) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const setState = useAtomCommand(issueEnvironment.setState, { reportFailure: false });
  const [moves, setMoves] = useState<ReadonlyMap<string, IssueBoardMove>>(new Map());
  const [draggedUrl, setDraggedUrl] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );
  const configs = useServerConfigs();
  const chosenFor = ({ environmentId, projectId }: EnvironmentIssueEntry) => {
    const settings = configs.get(environmentId)?.settings;
    return (
      settings?.projectSettingsOverrides[projectId]?.issueBoardColumns ??
      settings?.issueBoardColumns
    );
  };
  const cards = issueBoardCards(rows, moves, chosenFor);
  const dragged = rows.find((row) => row.url === draggedUrl);

  const move = async (entry: EnvironmentIssueEntry, column: IssueBoardColumn) => {
    const { environmentId, projectId, tracker, host, scope, key, url, displayKey } = entry;
    const placed: IssueBoardMove = { column, updatedAt: entry.updatedAt };
    setMoves((current) => new Map(current).set(url, placed));
    const refuse = (description: string) => {
      setMoves((current) => {
        if (current.get(url) !== placed) return current;
        const next = new Map(current);
        next.delete(url);
        return next;
      });
      toastManager.add({
        type: "error",
        title: gt`${{ displayKey }} could not be moved`,
        description,
      });
    };
    const reference = { projectId, tracker, host, scope, key };
    // A listing does not carry the moves the workflow allows from here; the issue itself does.
    const detail = await executeAtomQuery(
      registry,
      issueEnvironment.detail({ environmentId, input: reference }),
      { refresh: true, reportFailure: false },
    );
    if (detail._tag === "Failure") {
      refuse(readableFailure(squashAtomCommandFailure(detail), gt`The tracker refused it.`));
      return;
    }
    const target = issueBoardTargetState(detail.value.states, column, chosenFor(entry));
    if (target === undefined) {
      const state = detail.value.state.name;
      const columnName = m(ISSUE_BOARD_COLUMN_LABELS[column]);
      refuse(gt`Its workflow has no move from "${{ state }}" to "${{ columnName }}".`);
      return;
    }
    const result = await setState({ environmentId, input: { ...reference, state: target.name } });
    if (result._tag === "Failure") {
      refuse(readableFailure(squashAtomCommandFailure(result), gt`The tracker refused it.`));
      return;
    }
    refreshIssueLists(environmentId);
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDraggedUrl(null);
    const entry = rows.find((row) => row.url === active.id);
    const column = IssueBoardColumn.literals.find((each) => each === over?.id);
    if (entry === undefined || column === undefined || cards[column].includes(entry)) return;
    void move(entry, column);
  };

  return (
    <DndContext
      sensors={sensors}
      onDragStart={({ active }) => setDraggedUrl(String(active.id))}
      onDragCancel={() => setDraggedUrl(null)}
      onDragEnd={onDragEnd}
    >
      <div className="flex gap-3 overflow-x-auto px-1 py-2">
        {IssueBoardColumn.literals.map((column) => (
          <BoardColumn
            key={column}
            column={column}
            label={m(ISSUE_BOARD_COLUMN_LABELS[column])}
            count={`${cards[column].length}${partial ? "+" : ""}`}
          >
            {cards[column].map((entry) => (
              <BoardCard
                key={entry.url}
                entry={entry}
                selected={entry === selected}
                onSelect={onSelect}
              />
            ))}
          </BoardColumn>
        ))}
      </div>
      {createPortal(
        <DragOverlay className="pointer-events-none" dropAnimation={null} zIndex={100}>
          {dragged ? (
            <div className="rounded-lg border bg-popover p-2.5 shadow-lg">
              <BoardCardContent entry={dragged} />
            </div>
          ) : null}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}

function BoardColumn({
  column,
  label,
  count,
  children,
}: {
  column: IssueBoardColumn;
  label: string;
  count: string;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column });
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      className={cn(
        "flex min-h-48 min-w-36 flex-1 basis-0 flex-col gap-2 rounded-xl bg-muted/40 p-2",
        isOver && "bg-accent ring-1 ring-ring",
      )}
    >
      <h3 className="flex items-center justify-between gap-2 px-1 text-xs font-medium">
        <span className="truncate">{label}</span>
        <span className="text-muted-foreground tabular-nums">{count}</span>
      </h3>
      {children}
    </section>
  );
}

function BoardCard({
  entry,
  selected,
  onSelect,
}: {
  entry: EnvironmentIssueEntry;
  selected: boolean;
  onSelect: (entry: IssueRowTarget) => void;
}) {
  const canMove = useAtomValue(issueEnvironment.setState.permissionAtom(entry.environmentId));
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: entry.url, disabled: !canMove });
  return (
    <button
      ref={setNodeRef}
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(entry)}
      className={cn(
        "w-full rounded-lg border bg-background p-2.5 text-start hover:border-ring/50",
        selected && "border-ring",
        isDragging && "opacity-40",
      )}
      {...listeners}
    >
      <BoardCardContent entry={entry} />
    </button>
  );
}

function BoardCardContent({ entry }: { entry: EnvironmentIssueEntry }) {
  return (
    <span className="flex flex-col gap-2">
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <IssueStateGlyph state={entry.state} />
        <span className="truncate">{entry.displayKey}</span>
        <span className="ms-auto flex shrink-0 items-center -space-x-1">
          {entry.assignees.slice(0, 3).map((assignee) => (
            <PullRequestActorAvatar
              key={assignee.login}
              actor={assignee}
              className="ring-1 ring-background"
            />
          ))}
        </span>
      </span>
      <span dir={textDirection(entry.title)} className="line-clamp-3 text-sm">
        {entry.title}
      </span>
      {entry.labels.length > 0 ? (
        <span className="flex flex-wrap gap-1">
          {entry.labels.slice(0, 3).map((label) => (
            <PullRequestLabelChip key={label.name} label={label} />
          ))}
        </span>
      ) : null}
    </span>
  );
}
