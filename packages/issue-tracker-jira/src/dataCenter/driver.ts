import * as Effect from "effect/Effect";
import type {
  StandaloneIssueTrackerApi,
  IssueTrackerCredential,
} from "@t3tools/source-control-core/server/IssueTracker";

import { JiraApi } from "../server/JiraApi.ts";
import * as JiraIssueTracker from "../server/JiraIssueTracker.ts";
import * as JiraDataCenterApi from "./JiraDataCenterApi.ts";

const DESCRIPTOR: StandaloneIssueTrackerApi["standalone"] = {
  tracker: JiraDataCenterApi.KIND,
  displayName: "Jira Data Center",
  // Every company serves its own; the one this server reads is part of the saved credential.
  host: "jira-data-center",
  scopeNoun: "project",
  choosesFields: true,
  credential: {
    label: "Personal access token",
    helpUrl: null,
    fields: [{ key: "url", label: "Server URL", placeholder: "https://jira.example.com" }],
  },
};

/** The server a link or credential names, without its scheme: `jira.example.com/jira`. */
const workspaceOf = (server: string) => server.replace(/^https?:\/\//u, "").toLowerCase();

/** `<server>/browse/<PROJECT>-<n>`. Any host may be a Jira; the caller checks the workspace. */
export function parseIssueUrl(url: URL) {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.hostname.toLowerCase().endsWith(".atlassian.net")) return null;
  const [, mount = "", key = "", scope = ""] =
    /^(.*)\/browse\/(([A-Z][A-Z0-9_]*)-[1-9][0-9]*)\/?$/u.exec(url.pathname) ?? [];
  return key === ""
    ? null
    : { host: DESCRIPTOR.host, workspace: workspaceOf(`${url.host}${mount}`), scope, key };
}

/** The Cloud tracker over Data Center's API, under its own name and credential. */
export const make = JiraIssueTracker.make.pipe(
  Effect.provideServiceEffect(JiraApi, JiraDataCenterApi.make),
  Effect.map((api): StandaloneIssueTrackerApi => ({
    ...api,
    kind: JiraDataCenterApi.KIND,
    standalone: DESCRIPTOR,
    parseIssueUrl,
    probeCredential: (credential: IssueTrackerCredential) =>
      api.probeCredential(credential).pipe(
        Effect.map((probe) => {
          const server = JiraDataCenterApi.serverUrl(credential.fields["url"] ?? "");
          return { ...probe, ...(server === null ? {} : { workspace: workspaceOf(server) }) };
        }),
      ),
  })),
);
