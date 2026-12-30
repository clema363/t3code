import { useAtomValue } from "@effect/atom-react";
import {
  boundIssueTrackerScopes,
  hasIssueTrackerTeams,
  issueTrackerBindInput,
  issueTrackerBindingFor,
  issueTrackerBindings,
  issueTrackerConnectFailure,
  issueTrackerScopeOptions,
  issueTrackerSummary,
} from "@t3tools/client-runtime/state/issue-trackers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ExternalLinkIcon, PlusIcon, XIcon } from "lucide-react";
import { Fragment, useRef, useState, type ElementType } from "react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  IssueBoardColumn,
  type IssueField,
  type IssueState,
  type IssueTrackerConnection,
  type IssueTrackerConnectionList,
} from "@t3tools/contracts/issue";
import { ISSUE_FIELDS_MAX } from "@t3tools/contracts/settings";

import { issueEnvironment } from "../../state/issues";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useEnvironmentQuery } from "../../state/query";
import { issueTrackerEnvironment } from "../../state/issueTrackers";
import { useProjects, useServerConfigs } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { JiraIcon, LinearIcon } from "../Icons";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { cn } from "~/lib/utils";
import { PROJECT_ICON_COLORS } from "../../projectIconColors";
import {
  DEFAULT_ISSUE_BOARD_COLUMN_COLORS,
  ISSUE_BOARD_COLUMN_LABELS,
  issueBoardColumn,
} from "../issue/issueBoard.logic";
import { useProjectIssueSetting } from "../issue/useProjectIssueSetting";

import { Badge } from "../ui/badge";
import { CheckboxMark } from "../ui/checkbox";
import { Button, InlineButton } from "../ui/button";
import { Collapsible, CollapsibleContent } from "../ui/collapsible";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { Skeleton } from "../ui/skeleton";
import { ColorSwatches } from "./ColorSwatches";
import { SecretInput } from "./SecretInput";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useProjectSettingsKey } from "./useSettingsProjectGroups";

type TrackerIcon = ElementType<{ className?: string }>;

/** Web art per tracker kind; the server supplies everything else about a tracker. */
const TRACKER_ICONS: Partial<Record<string, TrackerIcon>> = {
  jira: JiraIcon,
  "jira-data-center": JiraIcon,
  linear: LinearIcon,
};

/**
 * Standalone issue trackers for one environment: connect each with a credential, and bind the
 * environment's projects to the tracker's scopes so their issues list beside the git
 * host's. Generic over the trackers the server reports; nothing here names Linear but its icon.
 */
