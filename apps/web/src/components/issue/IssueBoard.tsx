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
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { IssueBoardColumn } from "@t3tools/contracts/issue";
import type { ProjectIconColor } from "@t3tools/contracts/project";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { ChevronRightIcon, EllipsisIcon, EyeOffIcon, PlusIcon, Settings2Icon } from "lucide-react";
import { useContext, useState } from "react";
import { createPortal } from "react-dom";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";

import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { pullRequestLabelColor } from "../pullRequest/pullRequestList.logic";
import { PullRequestActorAvatar } from "../pullRequest/pullRequestPresentation";
import { useProjectSettingsKey } from "../settings/useSettingsProjectGroups";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { ScrollArea } from "../ui/scroll-area";
import { toastManager } from "../ui/toast";
import {
  DEFAULT_ISSUE_BOARD_COLUMN_COLORS,
  ISSUE_BOARD_COLUMN_LABELS,
  issueBoardCards,
  issueBoardTargetState,
  type IssueBoardMove,
} from "./issueBoard.logic";
import { IssueColumnGlyph } from "./IssueColumnGlyph";
import { IssueCardPill, IssueFieldChips } from "./IssueFieldValues";
import type { IssueRowTarget } from "./IssueRow";
import { useProjectIssueSetting } from "./useProjectIssueSetting";

