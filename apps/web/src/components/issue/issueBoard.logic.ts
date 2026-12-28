import type { IssueBoardColumn, IssueListEntry, IssueState } from "@t3tools/contracts/issue";
import type { IssueBoardColumns } from "@t3tools/contracts/settings";
import { msg, type Msg } from "gt-react";

export const ISSUE_BOARD_COLUMN_LABELS = {
  backlog: msg({ context: "issue board column" })`Backlog`,
  todo: msg({ context: "issue board column" })`To do`,
  "in-progress": msg({ context: "issue board column" })`In progress`,
  review: msg({ context: "issue board column" })`Review`,
  done: msg({ context: "issue board column" })`Done`,
  canceled: msg({ context: "issue board column" })`Canceled`,
} as const satisfies Record<IssueBoardColumn, string | Msg>;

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
    "ready for dev",
    "ready for development",
    "selected for development",
    "a faire",
    "ouvert",
    "nouveau",
    "pret",
    "pret pour dev",
    "pret pour le dev",
    "selectionne pour le developpement",
  ].map((name) => [name, "todo"] as const),
  ...[
    "review",
    "in review",
    "to review",
    "ready for review",
    "code review",
    "peer review",
    "qa",
    "in qa",
    "testing",
    "in test",
    "to test",
    "ready for test",
    "revue",
    "en revue",
    "revue de code",
    "a relire",
    "relecture",
    "en relecture",
    "a tester",
    "en test",
    "en recette",
    "a valider",
    "en validation",
  ].map((name) => [name, "review"] as const),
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

/**
 * The column chosen for the state in Settings, else the one its name says. An open state with a
 * name nobody knows ("Blocked") is work under way.
 */
export function issueBoardColumn(
  state: IssueState,
  chosen: IssueBoardColumns = {},
): IssueBoardColumn {
  const column = chosen[state.name];
  if (column !== undefined) return column;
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
  chosen?: IssueBoardColumns,
): IssueState | undefined {
  return states.find((state) => issueBoardColumn(state, chosen) === column);
}

export interface IssueBoardMove {
  readonly column: IssueBoardColumn;
  /** The row the card was dropped from: once the tracker answers a newer one, that one is right. */
  readonly updatedAt: string;
}

export function issueBoardCards<Entry extends Pick<IssueListEntry, "state" | "updatedAt" | "url">>(
  rows: ReadonlyArray<Entry>,
  moves: ReadonlyMap<string, IssueBoardMove>,
  chosenFor: (row: Entry) => IssueBoardColumns | undefined = () => undefined,
): Readonly<Record<IssueBoardColumn, ReadonlyArray<Entry>>> {
  const cards: Record<IssueBoardColumn, Entry[]> = {
    backlog: [],
    todo: [],
    "in-progress": [],
    review: [],
    done: [],
    canceled: [],
  };
  for (const row of rows) {
    const move = moves.get(row.url);
    cards[
      move?.updatedAt === row.updatedAt ? move.column : issueBoardColumn(row.state, chosenFor(row))
    ].push(row);
  }
  return cards;
}
