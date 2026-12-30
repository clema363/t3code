import type { IssueFieldValue, IssueState } from "@t3tools/contracts/issue";
import { T } from "gt-react";
import type { ReactNode } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { Badge } from "../ui/badge";

function fieldText({ kind, value }: IssueFieldValue, locale: string | undefined): string {
  if (value === null || kind !== "date") return value ?? "";
  // A date without a time names the same day everywhere.
  const dayOnly = value.length === 10;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    ...(dayOnly ? { timeZone: "UTC" } : { timeStyle: "short" }),
  }).format(new Date(value.replace(/([+-]\d{2})(\d{2})$/u, "$1:$2")));
}

function isOverdue({ id, value }: IssueFieldValue, state: IssueState): boolean {
  if (id !== "duedate" || value === null || state.category === "closed") return false;
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
  return value < today;
}

/** The outlined pill a board card shows its labels and fields in. */
export function IssueCardPill({
  tone,
  children,
}: {
  readonly tone?: "error" | undefined;
  readonly children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-48 min-w-0 items-center gap-1.5 rounded-full border px-2 text-xs text-muted-foreground",
        tone === "error" && "text-destructive",
      )}
    >
      {children}
    </span>
  );
}

/** The filled-in fields of a card or row. A number or date says nothing without its name. */
export function IssueFieldChips({
  fields,
  state,
  card = false,
}: {
  readonly fields: ReadonlyArray<IssueFieldValue> | undefined;
  readonly state: IssueState;
  readonly card?: boolean;
}) {
  const locale = useFormattingLocale();
  return fields
    ?.filter((field) => field.value !== null)
    .map((field) => {
      const text = fieldText(field, locale);
      const overdue = isOverdue(field, state);
      const content = (
        <span className="truncate" dir={textDirection(text)}>
          {field.kind === "text" ? (
            <>
              <span className="sr-only">{field.name}: </span>
              {text}
            </>
          ) : (
            `${field.name}: ${text}`
          )}
        </span>
      );
      return card ? (
        <IssueCardPill key={field.id} tone={overdue ? "error" : undefined}>
          {content}
        </IssueCardPill>
      ) : (
        <Badge
          key={field.id}
          size="sm"
          variant={overdue ? "error" : "outline"}
          className="min-w-0 max-w-48 shrink justify-start"
        >
          {content}
        </Badge>
      );
    });
}

export function IssueFieldText({
  field,
  state,
}: {
  readonly field: IssueFieldValue;
  readonly state: IssueState;
}) {
  const locale = useFormattingLocale();
  if (field.value === null) {
    return (
      <span className="text-muted-foreground">
        <T context="empty issue field">None</T>
      </span>
    );
  }
  const text = fieldText(field, locale);
  return (
    <span
      dir={textDirection(text)}
      className={cn("break-words", isOverdue(field, state) && "text-destructive")}
    >
      {text}
    </span>
  );
}