export function IssueTrackerSettings({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const title = gt`Issue trackers`;
  const query = useEnvironmentQuery(
    issueTrackerEnvironment.connections({ environmentId, input: {} }),
  );
  const canAddAccounts =
    useServerConfigs().get(environmentId)?.environment.capabilities.issueTrackerAccounts === true;
  const trackers = query.data?.trackers ?? [];
  const accounts = query.data?.accounts ?? [];
  if (query.data === null && query.isPending) {
    return (
      <SettingsSection id={searchableSetting("issue-trackers").id} title={title}>
        <div className="grid gap-3 px-4 py-3">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-8 w-full" />
        </div>
      </SettingsSection>
    );
  }
  if (query.data === null && query.error !== null) {
    return (
      <SettingsSection id={searchableSetting("issue-trackers").id} title={title}>
        <SettingsRow
          title={gt`Could not load issue trackers`}
          description={query.error}
          control={
            <Button size="xs" variant="outline" onClick={query.refresh}>
              <T>Retry</T>
            </Button>
          }
        />
      </SettingsSection>
    );
  }
  if (trackers.length === 0) return null;
  return (
    <SettingsSection id={searchableSetting("issue-trackers").id} title={title}>
      {trackers.flatMap((tracker) => {
        const added = accounts.filter((account) => account.tracker === tracker.tracker);
        // Another account is added from the first one's row, which stays while any is connected.
        const canAddAccount = canAddAccounts && (tracker.connected || added.length > 0);
        return [tracker, ...added].map((account) => (
          <TrackerRow
            // Drafts belong to one environment; switching must not carry them over.
            key={`${tracker.tracker}-${account.accountId ?? ""}-${environmentId}`}
            environmentId={environmentId}
            tracker={account}
            bindings={issueTrackerBindings(query.data)}
            refreshing={query.isPending}
            refreshFailed={query.error !== null}
            canAddAccount={canAddAccount && account.accountId === undefined}
          />
        ));
      })}
    </SettingsSection>
  );
}

function TrackerRow({
  environmentId,
  tracker,
  bindings,
  refreshing,
  refreshFailed,
  canAddAccount,
}: {
  readonly environmentId: EnvironmentId;
  readonly tracker: IssueTrackerConnection;
  readonly bindings: IssueTrackerConnectionList["bindings"];
  readonly refreshing: boolean;
  readonly refreshFailed: boolean;
  readonly canAddAccount: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const Icon = TRACKER_ICONS[tracker.tracker];
  const canEdit = useAtomValue(issueTrackerEnvironment.connect.permissionAtom(environmentId));
  const connect = useAtomCommand(issueTrackerEnvironment.connect, {
    label: `connect ${tracker.displayName}`,
  });
  const [busy, setBusy] = useState(false);
  // Which form failed, so the new account's error is not shown under the saved one too.
  const [failure, setFailure] = useState<{
    readonly adding: boolean;
    readonly text: string;
  } | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const fields = tracker.credential.fields ?? [];
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>(tracker.fields ?? {});

  const submit = async (token: string | null, values = drafts, addAccount = false) => {
    const missing = fields.find((field) => !values[field.key]?.trim());
    if (token !== null && missing !== undefined) {
      setFailure({
        adding: addAccount,
        text: gt`Enter the ${{ field: missing.label.toLowerCase() }} first.`,
      });
      return false;
    }
    setBusy(true);
    setFailure(null);
    const result = await connect({
      environmentId,
      input: {
        tracker: tracker.tracker,
        token,
        ...(addAccount ? { addAccount } : { accountId: tracker.accountId }),
        ...(token === null || fields.length === 0
          ? {}
          : {
              fields: Object.fromEntries(
                fields.map((field) => [field.key, values[field.key]!.trim()]),
              ),
            }),
      },
    });
    setBusy(false);
    if (result._tag === "Success") return true;
    const error = squashAtomCommandFailure(result);
    setFailure({
      adding: addAccount,
      text: issueTrackerConnectFailure(error) ?? gt`The request failed.`,
    });
    return false;
  };

  const inputId = `issue-tracker-${tracker.tracker}-${tracker.accountId ?? ""}-${environmentId}`;
  const usable = tracker.connected && tracker.account !== null;
  const summary = issueTrackerSummary(tracker, bindings, messages);

  return (
    <div className="first:rounded-t-xl last:rounded-b-xl transition-colors hover:bg-muted/20">
      <div className="flex items-center justify-between gap-3 px-3 py-3 sm:px-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="relative inline-flex size-5 shrink-0 items-center justify-center">
              {Icon ? <Icon className="size-4.5 text-foreground/80" /> : null}
              <span
                aria-hidden
                className={cn(
                  "pointer-events-none absolute -left-0.5 -top-0.5 size-2 rounded-full ring-2 ring-background",
                  usable ? "bg-success" : "bg-muted-foreground/35",
                )}
              />
            </span>
            <span className="truncate text-sm font-medium text-foreground">
              {tracker.displayName}
            </span>
            {tracker.workspace ? (
              <span className="truncate text-xs text-muted-foreground">{tracker.workspace}</span>
            ) : null}
            {tracker.connected && tracker.account === null ? (
              <Badge variant="destructive" size="sm">
                <T>Credential rejected</T>
              </Badge>
            ) : null}
          </div>
          <p className="text-xs leading-normal text-muted-foreground/80">{summary}</p>
        </div>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          onClick={() => setIsExpanded((open) => !open)}
          aria-expanded={isExpanded}
          aria-label={gt`Toggle ${{ tracker: tracker.displayName }} details`}
        >
          <ChevronDownIcon
            className={cn("size-3.5 transition-transform", isExpanded && "rotate-180")}
          />
        </Button>
      </div>
      <Collapsible open={isExpanded} onOpenChange={setIsExpanded}>
        {/* Kept mounted so a pick awaiting its refresh stays locked when the panel is reopened. */}
        <CollapsibleContent keepMounted>
          {/* Locked while saving, so an edit made mid-request is not overwritten by the saved value. */}
          <fieldset disabled={!canEdit || busy} className="contents">
            <div className="px-3 pb-4 pt-1 sm:px-4">
              <CredentialFieldRows
                tracker={tracker}
                inputId={inputId}
                values={drafts}
                onChange={setDrafts}
              />
              <SettingsRow
                title={<label htmlFor={inputId}>{tracker.credential.label}</label>}
                description={
                  <>
                    <T>Stored on the server.</T>
                    {tracker.credential.helpUrl ? (
                      <>
                        {" "}
                        <InlineButton
                          render={
                            <a
                              href={tracker.credential.helpUrl}
                              target="_blank"
                              rel="noreferrer noopener"
                            />
                          }
                        >
                          <T>Create one</T>
                          <ExternalLinkIcon aria-hidden className="size-3" />
                        </InlineButton>
                      </>
                    ) : null}
                    {failure && !failure.adding ? (
                      <span role="alert" className="block text-destructive">
                        {failure.text}
                      </span>
                    ) : null}
                  </>
                }
                control={
                  <div className="flex w-full min-w-0 items-center gap-2 @min-[32rem]/settings-row:w-56">
                    <SecretInput
                      id={inputId}
                      size="sm"
                      className="min-w-0 flex-1"
                      configured={tracker.connected}
                      value=""
                      onCommit={(next) => {
                        if (next.trim()) void submit(next.trim());
                      }}
                    />
                    {tracker.connected ? (
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost-destructive"
                        onClick={() => void submit(null)}
                        aria-label={gt`Disconnect ${{ tracker: tracker.displayName }}`}
                      >
                        <XIcon className="size-3.5" />
                      </Button>
                    ) : null}
                  </div>
                }
              />
              {usable ? (
                <ProjectBindings
                  environmentId={environmentId}
                  tracker={tracker}
                  bindings={bindings}
                  refreshing={refreshing}
                  refreshFailed={refreshFailed}
                />
              ) : null}
              {canAddAccount ? (
                <AddAccountRow
                  tracker={tracker}
                  failure={failure?.adding ? failure.text : null}
                  onAdd={(token, values) => submit(token, values, true)}
                />
              ) : null}
            </div>
          </fieldset>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

/**
 * One picker per project of this environment: which of the tracker's scopes it reads, if any. With
 * `onlyProjectId`, that project's picker alone, followed by how its issues are shown and written.
 */
function ProjectBindings({
  environmentId,
  onlyProjectId,
  tracker,
  bindings,
  refreshing,
  refreshFailed,
}: {
  readonly environmentId: EnvironmentId;
  readonly onlyProjectId?: ProjectId;
  readonly tracker: IssueTrackerConnection;
  readonly bindings: IssueTrackerConnectionList["bindings"];
  readonly refreshing: boolean;
  readonly refreshFailed: boolean;
}) {
  const gt = useGT();
  const settingsKey = useProjectSettingsKey();
  const projects = useProjects().filter(
    (project) =>
      project.environmentId === environmentId &&
      (onlyProjectId === undefined || project.id === onlyProjectId),
  );
  const bind = useAtomCommand(issueTrackerEnvironment.bindProject, {
    label: `bind project to ${tracker.displayName}`,
  });
  const [picks, setPicks] = useState<Partial<Record<ProjectId, ReadonlyArray<string>>>>({});
  const [saving, setSaving] = useState(false);
  const held = Object.values(picks).some((scopes) => scopes !== undefined);
  if (held && !saving && !refreshing && !refreshFailed) setPicks({});
  const busy = saving || (held && refreshing);
  const bound = (projectId: ProjectId) =>
    picks[projectId] ?? boundIssueTrackerScopes(tracker, bindings[projectId]);
  if (projects.length === 0 || !hasIssueTrackerTeams(tracker, bindings)) return null;

  const change = async (projectId: ProjectId, scopes: ReadonlyArray<string>) => {
    if (busy) return;
    const binding = issueTrackerBindingFor(tracker, bound(projectId), scopes);
    const before = picks[projectId];
    setSaving(true);
    setPicks((current) => ({
      ...current,
      [projectId]: boundIssueTrackerScopes(tracker, binding ?? undefined),
    }));
    const result = await bind({
      environmentId,
      input: issueTrackerBindInput(projectId, tracker, binding),
    });
    if (result._tag !== "Success") setPicks((current) => ({ ...current, [projectId]: before }));
    setSaving(false);
  };

  return (
    <>
      {onlyProjectId === undefined ? (
        <SettingsRow
          title={gt`Projects`}
          description={gt`Pick one or more ${{ tracker: tracker.displayName }} ${{ scope: tracker.scopeNoun }}s for each project. Their issues list beside the repository's own, and agents file new issues in the first one unless asked for another.`}
        />
      ) : null}
      {projects.map((project) => {
        // A project bound to another tracker or account keeps that binding; this picker shows it unbound.
        const value = bound(project.id);
        const options = issueTrackerScopeOptions(tracker, value);
        const key = settingsKey(environmentId, project.id);
        return (
          <Fragment key={project.id}>
            <SettingsRow
              title={
                onlyProjectId === undefined
                  ? project.title
                  : gt`${{ tracker: tracker.displayName }} ${{ scope: tracker.scopeNoun }}`
              }
              control={
                <div className="flex w-full items-center gap-2 @min-[32rem]/settings-row:w-auto">
                  <Select
                    multiple
                    value={[...value]}
                    disabled={busy}
                    onValueChange={(next) => void change(project.id, next)}
                  >
                    <SelectTrigger
                      aria-label={gt`${{ tracker: tracker.displayName }} ${{ scope: tracker.scopeNoun }} for ${{ project: project.title }}`}
                      className="w-full @min-[32rem]/settings-row:w-56"
                      size="sm"
                    >
                      <SelectValue>
                        {value.length === 0
                          ? gt`Not bound`
                          : value
                              .map(
                                (key) =>
                                  tracker.scopes.find((scope) => scope.key === key)?.name ?? key,
                              )
                              .join(", ")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {options.map((scope) => (
                        <SelectItem
                          key={scope.key}
                          value={scope.key}
                          disabled={!scope.addable}
                          // The checkbox marks each pick; Base UI's shading of selected rows reads as a cursor.
                          data-selected={undefined}
                        >
                          <span className="flex items-center gap-2">
                            <CheckboxMark checked={value.includes(scope.key)} />
                            {scope.name} ({scope.key})
                          </span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  {onlyProjectId === undefined && value.length > 0 && key !== undefined ? (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={gt`Configure the issues of ${{ project: project.title }}`}
                      render={
                        <Link
                          to="/settings/projects"
                          search={{ project: key, machine: undefined }}
                          hash="project-issues"
                        />
                      }
                    >
                      <T>Configure</T>
                    </Button>
                  ) : null}
                </div>
              }
            />
            {(onlyProjectId === undefined
              ? []
              : boundIssueTrackerScopes(tracker, bindings[project.id])
            ).map((scope) => (
              <BoardColumnsRow
                key={scope}
                environmentId={environmentId}
                projectId={project.id}
                tracker={tracker}
                scope={scope}
              />
            ))}
            {onlyProjectId !== undefined && tracker.choosesFields && value[0] !== undefined ? (
              <IssueFieldsRow
                environmentId={environmentId}
                projectId={project.id}
                tracker={tracker}
                scope={value[0]}
              />
            ) : null}
          </Fragment>
        );
      })}
    </>
  );
}

/** The tracker's own fields this project shows on its issues. */
function IssueFieldsRow({
  environmentId,
  projectId,
  tracker,
  scope,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly tracker: IssueTrackerConnection;
  readonly scope: string;
}) {
  const gt = useGT();
  const anchor = useRef<HTMLButtonElement>(null);
  const chosen = useProjectIssueSetting(environmentId, projectId, "issueFields");
  const query = useEnvironmentQuery(
    issueEnvironment.fields({
      environmentId,
      input: { projectId, tracker: tracker.tracker, host: tracker.host, scope },
    }),
  );
  if (chosen === null) return null;
  const save = (next: ReadonlyArray<string> | null) =>
    chosen.save(next, () => issueEnvironment.fieldsChosen(appAtomRegistry, environmentId));
  const fields = query.data?.fields ?? [];
  const names = chosen.value.flatMap((id) => fields.find((field) => field.id === id)?.name ?? []);
  return (
    <SettingsRow
      title={gt`${{ tracker: tracker.displayName }} fields to show`}
      description={gt`Shown on each issue of this project, on the Kanban, in the list and in the open issue.`}
      resetAction={
        chosen.value === chosen.inherited ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset the fields to show to default`}
            onClick={() => save(null)}
          />
        )
      }
      control={
        query.data !== null ? (
          <Combobox
            multiple
            items={fields}
            value={fields.filter((field) => chosen.value.includes(field.id))}
            itemToStringLabel={(field) => field.name}
            isItemEqualToValue={(a, b) => a.id === b.id}
            onValueChange={(next) => {
              const ids = next.map((field) => field.id);
              const kept = chosen.value.filter((id) => ids.includes(id));
              save([...kept, ...ids.filter((id) => !kept.includes(id))]);
            }}
          >
            <ComboboxTrigger
              ref={anchor}
              render={<Button type="button" size="sm" variant="outline" />}
              aria-label={gt`${{ tracker: tracker.displayName }} fields to show`}
              className="w-full justify-between @min-[32rem]/settings-row:w-56"
            >
              <span className="truncate">{names.length === 0 ? gt`None` : names.join(", ")}</span>
              <ChevronDownIcon aria-hidden className="size-3.5" />
            </ComboboxTrigger>
            <ComboboxPopup anchor={anchor} align="end" className="w-72">
              <ComboboxSearchInput placeholder={gt`Search fields`} />
              <ComboboxEmpty>
                <T>No field matches.</T>
              </ComboboxEmpty>
              <ComboboxList>
                {(field: IssueField) => {
                  const checked = chosen.value.includes(field.id);
                  return (
                    <ComboboxItem
                      key={field.id}
                      value={field}
                      selectedFill={false}
                      disabled={!checked && names.length >= ISSUE_FIELDS_MAX}
                    >
                      <CheckboxMark checked={checked} />
                      <span className="truncate">{field.name}</span>
                    </ComboboxItem>
                  );
                }}
              </ComboboxList>
            </ComboboxPopup>
          </Combobox>
        ) : query.error !== null ? (
          <Button type="button" size="xs" variant="outline" onClick={query.refresh}>
            <T>Retry</T>
          </Button>
        ) : (
          <Skeleton className="h-8 w-full @min-[32rem]/settings-row:w-56" />
        )
      }
    >
      {query.data === null && query.error !== null ? (
        <p role="alert" className="pb-2 text-xs text-destructive">
          {query.error}
        </p>
      ) : null}
    </SettingsRow>
  );
}

/** The shape agents give this project's issues. */
function IssueTemplateRow({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const template = useProjectIssueSetting(environmentId, projectId, "issueTemplate");
  if (template === null) return null;
  return (
    <SettingsRow
      title={gt`Issue template`}
      description={gt`The sections agents follow when they write or refine this project's issues.`}
      resetAction={
        template.value === template.inherited ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset the issue template to default`}
            onClick={() => template.save(null)}
          />
        )
      }
      control={
        <Button
          type="button"
          size="xs"
          variant="outline"
          aria-expanded={open}
          onClick={() => setOpen((shown) => !shown)}
        >
          {open ? <T>Hide</T> : <T>Configure</T>}
        </Button>
      }
    >
      {open ? (
        <div className="mt-3 max-w-2xl pb-3.5">
          <Textarea
            key={template.value}
            aria-label={gt`Issue template`}
            rows={16}
            defaultValue={template.value}
            onBlur={(event) => {
              const next = event.target.value.trim();
              if (next === template.value) return;
              template.save(next === "" || next === template.inherited ? null : next);
            }}
          />
        </div>
      ) : null}
    </SettingsRow>
  );
}

/** The columns this project's board shows. */
function VisibleColumnsRow({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const gt = useGT();
  const m = useMessages();
  const hidden = useProjectIssueSetting(environmentId, projectId, "issueBoardHiddenColumns");
  if (hidden === null) return null;
  const visible = IssueBoardColumn.literals.filter((column) => !hidden.value.includes(column));
  return (
    <SettingsRow
      title={gt`Kanban columns`}
      description={gt`Choose the columns you use. The others are listed to the right of the board, with their issue count.`}
      control={
        <Select
          multiple
          value={visible}
          onValueChange={(next) => {
            if (next.length === 0) return;
            const folded = IssueBoardColumn.literals.filter((column) => !next.includes(column));
            hidden.save(folded.length === 0 ? null : folded);
          }}
        >
          <SelectTrigger
            aria-label={gt`Kanban columns`}
            className="w-full @min-[32rem]/settings-row:w-56"
            size="sm"
          >
            <SelectValue>
              {gt`${{ shown: visible.length }} of ${{ total: IssueBoardColumn.literals.length }} shown`}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {IssueBoardColumn.literals.map((column) => (
              <SelectItem key={column} value={column} data-selected={undefined}>
                <span className="flex items-center gap-2">
                  <CheckboxMark checked={visible.includes(column)} />
                  {m(ISSUE_BOARD_COLUMN_LABELS[column])}
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

function ColumnColorsRow({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const gt = useGT();
  const m = useMessages();
  const picked = useProjectIssueSetting(environmentId, projectId, "issueBoardColumnColors");
  if (picked === null) return null;
  const colors = { ...DEFAULT_ISSUE_BOARD_COLUMN_COLORS, ...picked.value };
  return (
    <SettingsRow
      title={gt`Column colors`}
      description={gt`Click a column to change its color on the Kanban.`}
      resetAction={
        picked.value === picked.inherited ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset the column colors to default`}
            onClick={() => picked.save(null)}
          />
        )
      }
    >
      <div className="mt-3 flex flex-wrap gap-2 pb-3.5">
        {IssueBoardColumn.literals.map((column) => {
          const label = m(ISSUE_BOARD_COLUMN_LABELS[column]);
          return (
            <Popover key={column}>
              <PopoverTrigger render={<Button type="button" size="xs" variant="outline" />}>
                <span
                  aria-hidden
                  className={cn(
                    "size-2.5 rounded-full",
                    PROJECT_ICON_COLORS.find(({ value }) => value === colors[column])
                      ?.swatchClassName,
                  )}
                />
                {label}
              </PopoverTrigger>
              <PopoverPopup align="start" width="sm" padding="compact">
                <ColorSwatches
                  label={gt`Color of ${{ column: label }}`}
                  value={colors[column]}
                  onValueChange={(color) => picked.save({ ...picked.value, [column]: color })}
                />
              </PopoverPopup>
            </Popover>
          );
        })}
      </div>
    </SettingsRow>
  );
}

/** One project's trackers, board and issue template, on that project's own settings page. */
export function ProjectIssueSettings({
  members,
}: {
  readonly members: ReadonlyArray<SidebarProjectGroupMember>;
}) {
  const gt = useGT();
  const configs = useServerConfigs();
  const checkouts = members.filter(
    (member) =>
      !member.isScratch &&
      configs.get(member.environmentId)?.environment.capabilities.issues === true,
  );
  if (checkouts.length === 0) return null;
  return (
    <SettingsSection id="project-issues" title={gt`Issues and Kanban`}>
      {checkouts.map((member) => (
        <Fragment key={member.physicalProjectKey}>
          {checkouts.length > 1 ? (
            <SettingsRow
              title={member.environmentLabel ?? member.title}
              description={member.workspaceRoot}
            />
          ) : null}
          <ProjectTrackerRows environmentId={member.environmentId} projectId={member.id} />
          <VisibleColumnsRow environmentId={member.environmentId} projectId={member.id} />
          <ColumnColorsRow environmentId={member.environmentId} projectId={member.id} />
          <IssueTemplateRow environmentId={member.environmentId} projectId={member.id} />
        </Fragment>
      ))}
    </SettingsSection>
  );
}

function ProjectTrackerRows({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    issueTrackerEnvironment.connections({ environmentId, input: {} }),
  );
  const canEdit = useAtomValue(issueTrackerEnvironment.connect.permissionAtom(environmentId));
  if (query.data === null) {
    return query.error === null ? (
      <Skeleton className="mx-4 my-3 h-8" />
    ) : (
      <SettingsRow
        title={gt`Could not load issue trackers`}
        description={query.error}
        control={
          <Button size="xs" variant="outline" onClick={query.refresh}>
            <T>Retry</T>
          </Button>
        }
      />
    );
  }
  const usable = [...query.data.trackers, ...(query.data.accounts ?? [])].filter(
    (tracker) => tracker.connected && tracker.account !== null,
  );
  if (usable.length === 0) {
    return (
      <SettingsRow
        title={gt`Issue tracker`}
        description={gt`Connect Jira once for this machine, then pick this project's Jira project here.`}
        control={
          <Button
            size="sm"
            variant="outline"
            render={<Link to="/settings/source-control" search={{ machine: environmentId }} />}
          >
            <T>Connect Jira</T>
          </Button>
        }
      />
    );
  }
  return (
    <fieldset disabled={!canEdit} className="contents">
      {usable.map((tracker) => (
        <ProjectBindings
          key={`${tracker.tracker}-${tracker.accountId ?? ""}`}
          environmentId={environmentId}
          onlyProjectId={projectId}
          tracker={tracker}
          bindings={issueTrackerBindings(query.data)}
          refreshing={query.isPending}
          refreshFailed={query.error !== null}
        />
      ))}
    </fieldset>
  );
}

/** Where each status of one bound scope stands on the issue board, for this project alone. */
function BoardColumnsRow({
  environmentId,
  projectId,
  tracker,
  scope,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly tracker: IssueTrackerConnection;
  readonly scope: string;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const query = useEnvironmentQuery(
    open
      ? issueEnvironment.states({
          environmentId,
          input: { projectId, tracker: tracker.tracker, host: tracker.host, scope },
        })
      : null,
  );
  return (
    <SettingsRow
      title={gt`${{ tracker: tracker.displayName }} statuses of ${{ scope }}`}
      description={gt`Each line below is a ${{ tracker: tracker.displayName }} status. Pick the Kanban column its issues go to.`}
      control={
        <Button
          type="button"
          size="xs"
          variant="outline"
          aria-expanded={open}
          onClick={() => setOpen((shown) => !shown)}
        >
          {open ? <T>Hide</T> : <T>Configure</T>}
        </Button>
      }
    >
      {!open ? null : query.data !== null ? (
        query.data.states.map((state) => (
          <BoardColumnSelect
            key={state.name}
            environmentId={environmentId}
            projectId={projectId}
            state={state}
          />
        ))
      ) : query.error !== null ? (
        <div className="flex items-center justify-between gap-3 pb-2 text-xs text-destructive">
          <span role="alert">{query.error}</span>
          <Button type="button" size="xs" variant="outline" onClick={query.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      ) : (
        <Skeleton className="mb-2 h-8 w-full" />
      )}
    </SettingsRow>
  );
}

function BoardColumnSelect({
  environmentId,
  projectId,
  state,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly state: IssueState;
}) {
  const gt = useGT();
  const m = useMessages();
  const columns = useProjectIssueSetting(environmentId, projectId, "issueBoardColumns");
  if (columns === null) return null;
  const chosen = columns.value;
  const value: IssueBoardColumn | "automatic" = chosen[state.name] ?? "automatic";
  const automatic = m(ISSUE_BOARD_COLUMN_LABELS[issueBoardColumn(state)]);
  const automaticLabel = gt`Automatic (${{ column: automatic }})`;

  const choose = (column: IssueBoardColumn | "automatic") => {
    const others = Object.entries(chosen).filter(([name]) => name !== state.name);
    const next = Object.fromEntries(
      column === "automatic" ? others : [...others, [state.name, column]],
    );
    columns.save(Object.keys(next).length === 0 ? null : next);
  };

  return (
    <SettingsRow
      title={state.name}
      control={
        <Select
          value={value}
          onValueChange={(next) => {
            if (next !== null) choose(next);
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full @min-[32rem]/settings-row:w-56"
            aria-label={gt`Board column for ${{ status: state.name }}`}
          >
            <SelectValue>
              {value === "automatic" ? automaticLabel : m(ISSUE_BOARD_COLUMN_LABELS[value])}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="automatic">{automaticLabel}</SelectItem>
            {IssueBoardColumn.literals.map((column) => (
              <SelectItem key={column} value={column}>
                {m(ISSUE_BOARD_COLUMN_LABELS[column])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

/** A credential for another account of the tracker, kept beside this one. */
/** What a tracker needs beside its secret, such as a Jira site and email. */
function CredentialFieldRows({
  tracker,
  inputId,
  values,
  onChange,
}: {
  readonly tracker: IssueTrackerConnection;
  readonly inputId: string;
  readonly values: Readonly<Record<string, string>>;
  readonly onChange: (values: Readonly<Record<string, string>>) => void;
}) {
  return (tracker.credential.fields ?? []).map((field) => (
    <SettingsRow
      key={field.key}
      title={<label htmlFor={`${inputId}-${field.key}`}>{field.label}</label>}
      control={
        <div className="w-full min-w-0 @min-[32rem]/settings-row:w-56">
          <Input
            id={`${inputId}-${field.key}`}
            size="sm"
            autoComplete="off"
            spellCheck={false}
            placeholder={field.placeholder ?? undefined}
            value={values[field.key] ?? ""}
            onChange={(event) => onChange({ ...values, [field.key]: event.target.value })}
          />
        </div>
      }
    />
  ));
}

function AddAccountRow({
  tracker,
  failure,
  onAdd,
}: {
  readonly tracker: IssueTrackerConnection;
  readonly failure: string | null;
  readonly onAdd: (token: string, values: Readonly<Record<string, string>>) => Promise<boolean>;
}) {
  const gt = useGT();
  const [adding, setAdding] = useState(false);
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  const inputId = `issue-tracker-${tracker.tracker}-add-account`;
  if (!adding) {
    return (
      <SettingsRow
        title={gt`Another account`}
        description={gt`Connect a second ${{ tracker: tracker.displayName }} workspace or user.`}
        control={
          <Button type="button" size="xs" variant="outline" onClick={() => setAdding(true)}>
            <PlusIcon className="size-3.5" />
            <T>Add account</T>
          </Button>
        }
      />
    );
  }
  return (
    <>
      <CredentialFieldRows
        tracker={tracker}
        inputId={inputId}
        values={values}
        onChange={setValues}
      />
      <SettingsRow
        title={<label htmlFor={inputId}>{tracker.credential.label}</label>}
        description={
          <>
            {gt`For the new ${{ tracker: tracker.displayName }} account.`}
            {failure ? (
              <span role="alert" className="block text-destructive">
                {failure}
              </span>
            ) : null}
          </>
        }
        control={
          <SecretInput
            id={inputId}
            size="sm"
            className="w-full min-w-0 @min-[32rem]/settings-row:w-56"
            value=""
            onCommit={(next) => {
              if (!next.trim()) return;
              void onAdd(next.trim(), values).then((added) => {
                if (!added) return;
                setAdding(false);
                setValues({});
              });
            }}
          />
        }
      />
    </>
  );
}
