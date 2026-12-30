import type {
  IssueField,
  IssueFieldEditor,
  IssueFieldValue,
  IssueFieldWrite,
} from "@t3tools/contracts/issue";

import { type AdfNode, adfToMarkdown } from "./adf.ts";

const TEXT_LIMIT = 200;
const MAX_OPTIONS = 500;

/** Fields the app already shows its own way, or that hold no short value to show. */
const LEFT_OUT = new Set([
  "summary",
  "description",
  "status",
  "statusCategory",
  "statuscategorychangedate",
  "project",
  "reporter",
  "assignee",
  "labels",
  "created",
  "updated",
  "issuekey",
  "thumbnail",
  "comment",
  "worklog",
  "attachment",
  "issuelinks",
  "issuerestriction",
  "timetracking",
  "timespent",
  "timeestimate",
  "timeoriginalestimate",
  "aggregatetimespent",
  "aggregatetimeestimate",
  "aggregatetimeoriginalestimate",
  "progress",
  "aggregateprogress",
  "workratio",
  "votes",
  "watches",
]);

export interface JiraField {
  readonly id: string;
  readonly name: string;
  readonly custom?: boolean | undefined;
  readonly schema?: { readonly custom?: string | undefined } | null | undefined;
}

/** The fields worth picking, Jira's own before the custom ones. */
export function pickableFields(fields: ReadonlyArray<JiraField>): IssueField[] {
  return fields
    .filter(
      (field) =>
        !LEFT_OUT.has(field.id) &&
        field.name.trim().length > 0 &&
        !/lexo-rank|devsummary/u.test(field.schema?.custom ?? ""),
    )
    .toSorted(
      (a, b) =>
        Number(a.custom === true) - Number(b.custom === true) || a.name.localeCompare(b.name),
    )
    .map(({ id, name }) => ({ id, name: name.trim() }));
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function toText(value: unknown): string | null {
  if (typeof value === "string") {
    // Older Jira Software servers write a sprint as its Java object.
    const sprint = /^com\.atlassian\.greenhopper.*[[,]name=([^,\]]*)/u.exec(value)?.[1];
    return (sprint ?? value).replace(/\s+/gu, " ").trim() || null;
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    // A sprint field keeps every sprint the issue went through.
    const running = value.filter((item) => !isRecord(item) || item["state"] !== "closed");
    const texts = (running.length > 0 ? running : value.slice(-1)).map(toText);
    return texts.filter((text) => text !== null).join(", ") || null;
  }
  if (!isRecord(value)) return null;
  if (value["type"] === "doc") return toText(adfToMarkdown(value as unknown as AdfNode));
  // A linked issue, such as the parent, reads as its key and title.
  if (typeof value["key"] === "string" && isRecord(value["fields"])) {
    return [value["key"], toText(value["fields"]["summary"])].filter(Boolean).join(" ");
  }
  const own = value["displayName"] ?? value["name"] ?? value["value"] ?? value["title"];
  const text = isRecord(own) ? null : toText(own);
  const child = toText(value["child"]);
  return text !== null && child !== null ? `${text} / ${child}` : text;
}

/** The chosen fields in the order they were chosen, an empty one included. */
export function fieldValues(
  chosen: ReadonlyArray<string>,
  values: Readonly<Record<string, unknown>>,
  names: Readonly<Record<string, string>> | undefined,
): IssueFieldValue[] {
  return chosen.flatMap((id) => {
    // Jira names only the fields it knows, so one deleted since it was chosen drops out.
    const name = names?.[id]?.trim();
    if (!name) return [];
    const raw = values[id];
    const text = toText(raw);
    const value = text === null ? null : text.slice(0, TEXT_LIMIT);
    const kind =
      typeof raw === "number"
        ? ("number" as const)
        : value !== null && /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2}))?$/u.test(value)
          ? ("date" as const)
          : ("text" as const);
    return [{ id, name, kind, value }];
  });
}

/** Jira offers no empty choice for these, though it does not say they are required. */
const NEVER_EMPTY = new Set(["issuetype", "priority"]);

