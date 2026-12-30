import type { IssueState } from "@t3tools/contracts/issue";
import { describe, expect, it } from "vite-plus/test";

import { issueBoardCards, issueBoardColumn, issueBoardTargetState } from "./issueBoard.logic";

const open = (name: string): IssueState => ({ category: "open", name });
const closed = (name: string, closeReason?: string): IssueState => ({
  category: "closed",
  name,
  ...(closeReason === undefined ? {} : { closeReason }),
});

describe("issue board", () => {
  it.each([
    [open("Backlog"), "backlog"],
    [open("À affiner"), "spec"],
    [open("To Do"), "todo"],
    [open("À faire"), "todo"],
    [open("En cours"), "in-progress"],
    [open("In Review"), "review"],
    [open("À tester"), "review"],
    [open("Blocked"), "in-progress"],
    [closed("Terminé(e)"), "done"],
    [closed("Annulé"), "canceled"],
    [closed("Won’t do"), "canceled"],
    [closed("Closed", "not_planned"), "canceled"],
    [closed("Closed", "completed"), "done"],
  ] as const)("puts %o in %s", (state, column) => {
    expect(issueBoardColumn(state)).toBe(column);
  });

  it("follows the columns chosen for the project over the state's name", () => {
    const chosen = { "Ready to Ship": "review", Blocked: "todo" } as const;
    expect(issueBoardColumn(open("Blocked"), chosen)).toBe("todo");
    const states = [open("In Progress"), closed("Ready to Ship"), closed("Done")];
    expect(issueBoardTargetState(states, "review", chosen)?.name).toBe("Ready to Ship");
    expect(issueBoardTargetState(states, "done", chosen)?.name).toBe("Done");
  });

  it("offers no state for a column the workflow cannot reach", () => {
    const states = [open("To Do"), open("In Progress"), closed("Done")];
    expect(issueBoardTargetState(states, "done")?.name).toBe("Done");
    expect(issueBoardTargetState(states, "canceled")).toBeUndefined();
  });

  it("keeps a dropped card in place only until the tracker answers a newer row", () => {
    const row = { url: "https://x/ENG-1", state: open("To Do"), updatedAt: "2026-01-01T00:00:00Z" };
    const moves = new Map([[row.url, { column: "done", updatedAt: row.updatedAt } as const]]);
    expect(issueBoardCards([row], moves).done).toEqual([row]);

    const reopened = { ...row, updatedAt: "2026-01-02T00:00:00Z" };
    expect(issueBoardCards([reopened], moves).todo).toEqual([reopened]);
  });
});
