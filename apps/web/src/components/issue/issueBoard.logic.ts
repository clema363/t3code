import type { IssueListEntry, IssueState } from "@t3tools/contracts/issue";

export const ISSUE_BOARD_COLUMNS = ["backlog", "todo", "in-progress", "done", "canceled"] as const;
export type IssueBoardColumn = (typeof ISSUE_BOARD_COLUMNS)[number];

/** Workflow names in English and French, as `normalized` spells them. */
const COLUMN_BY_STATE_NAME = new Map<string, IssueBoardColumn>([
  ...["backlog", "triage", "icebox", "a trier"].map((name) => [name, "backlog"] as const),
  ...[
    "to do",
    "todo",
    "open",
    "opened",
    "reopened",
    "new",
    "ready",
    "selected for development",
    "a faire",
    "ouvert",
    "nouveau",
    "pret",
    "selectionne pour le developpement",
  ].map((name) => [name, "todo"] as const),
  ...[
    "canceled",
    "cancelled",
    "won't do",
    "won't fix",
    "rejected",
    "declined",
    "duplicate",
    "abandoned",
    "annule",
    "annulee",
    "rejete",
    "refuse",
    "abandonne",
  ].map((name) => [name, "canceled"] as const),
]);

const normalized = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replaceAll("’", "'")
    .trim()
    .toLowerCase();

/** An open state with a name of its own ("In review") is work under way. */
export function issueBoardColumn(state: IssueState): IssueBoardColumn {
  const named = COLUMN_BY_STATE_NAME.get(normalized(state.name));
  if (state.category === "open") {
    return named === undefined || named === "canceled" ? "in-progress" : named;
  }
  const stopped = state.closeReason !== undefined && state.closeReason !== "completed";
  return stopped || named === "canceled" ? "canceled" : "done";
}

/** The state a drop on `column` asks for, among those the tracker lets the issue move to. */
export function issueBoardTargetState(
  states: ReadonlyArray<IssueState>,
  column: IssueBoardColumn,
): IssueState | undefined {
  return states.find((state) => issueBoardColumn(state) === column);
}

export interface IssueBoardMove {
  readonly column: IssueBoardColumn;
  /** The row the card was dropped from: once the tracker answers a newer one, that one is right. */
  readonly updatedAt: string;
}

export function issueBoardCards<Entry extends Pick<IssueListEntry, "state" | "updatedAt" | "url">>(
  rows: ReadonlyArray<Entry>,
  moves: ReadonlyMap<string, IssueBoardMove>,
): Readonly<Record<IssueBoardColumn, ReadonlyArray<Entry>>> {
  const cards: Record<IssueBoardColumn, Entry[]> = {
    backlog: [],
    todo: [],
    "in-progress": [],
    done: [],
    canceled: [],
  };
  for (const row of rows) {
    const move = moves.get(row.url);
    cards[move?.updatedAt === row.updatedAt ? move.column : issueBoardColumn(row.state)].push(row);
  }
  return cards;
}
