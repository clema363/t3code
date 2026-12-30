import { issueFieldAfterWrite } from "@t3tools/client-runtime/issue-presentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  IssueFieldEditor as FieldEditor,
  IssueFieldValue,
  IssueRef,
  IssueState,
} from "@t3tools/contracts/issue";
import { msg, T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { useAtomCommand } from "~/state/use-atom-command";

import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { Button } from "../ui/button";
import { Calendar } from "../ui/calendar";
import { Input } from "../ui/input";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { toastManager } from "../ui/toast";
import { IssueFieldText } from "./IssueFieldValues";

type Save = (values: ReadonlyArray<string>) => void;

interface EditorProps {
  readonly name: string;
  readonly edit: FieldEditor;
  readonly saving: boolean;
  readonly save: Save;
  readonly children: ReactNode;
}

const sameValues = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((value) => b.includes(value));

/** One tracker field of an open issue: its value, which opens the control that changes it. */
export function IssueFieldEditor({
  environmentId,
  reference,
  field,
  state,
}: {
  readonly environmentId: EnvironmentId;
  readonly reference: IssueRef;
  readonly field: IssueFieldValue;
  readonly state: IssueState;
}) {
  const m = useMessages();
  const update = useAtomCommand(issueEnvironment.update, { reportFailure: false });
  const [saving, setSaving] = useState(false);
  const [written, setWritten] = useState<{
    readonly over: IssueFieldValue;
    readonly values: ReadonlyArray<string>;
  } | null>(null);
  // The written value stands until the issue is read again, which replaces `field`.
  const shown = written?.over === field ? issueFieldAfterWrite(field, written.values) : field;
  const { edit } = shown;
  if (edit === undefined) return <IssueFieldText field={field} state={state} />;

  const save = async (values: ReadonlyArray<string>) => {
    if (sameValues(values, edit.values)) return;
    setWritten({ over: field, values });
    setSaving(true);
    const result = await update({
      environmentId,
      input: { ...reference, fields: [{ id: field.id, values }] },
    });
    setSaving(false);
    if (result._tag !== "Failure") {
      refreshIssueLists(environmentId);
      return;
    }
    setWritten(null);
    toastManager.add({
      type: "error",
      title: m(msg("The issue could not be updated")),
      description: readableFailure(
        squashAtomCommandFailure(result),
        m(msg("The tracker refused it.")),
      ),
    });
  };
  const Editor = EDITORS[edit.kind];
  return (
    <Editor name={field.name} edit={edit} saving={saving} save={(values) => void save(values)}>
      <span className="min-w-0 truncate">
        <IssueFieldText field={shown} state={state} />
      </span>
    </Editor>
  );
}

function ValueButton({
  name,
  saving,
  ...props
}: Pick<EditorProps, "name" | "saving"> & React.ComponentProps<typeof Button>) {
  const gt = useGT();
  return (
    <Button
      {...props}
      size="xs"
      variant="ghost"
      aria-label={gt`Change ${{ field: name }}`}
      disabled={saving}
    />
  );
}

/** Lines the button's text up with the values that cannot be changed. */
function ValueSlot({ children }: { readonly children: ReactNode }) {
  return <span className="-ms-2 flex min-w-0">{children}</span>;
}

function OptionEditor({ name, edit, saving, save, children }: EditorProps) {
  return (
    <ValueSlot>
      <Menu>
        <MenuTrigger render={<ValueButton name={name} saving={saving} />}>
          {children}
          <ChevronDownIcon aria-hidden className="size-3" />
        </MenuTrigger>
        <MenuPopup align="start">
          <MenuRadioGroup
            value={edit.values[0] ?? null}
            onValueChange={(value) => save([String(value)])}
          >
            {edit.options.map((option) => (
              <MenuRadioItem key={option.id} value={option.id} closeOnClick>
                <bdi>{option.label}</bdi>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
          {edit.clearable && edit.values.length > 0 ? (
            <>
              <MenuSeparator />
              <MenuItem onClick={() => save([])}>
                <T context="empty the issue field">Clear</T>
              </MenuItem>
            </>
          ) : null}
        </MenuPopup>
      </Menu>
    </ValueSlot>
  );
}

/** Picks are written together when the menu closes, as labels are. */
function OptionsEditor({ name, edit, saving, save, children }: EditorProps) {
  const [draft, setDraft] = useState<ReadonlyArray<string> | null>(null);
  const picked = draft ?? edit.values;
  return (
    <ValueSlot>
      <Menu
        open={draft !== null}
        onOpenChange={(open) => {
          setDraft(open ? edit.values : null);
          if (!open && draft !== null && (draft.length > 0 || edit.clearable)) save(draft);
        }}
      >
        <MenuTrigger render={<ValueButton name={name} saving={saving} />}>
          {children}
          <ChevronDownIcon aria-hidden className="size-3" />
        </MenuTrigger>
        <MenuPopup align="start">
          {edit.options.map((option) => (
            <MenuCheckboxItem
              key={option.id}
              checked={picked.includes(option.id)}
              onCheckedChange={(checked) =>
                setDraft(
                  checked ? [...picked, option.id] : picked.filter((value) => value !== option.id),
                )
              }
            >
              <bdi>{option.label}</bdi>
            </MenuCheckboxItem>
          ))}
        </MenuPopup>
      </Menu>
    </ValueSlot>
  );
}

const isoDay = (date: Date) =>
  [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");

function localDay(value: string | undefined): Date | undefined {
  const [year, month, day] = (value ?? "").split("-").map(Number);
  return year && month && day ? new Date(year, month - 1, day) : undefined;
}

function DateEditor({ name, edit, saving, save, children }: EditorProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const selected = localDay(edit.values[0]);
  const choose = (values: ReadonlyArray<string>) => {
    setOpen(false);
    save(values);
  };
  return (
    <ValueSlot>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<ValueButton name={name} saving={saving} />}>
          {children}
          <ChevronDownIcon aria-hidden className="size-3" />
        </PopoverTrigger>
        <PopoverPopup align="start" aria-label={gt`Change ${{ field: name }}`}>
          <Calendar
            mode="single"
            required
            selected={selected}
            {...(selected === undefined ? {} : { defaultMonth: selected })}
            onSelect={(date) => choose([isoDay(date)])}
          />
          {edit.clearable && selected !== undefined ? (
            <div className="mt-2 flex justify-end">
              <Button size="xs" variant="ghost-muted" onClick={() => choose([])}>
                <T context="empty the issue field">Clear</T>
              </Button>
            </div>
          ) : null}
        </PopoverPopup>
      </Popover>
    </ValueSlot>
  );
}

function TextEditor({ name, edit, saving, save, children }: EditorProps) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return (
      <ValueSlot>
        <ValueButton name={name} saving={saving} onClick={() => setDraft(edit.values[0] ?? "")}>
          {children}
        </ValueButton>
      </ValueSlot>
    );
  }
  const commit = () => {
    setDraft(null);
    const next = draft.trim();
    if (next.length > 0) save([next]);
    else if (edit.clearable) save([]);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        commit();
      }}
    >
      <Input
        autoFocus
        size="sm"
        aria-label={name}
        maxLength={1024}
        {...(edit.kind === "number" ? { type: "number", step: "any" } : {})}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          setDraft(null);
        }}
      />
    </form>
  );
}

const EDITORS = {
  option: OptionEditor,
  options: OptionsEditor,
  date: DateEditor,
  text: TextEditor,
  number: TextEditor,
} as const satisfies Record<FieldEditor["kind"], unknown>;