/** Several statuses can share a column; a card names its own when most of the column has another. */
function commonStateName(entries: ReadonlyArray<EnvironmentIssueEntry>): string | undefined {
  const counts = new Map<string, number>();
  for (const { state } of entries) counts.set(state.name, (counts.get(state.name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** One project's issues by workflow stage; `rows` is never empty. Dropping a card moves the issue in the tracker itself. */
export function IssueBoard({
  environmentId,
  projectId,
  rows,
  selected,
  partial,
  onSelect,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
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
  const chosenColumns = useProjectIssueSetting(
    environmentId,
    projectId,
    "issueBoardColumns",
  )?.value;
  const hiddenSetting = useProjectIssueSetting(environmentId, projectId, "issueBoardHiddenColumns");
  const hidden = hiddenSetting?.value ?? [];
  const colors = {
    ...DEFAULT_ISSUE_BOARD_COLUMN_COLORS,
    ...useProjectIssueSetting(environmentId, projectId, "issueBoardColumnColors")?.value,
  };
  const cards = issueBoardCards(rows, moves, chosenColumns);
  const openNewThread = useNewThreadHandler();
  const settingsKey = useProjectSettingsKey()(environmentId, projectId);
  const canWrite = useAtomValue(issueEnvironment.setState.permissionAtom(environmentId));
  const [toggled, setToggled] = useState<ReadonlyMap<IssueBoardColumn, boolean>>(new Map());
  const isOpen = (column: IssueBoardColumn) =>
    toggled.get(column) ?? (cards[column].length > 0 && !hidden.includes(column));
  const openColumns = IssueBoardColumn.literals.filter(isOpen);
  const closedColumns = IssueBoardColumn.literals.filter((column) => !isOpen(column));
  const setOpen = (column: IssueBoardColumn, open: boolean) => {
    setToggled((current) => new Map(current).set(column, open));
    if (hidden.includes(column) !== open) return;
    const next = IssueBoardColumn.literals.filter((each) =>
      each === column ? !open : hidden.includes(each),
    );
    hiddenSetting?.save(next.length === 0 ? null : next);
  };
  const countOf = (column: IssueBoardColumn) => `${cards[column].length}${partial ? "+" : ""}`;
  const dragged = rows.find((row) => row.url === draggedUrl);
  const draggedColumn =
    dragged && IssueBoardColumn.literals.find((column) => cards[column].includes(dragged));

  const move = async (entry: EnvironmentIssueEntry, column: IssueBoardColumn) => {
    const { tracker, host, scope, key, url, displayKey } = entry;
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
    const target = issueBoardTargetState(detail.value.states, column, chosenColumns);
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
          {openColumns.map((column) => {
            const usual = commonStateName(cards[column]);
            const label = m(ISSUE_BOARD_COLUMN_LABELS[column]);
            return (
              <BoardColumn
                key={column}
                column={column}
                color={colors[column]}
                label={label}
                count={countOf(column)}
                actions={
                  <>
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button
                            size="icon-xs"
                            variant="ghost-muted"
                            aria-label={gt`Options for ${{ column: label }}`}
                          />
                        }
                      >
                        <EllipsisIcon aria-hidden />
                      </MenuTrigger>
                      <MenuPopup align="end">
                        <MenuItem
                          disabled={openColumns.length === 1}
                          onClick={() => setOpen(column, false)}
                        >
                          <EyeOffIcon aria-hidden />
                          <T>Hide column</T>
                        </MenuItem>
                        {settingsKey === undefined ? null : (
                          <MenuItem
                            render={
                              <Link
                                to="/settings/projects"
                                search={{ project: settingsKey, machine: undefined }}
                                hash="project-issues"
                              />
                            }
                          >
                            <Settings2Icon aria-hidden />
                            {gt`Configure the board`}
                          </MenuItem>
                        )}
                      </MenuPopup>
                    </Menu>
                    {canWrite ? (
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt`New issue in ${{ column: label }}`}
                        onClick={() =>
                          void openNewThread(scopeProjectRef(environmentId, projectId), {
                            prompt: gt`Help me write a new issue for the "${{ column: label }}" column. Ask me what I need, read the code it touches, then propose a complete issue.`,
                          })
                        }
                      >
                        <PlusIcon aria-hidden />
                      </Button>
                    ) : null}
                  </>
                }
              >
                {cards[column].map((entry) => (
                  <BoardCard
                    key={entry.url}
                    entry={entry}
                    glyph={<IssueColumnGlyph column={column} color={colors[column]} />}
                    showState={entry.state.name !== usual}
                    selected={entry === selected}
                    canMove={canWrite}
                    onSelect={onSelect}
                  />
                ))}
              </BoardColumn>
            );
          })}
          {closedColumns.length > 0 ? (
            <Collapsible defaultOpen className="w-68 shrink-0">
              <CollapsibleTrigger className="flex h-10 items-center gap-1.5 px-2 text-sm font-medium [&_svg]:rtl:-scale-x-100 data-panel-open:[&_svg]:rotate-90">
                <ChevronRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
                <T>Hidden columns</T>
              </CollapsibleTrigger>
              <CollapsiblePanel animate={false}>
                <div className="flex flex-col gap-2 p-px">
                  {closedColumns.map((column) => (
                    <HiddenColumn
                      key={column}
                      column={column}
                      color={colors[column]}
                      label={m(ISSUE_BOARD_COLUMN_LABELS[column])}
                      count={countOf(column)}
                      onShow={() => setOpen(column, true)}
                    />
                  ))}
                </div>
              </CollapsiblePanel>
            </Collapsible>
          ) : null}
        </div>
      </div>
      {createPortal(
        <DragOverlay className="pointer-events-none" dropAnimation={null} zIndex={100}>
          {dragged ? (
            <div className="rounded-lg border bg-popover px-3 py-2.5 shadow-lg">
              <BoardCardContent
                entry={dragged}
                glyph={
                  draggedColumn ? (
                    <IssueColumnGlyph column={draggedColumn} color={colors[draggedColumn]} />
                  ) : null
                }
                showState={false}
              />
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
  color,
  label,
  count,
  actions,
  children,
}: {
  column: IssueBoardColumn;
  color: ProjectIconColor;
  label: string;
  count: string;
  actions: React.ReactNode;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column });
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      className={cn(
        "flex min-h-0 w-68 shrink-0 flex-col rounded-lg",
        isOver ? "bg-accent ring-1 ring-inset ring-ring/50" : "bg-accent/60",
      )}
    >
      <div className="flex h-10 shrink-0 items-center gap-0.5 ps-3 pe-1.5">
        <h3 className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
          <IssueColumnGlyph column={column} color={color} />
          <span className="truncate">{label}</span>
          <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
        </h3>
        {actions}
      </div>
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

function HiddenColumn({
  column,
  color,
  label,
  count,
  onShow,
}: {
  column: IssueBoardColumn;
  color: ProjectIconColor;
  label: string;
  count: string;
  onShow: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column });
  return (
    <button
      ref={setNodeRef}
      type="button"
      aria-label={`${label} ${count}`}
      onClick={onShow}
      className={cn(
        "flex h-9 w-full items-center gap-2.5 rounded-lg border px-3 text-sm shadow-xs hover:border-ring/50",
        isOver ? "bg-accent" : "bg-card",
      )}
    >
      <IssueColumnGlyph column={column} color={color} />
      <span className="min-w-0 flex-1 truncate text-start font-medium">{label}</span>
      <span className="text-muted-foreground tabular-nums">{count}</span>
    </button>
  );
}

function BoardCard({
  entry,
  glyph,
  showState,
  selected,
  canMove,
  onSelect,
}: {
  entry: EnvironmentIssueEntry;
  glyph: React.ReactNode;
  showState: boolean;
  selected: boolean;
  canMove: boolean;
  onSelect: (entry: IssueRowTarget) => void;
}) {
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: entry.url, disabled: !canMove });
  return (
    <button
      ref={setNodeRef}
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(entry)}
      className={cn(
        "w-full shrink-0 rounded-lg border bg-card px-3 py-2.5 text-start shadow-xs hover:border-ring/50",
        selected && "border-ring",
        isDragging && "opacity-40",
      )}
      {...listeners}
    >
      <BoardCardContent entry={entry} glyph={glyph} showState={showState} />
    </button>
  );
}

function createdDay(createdAt: string, locale: string | undefined): string {
  const created = new Date(createdAt);
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    ...(created.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  }).format(created);
}

function BoardCardContent({
  entry,
  glyph,
  showState,
}: {
  entry: EnvironmentIssueEntry;
  glyph: React.ReactNode;
  showState: boolean;
}) {
  const locale = useFormattingLocale();
  const date = createdDay(entry.createdAt, locale);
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
      <span className="flex gap-2">
        <span className="flex h-5 shrink-0 items-center">{glyph}</span>
        <span
          dir={textDirection(entry.title)}
          className="line-clamp-2 min-w-0 text-sm leading-5 font-medium"
        >
          {entry.title}
        </span>
      </span>
      {showState ||
      entry.labels.length > 0 ||
      entry.fields?.some((field) => field.value !== null) ? (
        <span className="mt-1 flex flex-wrap items-center gap-1">
          {showState ? (
            <IssueCardPill>
              <span className="truncate">{entry.state.name}</span>
            </IssueCardPill>
          ) : null}
          <IssueFieldChips card fields={entry.fields} state={entry.state} />
          {entry.labels.slice(0, 3).map((label) => (
            <IssueCardPill key={label.name}>
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full bg-muted-foreground"
                style={{ backgroundColor: pullRequestLabelColor(label.color) ?? undefined }}
              />
              <span className="truncate" dir={textDirection(label.name)}>
                {label.name}
              </span>
            </IssueCardPill>
          ))}
        </span>
      ) : null}
      <span className="mt-1 text-xs text-muted-foreground">
        <T>
          Created <Var>{date}</Var>
        </T>
      </span>
    </span>
  );
}
