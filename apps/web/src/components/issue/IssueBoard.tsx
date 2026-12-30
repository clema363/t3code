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
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleEllipsisIcon,
  CircleIcon,
  CircleSlashIcon,
  ContrastIcon,
} from "lucide-react";
import { useContext, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "~/lib/utils";
import { useServerConfigs } from "~/state/entities";
import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";

import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import {
  PullRequestActorAvatar,
  PullRequestLabelChip,
} from "../pullRequest/pullRequestPresentation";
import { ScrollArea } from "../ui/scroll-area";
import { toastManager } from "../ui/toast";
import {
  ISSUE_BOARD_COLUMN_LABELS,
  issueBoardCards,
  issueBoardTargetState,
  type IssueBoardMove,
} from "./issueBoard.logic";
import type { IssueRowTarget } from "./IssueRow";

const COLUMN_LOOKS = {
  backlog: { Icon: CircleDashedIcon, tone: "text-muted-foreground", surface: "bg-muted" },
  spec: { Icon: CircleEllipsisIcon, tone: "text-info", surface: "bg-info/6" },
  todo: { Icon: CircleIcon, tone: "text-muted-foreground", surface: "bg-muted" },
  "in-progress": { Icon: ContrastIcon, tone: "text-warning", surface: "bg-warning/6" },
  review: { Icon: CircleDotIcon, tone: "text-success", surface: "bg-success/6" },
  done: {
    Icon: CircleCheckIcon,
    tone: PULL_REQUEST_STATE_PRESENTATION.merged.toneClassName,
    surface: "bg-violet-500/6",
  },
  canceled: { Icon: CircleSlashIcon, tone: "text-muted-foreground", surface: "bg-muted" },
} as const satisfies Record<IssueBoardColumn, unknown>;

/** Several statuses can share a column; a card names its own when most of the column has another. */
function commonStateName(entries: ReadonlyArray<EnvironmentIssueEntry>): string | undefined {
  const counts = new Map<string, number>();
  for (const { state } of entries) counts.set(state.name, (counts.get(state.name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** One project's issues by workflow stage. Dropping a card moves the issue in the tracker itself. */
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
  const settingFor = <Key extends "issueBoardColumns" | "issueBoardHiddenColumns">(
    { environmentId, projectId }: EnvironmentIssueEntry,
    key: Key,
  ) => {
    const settings = configs.get(environmentId)?.settings;
    return settings?.projectSettingsOverrides[projectId]?.[key] ?? settings?.[key];
  };
  const chosenFor = (entry: EnvironmentIssueEntry) => settingFor(entry, "issueBoardColumns");
  const cards = issueBoardCards(rows, moves, chosenFor);
  const [first] = rows;
  const hidden = (first && settingFor(first, "issueBoardHiddenColumns")) ?? [];
  const [toggled, setToggled] = useState<ReadonlyMap<IssueBoardColumn, boolean>>(new Map());
  const isOpen = (column: IssueBoardColumn) =>
    toggled.get(column) ?? (cards[column].length > 0 && !hidden.includes(column));
  const countOf = (column: IssueBoardColumn) => `${cards[column].length}${partial ? "+" : ""}`;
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
      <div className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden [&::-webkit-scrollbar]:h-(--app-scrollbar-width)">
        <div className="flex h-full gap-2">
          {IssueBoardColumn.literals.map((column) => {
            const usual = commonStateName(cards[column]);
            const open = isOpen(column);
            return (
              <BoardColumn
                key={column}
                column={column}
                label={m(ISSUE_BOARD_COLUMN_LABELS[column])}
                count={countOf(column)}
                open={open}
                onToggle={() => setToggled((current) => new Map(current).set(column, !open))}
              >
                {cards[column].map((entry) => (
                  <BoardCard
                    key={entry.url}
                    entry={entry}
                    showState={entry.state.name !== usual}
                    selected={entry === selected}
                    onSelect={onSelect}
                  />
                ))}
              </BoardColumn>
            );
          })}
        </div>
      </div>
      {createPortal(
        <DragOverlay className="pointer-events-none" dropAnimation={null} zIndex={100}>
          {dragged ? (
            <div className="rounded-lg border bg-popover px-2.5 py-2 shadow-lg">
              <BoardCardContent entry={dragged} showState={false} />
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
  open,
  onToggle,
  children,
}: {
  column: IssueBoardColumn;
  label: string;
  count: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column });
  const surface = isOver ? "bg-accent" : COLUMN_LOOKS[column].surface;
  if (!open) {
    return (
      <section ref={setNodeRef} aria-label={label} className="flex w-9 shrink-0">
        <button
          type="button"
          aria-expanded={false}
          onClick={onToggle}
          className={cn(
            "flex w-full flex-col items-center gap-2 rounded-lg py-2.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground",
            surface,
          )}
        >
          <ColumnGlyph column={column} />
          <span className="tabular-nums">{count}</span>
          <span className="font-medium whitespace-nowrap [writing-mode:vertical-rl]">{label}</span>
        </button>
      </section>
    );
  }
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      className={cn("flex min-h-0 max-w-80 min-w-64 flex-1 basis-0 flex-col rounded-lg", surface)}
    >
      <h3 className="shrink-0 text-sm font-medium">
        <button
          type="button"
          aria-expanded
          onClick={onToggle}
          className="flex w-full items-center gap-2 px-3 py-2 text-start"
        >
          <ColumnGlyph column={column} />
          <span className="truncate">{label}</span>
          <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
        </button>
      </h3>
      {/* A sideways swipe over a column still moves the board. */}
      <ScrollArea
        className="flex-1 [&>[data-slot=scroll-area-viewport]]:overscroll-x-auto"
        scrollFade
        observeContent
        focusRing={false}
      >
        <div className="flex flex-col gap-1.5 px-1.5 pb-1.5">{children}</div>
      </ScrollArea>
    </section>
  );
}

function ColumnGlyph({ column }: { column: IssueBoardColumn }) {
  const { Icon, tone } = COLUMN_LOOKS[column];
  return <Icon aria-hidden className={cn("size-3.5 shrink-0", tone)} />;
}

function BoardCard({
  entry,
  showState,
  selected,
  onSelect,
}: {
  entry: EnvironmentIssueEntry;
  showState: boolean;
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
        "w-full shrink-0 rounded-lg border bg-card px-2.5 py-2 text-start hover:border-ring/50",
        selected && "border-ring",
        isDragging && "opacity-40",
      )}
      {...listeners}
    >
      <BoardCardContent entry={entry} showState={showState} />
    </button>
  );
}

function BoardCardContent({
  entry,
  showState,
}: {
  entry: EnvironmentIssueEntry;
  showState: boolean;
}) {
  return (
    <span className="flex flex-col gap-1">
      <span className="flex h-4 items-center gap-1.5 text-xs text-muted-foreground">
        <span className="truncate">{entry.displayKey}</span>
        <span className="ms-auto flex shrink-0 items-center -space-x-1">
          {entry.assignees.slice(0, 3).map((assignee) => (
            <PullRequestActorAvatar
              key={assignee.login}
              actor={assignee}
              className="ring-1 ring-card"
            />
          ))}
        </span>
      </span>
      <span dir={textDirection(entry.title)} className="line-clamp-2 text-sm font-medium">
        {entry.title}
      </span>
      {showState || entry.labels.length > 0 ? (
        <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          {showState ? <span className="me-1 truncate">{entry.state.name}</span> : null}
          {entry.labels.slice(0, 3).map((label) => (
            <PullRequestLabelChip key={label.name} label={label} />
          ))}
        </span>
      ) : null}
    </span>
  );
}
