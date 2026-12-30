/**
 * Jira Data Center's REST API (v2), signed with a personal access token and answered in the
 * shapes of `JiraApi`, so the Cloud tracker's behavior serves both. Data Center names people by
 * username, pages by offset and writes wiki markup; those differences end here.
 */
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { IssueTrackerKind } from "@t3tools/contracts/issue";
import {
  IssueTrackerError,
  type IssueTrackerCredential,
} from "@t3tools/source-control-core/server/IssueTracker";
import * as IssueTrackerHost from "@t3tools/source-control-core/server/IssueTrackerHost";

import type { AdfNode } from "../server/adf.ts";
import {
  FieldList,
  FieldNames,
  JiraApi,
  StatusesByIssueType,
  type JiraIssue,
  type JiraUser,
} from "../server/JiraApi.ts";
import { adfToWiki, editableWikiToAdf, wikiToAdf } from "./wikiMarkup.ts";

export const KIND = IssueTrackerKind.make("jira-data-center");
const REQUEST_TIMEOUT = "30 seconds";
const PAGE = 100;
const MAX_PAGES = 5;

const User = Schema.Struct({
  name: Schema.String,
  displayName: Schema.optional(Schema.NullOr(Schema.String)),
  emailAddress: Schema.optional(Schema.NullOr(Schema.String)),
  avatarUrls: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.String))),
});
type User = typeof User.Type;

const Status = Schema.Struct({
  name: Schema.String,
  statusCategory: Schema.optional(Schema.NullOr(Schema.Struct({ key: Schema.String }))),
});

const Project = Schema.Struct({
  key: Schema.String,
  projectTypeKey: Schema.optional(Schema.String),
});

const Issue = Schema.Struct({
  id: Schema.String,
  key: Schema.String,
  fields: Schema.StructWithRest(
    Schema.Struct({
      summary: Schema.String,
      status: Status,
      project: Schema.optional(Project),
      reporter: Schema.optional(Schema.NullOr(User)),
      assignee: Schema.optional(Schema.NullOr(User)),
      labels: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
      created: Schema.String,
      updated: Schema.String,
      resolutiondate: Schema.optional(Schema.NullOr(Schema.String)),
      description: Schema.optional(Schema.NullOr(Schema.String)),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
  names: FieldNames,
  /** Read by `fieldEditors`, which skips what it does not know. */
  editmeta: Schema.optional(Schema.Unknown),
  transitions: Schema.optional(
    Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, to: Status })),
  ),
  changelog: Schema.optional(
    Schema.Struct({
      histories: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          author: Schema.optional(Schema.NullOr(User)),
          created: Schema.String,
          items: Schema.Array(
            Schema.Struct({
              field: Schema.String,
              fromString: Schema.optional(Schema.NullOr(Schema.String)),
              toString: Schema.optional(Schema.NullOr(Schema.String)),
            }),
          ),
        }),
      ),
    }),
  ),
});

const Comment = Schema.Struct({
  id: Schema.String,
  author: Schema.optional(Schema.NullOr(User)),
  body: Schema.optional(Schema.NullOr(Schema.String)),
  created: Schema.String,
  properties: Schema.optional(
    Schema.NullOr(Schema.Array(Schema.Struct({ key: Schema.String, value: Schema.Unknown }))),
  ),
});

const ISSUE_FIELDS = [
  "summary",
  "status",
  "project",
  "reporter",
  "assignee",
  "labels",
  "created",
  "updated",
  "resolutiondate",
];

const decodeErrorBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      errorMessages: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
      errors: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.String))),
      message: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
);

const isInternalNote = Schema.is(Schema.Struct({ internal: Schema.Literal(true) }));

const toUser = ({ name, ...user }: User): JiraUser => ({ ...user, accountId: name });
const toUserOrNull = (user: User | null | undefined) => (user == null ? null : toUser(user));

function toIssue(issue: typeof Issue.Type): JiraIssue {
  const { reporter, assignee, description, ...fields } = issue.fields;
  return {
    ...issue,
    fields: {
      ...fields,
      reporter: toUserOrNull(reporter),
      assignee: toUserOrNull(assignee),
      ...(description == null ? {} : { description: editableWikiToAdf(description) }),
    },
    changelog: {
      // Oldest first here, newest first on Cloud.
      histories: (issue.changelog?.histories ?? [])
        .map((entry) => ({ ...entry, author: toUserOrNull(entry.author) }))
        .toReversed(),
    },
  };
}

const isDocument = (value: unknown): value is AdfNode =>
  typeof value === "object" && value !== null && (value as AdfNode).type === "doc";