function editorKind(
  schema: Readonly<Record<string, unknown>>,
  options: ReadonlyArray<unknown>,
): IssueFieldEditor["kind"] | null {
  const { type, items, custom } = schema;
  if (type === "option-with-child" || items === "option-with-child") return null;
  if (options.length > 0) return type === "array" ? "options" : "option";
  if (type === "number") return "number";
  if (type === "date") return "date";
  // Other string fields hold rich text, or belong to an add-on with its own format.
  return type === "string" && typeof custom === "string" && custom.endsWith(":textfield")
    ? "text"
    : null;
}

/** How this account may change each field, from Jira's `editmeta`. A field missing here is read-only. */
export function fieldEditors(
  editmeta: unknown,
  values: Readonly<Record<string, unknown>>,
): ReadonlyMap<string, IssueFieldEditor> {
  const editors = new Map<string, IssueFieldEditor>();
  const metas = isRecord(editmeta) && isRecord(editmeta["fields"]) ? editmeta["fields"] : {};
  for (const [id, meta] of Object.entries(metas)) {
    if (LEFT_OUT.has(id) || !isRecord(meta) || !isRecord(meta["schema"])) continue;
    const { operations, allowedValues } = meta;
    // Jira can list no operation for the issue type, yet takes a write of a type it allows.
    if (id !== "issuetype" && Array.isArray(operations) && !operations.includes("set")) continue;
    const options = (Array.isArray(allowedValues) ? allowedValues : []).flatMap((option) => {
      if (!isRecord(option) || option["disabled"] === true) return [];
      const label = toText(option["name"] ?? option["value"]);
      return typeof option["id"] === "string" && label !== null
        ? [{ id: option["id"], label }]
        : [];
    });
    const kind = editorKind(meta["schema"], options);
    if (kind === null) continue;
    if (id === "issuetype" && options.length < 2) continue;
    const raw = values[id];
    const current = (Array.isArray(raw) ? raw : [raw]).flatMap((value) => {
      const own = isRecord(value) ? value["id"] : value;
      return own === null || own === undefined || own === "" ? [] : [String(own)];
    });
    editors.set(id, {
      kind,
      values: current,
      options,
      clearable: meta["required"] !== true && !NEVER_EMPTY.has(id),
    });
  }
  return editors;
}

export function withEditors(
  fields: ReadonlyArray<IssueFieldValue>,
  editors: ReadonlyMap<string, IssueFieldEditor>,
): IssueFieldValue[] {
  return fields.map((field) => {
    const edit = editors.get(field.id);
    return edit === undefined
      ? field
      : { ...field, edit: { ...edit, options: edit.options.slice(0, MAX_OPTIONS) } };
  });
}

/** The value Jira takes for a write, or why it cannot be written. */
export function fieldPayload(
  { id, values }: IssueFieldWrite,
  editor: IssueFieldEditor | undefined,
): { readonly payload: unknown } | { readonly refusal: string } {
  if (editor === undefined) return { refusal: `This issue's ${id} cannot be changed from here.` };
  const { kind, options } = editor;
  if (values.length === 0) {
    return editor.clearable
      ? { payload: kind === "options" ? [] : null }
      : { refusal: `This issue's ${id} cannot be empty.` };
  }
  if (kind !== "options" && values.length > 1) return { refusal: `${id} takes one value.` };
  if (kind === "option" || kind === "options") {
    const picked: { readonly id: string }[] = [];
    for (const value of values) {
      const option =
        options.find((each) => each.id === value) ??
        options.find((each) => each.label.toLowerCase() === value.toLowerCase());
      if (option === undefined) return { refusal: `"${value}" is not a choice for ${id}.` };
      picked.push({ id: option.id });
    }
    return { payload: kind === "options" ? picked : picked[0] };
  }
  const [value = ""] = values;
  if (kind === "number") {
    const number = Number(value);
    return Number.isFinite(number)
      ? { payload: number }
      : { refusal: `"${value}" is not a number.` };
  }
  if (kind === "date" && !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    return { refusal: `Write ${id} as YYYY-MM-DD.` };
  }
  return { payload: value };
}
