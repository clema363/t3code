import { useAtom } from "@effect/atom-react";
import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { composerIssueMatches } from "@t3tools/client-runtime/issue-presentation";
import { issueTrackerDetailText } from "@t3tools/client-runtime/state/issue-trackers";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react";

import { PullRequestListGhost } from "~/components/pullRequest/PullRequestGhosts";
import { PullRequestSearchInput } from "~/components/pullRequest/PullRequestListFilters";
import { PullRequestsUnavailableState } from "~/components/pullRequest/PullRequestsUnavailableState";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { useRightPanelStore } from "~/rightPanelStore";
import { issueEnvironment } from "~/state/issues";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";

import { IssueGlyph } from "./issuePresentation";
import { IssueRow } from "./IssueRow";
import { useIssueIntentPrefetch } from "./useIssueIntentPrefetch";

const LIST_LIMIT = 100;

/** Opening an issue replaces this tab's content, so its search outlives the component. */
const searchAtom = Atom.family((_threadKey: string) => Atom.make("").pipe(Atom.keepAlive));

/** The project's open issues beside a thread; a search also reaches closed ones. */
export function ProjectIssuesPanel({
  environmentId,
  projectId,
  threadRef,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [search, setSearch] = useAtom(searchAtom(scopedThreadKey(threadRef)));
  const query = search.trim();
  const settledQuery = useDebouncedValue(query, 300);

  const open = useEnvironmentQuery(
    issueEnvironment.list({
      environmentId,
      input: { state: "open", projectId, limit: LIST_LIMIT },
    }),
  );
  const found = useEnvironmentQuery(
    query === "" || query !== settledQuery
      ? null
      : issueEnvironment.list({
          environmentId,
          input: { state: "all", projectId, limit: LIST_LIMIT, query },
        }),
  );
  useLiveRefresh(
    () => {
      if (!open.isPending) open.refresh();
    },
    { key: `project-issues:${environmentId}:${projectId}` },
  );

  const recent = open.data?.entries ?? [];
  const entries: ReadonlyArray<EnvironmentIssueEntry> = (
    query === ""
      ? recent
      : composerIssueMatches({
          recent,
          found: found.data?.entries ?? [],
          query,
          limit: LIST_LIMIT,
        })
  ).map((entry) => ({ ...entry, environmentId }));
  const showScope = new Set(entries.map((entry) => entry.scope)).size > 1;
  const searching = query !== "" && (query !== settledQuery || found.isPending);
  const prefetch = useIssueIntentPrefetch((target) =>
    entries.some((entry) => entry.url === target.url),
  );

  const answer = query === "" ? open : found;
  const trackers = open.data?.trackers ?? [];
  const unread = trackers.find((tracker) => !tracker.configured);
  const error =
    answer.error ??
    answer.data?.errors[0]?.message ??
    (unread === undefined
      ? null
      : unread.detail === null
        ? gt`This tracker cannot be read right now.`
        : issueTrackerDetailText(unread.detail, resolve));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 p-2">
        <PullRequestSearchInput
          value={search}
          busy={searching}
          label={gt`Search issues`}
          placeholder={gt`Search issues`}
          onChange={setSearch}
          onSubmit={() => undefined}
        />
      </div>
      {entries.length > 0 ? (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
          {error === null ? null : <p className="px-3 py-1 text-xs text-destructive">{error}</p>}
          {entries.map((entry) => (
            <IssueRow
              key={entry.url}
              entry={entry}
              selected={false}
              showScope={showScope}
              showTracker={false}
              // Without the environment, as the thread's linked issues open, so both share one tab.
              onSelect={({ environmentId: _, ...target }) =>
                useRightPanelStore.getState().openIssue(threadRef, target)
              }
              onIntent={prefetch}
            />
          ))}
        </div>
      ) : searching || (query === "" && open.isPending) ? (
        <PullRequestListGhost ariaLabel={gt`Loading issues`} />
      ) : error !== null ? (
        <PullRequestsUnavailableState
          icon={<IssueGlyph.issue />}
          title={gt`Could not load issues`}
          error={error}
          onRetry={answer.refresh}
          refreshing={answer.isPending}
          settingsEnvironmentId={environmentId}
        />
      ) : (
        <p className="px-5 py-2 text-sm text-muted-foreground">
          {query === "" ? gt`No open issues in this project.` : gt`Nothing matches that.`}
        </p>
      )}
    </div>
  );
}