/** The Cloud tracker's fields in Data Center's words: wiki text, and people by username. */
function toFields(fields: Record<string, unknown>): Record<string, unknown> {
  const { description, assignee, ...rest } = fields;
  return {
    ...rest,
    ...(description === undefined
      ? {}
      : { description: isDocument(description) ? adfToWiki(description) : description }),
    ...(assignee === undefined
      ? {}
      : {
          assignee: {
            name: (assignee as { readonly accountId?: string } | null)?.accountId ?? null,
          },
        }),
  };
}

const fail = (
  operation: string,
  reason: IssueTrackerError["reason"],
  detail: string,
  extra: { readonly retryAt?: number | undefined; readonly cause?: unknown } = {},
) =>
  new IssueTrackerError({
    tracker: KIND,
    operation,
    reason,
    detail,
    ...(extra.retryAt === undefined ? {} : { retryAt: extra.retryAt }),
    ...(extra.cause === undefined ? {} : { cause: extra.cause }),
  });

/** The server as saved or any page of it, keeping the path Jira may be served under. */
export function serverUrl(value: string): string | null {
  const written = value.trim();
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//iu.test(written) ? written : `https://${written}`);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  const mount = url.pathname.replace(
    /\/(?:browse|secure|projects|issues|rest|plugins|servicedesk|login\.jsp)(?:\/.*)?$/u,
    "",
  );
  return `${url.origin}${mount.replace(/\/+$/u, "")}`;
}

const toServer = (operation: string, credential: IssueTrackerCredential) => {
  const url = serverUrl(credential.fields["url"] ?? "");
  return url === null
    ? Effect.fail(
        fail(operation, "unauthenticated", "Enter the Jira server as https://jira.example.com."),
      )
    : Effect.succeed({ url, token: credential.token });
};

interface JiraRequest {
  readonly method: "GET" | "POST" | "PUT";
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  readonly body?: unknown;
  readonly credential?: IssueTrackerCredential | undefined;
}

const issuePath = (key: string) => `/rest/api/2/issue/${encodeURIComponent(key)}`;

