import * as Predicate from "effect/Predicate";

const ISSUE_WRITES: Partial<Record<string, (args: IssueWriteArgs) => string>> = {
  create_issue: ({ scope }) => `New issue${scope === undefined ? "" : ` in ${scope}`}`,
  update_issue: ({ target }) => `Change ${target}`,
  comment_on_issue: ({ target, audience }) =>
    `Comment on ${target}${audience === "public" ? ", visible to the customer" : ""}`,
  set_issue_state: ({ target, state }) => `Move ${target} to ${state ?? "another state"}`,
};

interface IssueWriteArgs {
  readonly target: string;
  readonly scope: string | undefined;
  readonly state: string | undefined;
  readonly audience: string | undefined;
}

/**
 * What the person approves when an agent writes to a tracker: the words that will be sent, which
 * neither Claude's nor Codex's own question shows. Undefined for every other tool.
 */
export function issueWriteApprovalPrompt(tool: string, args: unknown): string | undefined {
  const heading = Object.hasOwn(ISSUE_WRITES, tool) ? ISSUE_WRITES[tool] : undefined;
  if (heading === undefined) return undefined;
  const text = (key: string) => {
    const value = Predicate.hasProperty(args, key) ? args[key] : undefined;
    return typeof value === "string" ? value : undefined;
  };
  const names = (key: string) => {
    const value = Predicate.hasProperty(args, key) ? args[key] : undefined;
    return Array.isArray(value) && value.length > 0 ? `${key}: ${value.join(", ")}` : undefined;
  };
  const fields = () => {
    const writes = Predicate.hasProperty(args, "fields") ? args["fields"] : undefined;
    if (!Array.isArray(writes) || writes.length === 0) return undefined;
    return writes
      .map((write: unknown) => {
        const id = Predicate.hasProperty(write, "id") ? String(write.id) : "?";
        const values = Predicate.hasProperty(write, "values") ? write.values : undefined;
        return `${id}: ${Array.isArray(values) && values.length > 0 ? values.join(", ") : "(empty)"}`;
      })
      .join("\n");
  };
  const projectId = text("projectId");
  return [
    heading({
      // The tools read the URL first when both are passed.
      target: text("url") ?? text("key") ?? "an issue",
      scope: text("scope"),
      state: text("state"),
      audience: text("audience"),
    }) + (projectId === undefined ? "" : ` (project ${projectId})`),
    text("title"),
    text("body"),
    names("labels"),
    names("assignees"),
    fields(),
  ]
    .filter((part) => part !== undefined)
    .join("\n\n");
}