export const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const host = yield* IssueTrackerHost.IssueTrackerHost;

  const storedServer = (operation: string) =>
    host.credentials.get(KIND).pipe(
      Effect.flatMap(
        Effect.fromOption(() =>
          fail(operation, "unauthenticated", "Jira Data Center is not connected on this server."),
        ),
      ),
      Effect.flatMap((credential) => toServer(operation, credential)),
    );

  const refusal = Effect.fn("JiraDataCenterApi.refusal")(function* (
    operation: string,
    response: HttpClientResponse.HttpClientResponse,
  ): Effect.fn.Return<never, IssueTrackerError> {
    const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const said = Option.match(decodeErrorBody(body), {
      onNone: () => undefined,
      onSome: (error) =>
        [...(error.errorMessages ?? []), ...Object.values(error.errors ?? {}), error.message]
          .find((message) => message != null && message.trim().length > 0)
          ?.trim(),
    });
    switch (response.status) {
      case 401:
        return yield* fail(
          operation,
          "unauthenticated",
          "Jira rejected the personal access token. It may be wrong, expired or revoked.",
        );
      case 404:
        return yield* fail(operation, "not-found", said ?? "Jira has nothing at that address.");
      case 429: {
        const seconds = Number(response.headers["retry-after"] ?? Number.NaN);
        const now = yield* Clock.currentTimeMillis;
        return yield* fail(operation, "rate-limited", "Jira's rate limit was reached.", {
          retryAt: Number.isSafeInteger(seconds) ? now + seconds * 1_000 : undefined,
        });
      }
      default:
        return yield* fail(
          operation,
          "failed",
          said ??
            (response.status === 403
              ? "This Jira account is not allowed to do that."
              : `Jira returned HTTP ${response.status}.`),
        );
    }
  });

  const send = Effect.fn("JiraDataCenterApi.send")(function* <S extends Schema.Top>(
    operation: string,
    schema: S,
    request: JiraRequest,
  ): Effect.fn.Return<S["Type"], IssueTrackerError, S["DecodingServices"]> {
    yield* Effect.annotateCurrentSpan({ "jira.operation": operation });
    const server =
      request.credential === undefined
        ? yield* storedServer(operation)
        : yield* toServer(operation, request.credential);
    const base = HttpClientRequest.make(request.method)(`${server.url}${request.path}`, {
      urlParams: Object.entries(request.query ?? {}).flatMap(([key, value]) =>
        value === undefined ? [] : [[key, String(value)] as const],
      ),
    }).pipe(HttpClientRequest.acceptJson, HttpClientRequest.bearerToken(server.token));
    const unreachable = (cause: unknown) =>
      fail(
        operation,
        "failed",
        "Jira could not be reached. Check the address, your VPN, and that this machine trusts the server's certificate.",
        { cause },
      );
    return yield* Effect.gen(function* () {
      const response = yield* httpClient
        .execute(
          request.body === undefined
            ? base
            : base.pipe(HttpClientRequest.bodyJsonUnsafe(request.body)),
        )
        .pipe(Effect.mapError(unreachable));
      if (response.status < 200 || response.status >= 300) {
        return yield* refusal(operation, response);
      }
      if (response.status === 204) return undefined as S["Type"];
      return yield* HttpClientResponse.schemaBodyJson(schema)(response).pipe(
        Effect.mapError((cause) =>
          fail(
            operation,
            "failed",
            "Jira returned an unexpected body. The address may lead to a sign-in page.",
            { cause },
          ),
        ),
      );
    }).pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError((error) => (Cause.isTimeoutError(error) ? unreachable(error) : error)),
    );
  });

  const assignable: JiraApi["Service"]["assignable"] = Effect.fn("JiraDataCenterApi.assignable")(
    function* (project, filter) {
      const username =
        filter === undefined ? undefined : "query" in filter ? filter.query : filter.accountId;
      const users: JiraUser[] = [];
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const batch = yield* send("assignable", Schema.Array(User), {
          method: "GET",
          path: "/rest/api/2/user/assignable/search",
          query: { project, username, startAt: page * PAGE, maxResults: PAGE },
        });
        users.push(...batch.map(toUser));
        if (batch.length < PAGE) return { users, truncated: false };
      }
      return { users, truncated: true };
    },
  );

  const isServiceDesk = Effect.fn("JiraDataCenterApi.isServiceDesk")(function* (key: string) {
    const issue = yield* send(
      "addComment",
      Schema.Struct({ fields: Schema.Struct({ project: Project }) }),
      { method: "GET", path: issuePath(key), query: { fields: "project" } },
    );
    const named = issue.fields.project;
    const project =
      named.projectTypeKey === undefined
        ? yield* send("addComment", Project, {
            method: "GET",
            path: `/rest/api/2/project/${encodeURIComponent(named.key)}`,
          })
        : named;
    return project.projectTypeKey === "service_desk";
  });

  const origin: JiraApi["Service"]["origin"] = storedServer("origin").pipe(
    Effect.map((server) => server.url),
  );

  const myself: JiraApi["Service"]["myself"] = (credential) =>
    send("myself", User, { method: "GET", path: "/rest/api/2/myself", credential }).pipe(
      Effect.map(toUser),
    );

  const projects: JiraApi["Service"]["projects"] = (credential) =>
    send("projects", Schema.Array(Schema.Struct({ key: Schema.String, name: Schema.String })), {
      method: "GET",
      path: "/rest/api/2/project",
      credential,
    }).pipe(
      Effect.map((projects) =>
        projects.toSorted((left, right) => left.name.localeCompare(right.name)),
      ),
    );

  const search: JiraApi["Service"]["search"] = Effect.fn("JiraDataCenterApi.search")(
    function* (input) {
      const startAt = /^\d+$/u.test(input.pageToken ?? "") ? Number(input.pageToken) : 0;
      const page = yield* send(
        "search",
        Schema.Struct({ issues: Schema.Array(Issue), total: Schema.Number, names: FieldNames }),
        {
          method: "POST",
          path: "/rest/api/2/search",
          body: {
            jql: input.jql,
            startAt,
            maxResults: input.limit,
            fields: [...ISSUE_FIELDS, ...(input.fields ?? [])],
            expand: ["names"],
          },
        },
      );
      const read = startAt + page.issues.length;
      return {
        issues: page.issues.map(toIssue),
        names: page.names,
        nextPageToken: page.issues.length > 0 && read < page.total ? String(read) : null,
      };
    },
  );

  const getIssue: JiraApi["Service"]["getIssue"] = (key, fields = []) =>
    send("getIssue", Issue, {
      method: "GET",
      path: issuePath(key),
      query: {
        fields: [...ISSUE_FIELDS, "description", ...fields].join(","),
        expand: `transitions,changelog,names${fields.length > 0 ? ",editmeta" : ""}`,
      },
    }).pipe(Effect.map(toIssue));

  const getComments: JiraApi["Service"]["getComments"] = (input) =>
    send("getComments", Schema.Struct({ comments: Schema.Array(Comment), total: Schema.Number }), {
      method: "GET",
      path: `${issuePath(input.key)}/comment`,
      query: {
        startAt: input.startAt,
        maxResults: input.limit,
        orderBy: "-created",
        expand: "properties",
      },
    }).pipe(
      Effect.map(({ comments, total }) => ({
        total,
        comments: comments.map(({ properties, author, body, ...comment }) => ({
          ...comment,
          author: toUserOrNull(author),
          body: wikiToAdf(body ?? ""),
          ...(properties?.some(
            (property) => property.key === "sd.public.comment" && isInternalNote(property.value),
          )
            ? { jsdPublic: false }
            : {}),
        })),
      })),
    );

  const permissions: JiraApi["Service"]["permissions"] = (key, names) =>
    send(
      "permissions",
      Schema.Struct({
        permissions: Schema.Record(
          Schema.String,
          Schema.Struct({ havePermission: Schema.Boolean }),
        ),
      }),
      { method: "GET", path: "/rest/api/2/mypermissions", query: { issueKey: key } },
    ).pipe(
      Effect.map((answer) =>
        Object.fromEntries(
          names.map((name) => [name, answer.permissions[name]?.havePermission === true]),
        ),
      ),
    );

  const issueTypes: JiraApi["Service"]["issueTypes"] = (project) =>
    send(
      "issueTypes",
      Schema.Struct({
        values: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            name: Schema.String,
            subtask: Schema.optional(Schema.Boolean),
          }),
        ),
      }),
      {
        method: "GET",
        path: `/rest/api/2/issue/createmeta/${encodeURIComponent(project)}/issuetypes`,
        query: { maxResults: PAGE },
      },
    ).pipe(
      Effect.map((answer) =>
        answer.values.map((type) => ({ ...type, subtask: type.subtask === true })),
      ),
    );

  const statuses: JiraApi["Service"]["statuses"] = (project) =>
    send("statuses", StatusesByIssueType, {
      method: "GET",
      path: `/rest/api/2/project/${encodeURIComponent(project)}/statuses`,
    }).pipe(Effect.map((types) => types.flatMap((type) => type.statuses)));

  const fields: JiraApi["Service"]["fields"] = () =>
    send("fields", FieldList, { method: "GET", path: "/rest/api/2/field" });

  const createIssue: JiraApi["Service"]["createIssue"] = (fields) =>
    send("createIssue", Schema.Struct({ key: Schema.String }), {
      method: "POST",
      path: "/rest/api/2/issue",
      body: { fields: toFields(fields) },
    });

  const updateIssue: JiraApi["Service"]["updateIssue"] = (key, fields) =>
    send("updateIssue", Schema.Void, {
      method: "PUT",
      path: issuePath(key),
      body: { fields: toFields(fields) },
    });

  const transition: JiraApi["Service"]["transition"] = (key, id) =>
    send("transition", Schema.Void, {
      method: "POST",
      path: `${issuePath(key)}/transitions`,
      body: { transition: { id } },
    });

  const addComment: JiraApi["Service"]["addComment"] = Effect.fn("JiraDataCenterApi.addComment")(
    function* (key, body, audience) {
      const serviceDesk = yield* isServiceDesk(key);
      if (!serviceDesk && audience === "internal") {
        return yield* fail(
          "addComment",
          "failed",
          `${key} is not in a Service Management project, so it has no internal notes.`,
        );
      }
      // A service desk comment is a reply the customer sees unless marked internal.
      yield* send("addComment", Schema.Unknown, {
        method: "POST",
        path: `${issuePath(key)}/comment`,
        body: {
          body: adfToWiki(body),
          ...(serviceDesk
            ? {
                properties: [
                  { key: "sd.public.comment", value: { internal: audience !== "public" } },
                ],
              }
            : {}),
        },
      });
    },
  );

  // Data Center lists no labels over its public API; this is what its own label field asks.
  const labels: JiraApi["Service"]["labels"] = send(
    "labels",
    Schema.Struct({ suggestions: Schema.Array(Schema.Struct({ label: Schema.String })) }),
    { method: "GET", path: "/rest/api/1.0/labels/suggest", query: { query: "" } },
  ).pipe(
    Effect.map((answer) => ({
      names: answer.suggestions.map((suggestion) => suggestion.label),
      truncated: true,
    })),
    Effect.orElseSucceed(() => ({ names: [], truncated: true })),
  );

  const findUsers: JiraApi["Service"]["findUsers"] = (query) =>
    send("findUsers", Schema.Array(User), {
      method: "GET",
      path: "/rest/api/2/user/search",
      query: { username: query, maxResults: 20 },
    }).pipe(Effect.map((users) => users.map(toUser)));

  return JiraApi.of({
    origin,
    myself,
    projects,
    search,
    getIssue,
    getComments,
    permissions,
    issueTypes,
    statuses,
    fields,
    createIssue,
    updateIssue,
    transition,
    addComment,
    labels,
    assignable,
    findUsers,
  });
});
