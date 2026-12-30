import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as IssueTrackerHost from "@t3tools/source-control-core/server/IssueTrackerHost";

import { make, parseIssueUrl } from "./driver.ts";

const TARGET = { cwd: "/w", host: "jira-data-center", scope: "SHOP" };
const ALICE = { name: "adurand", displayName: "Alice Durand", avatarUrls: {} };
const TODO = { name: "To Do", statusCategory: { key: "new" } };
const DONE = { name: "Done", statusCategory: { key: "done" } };

const issue = (description: string | null, extra = {}) => ({
  id: "1",
  key: "SHOP-1",
  fields: {
    summary: "Payer par carte",
    status: TODO,
    project: { key: "SHOP", projectTypeKey: "software" },
    reporter: ALICE,
    assignee: null,
    labels: [],
    created: "2026-07-01T10:00:00.000+0200",
    updated: "2026-07-02T10:00:00.000+0000",
    resolutiondate: null,
    description,
  },
  ...extra,
});

interface Seen {
  readonly url: URL;
  readonly authorization: string | undefined;
  readonly body: unknown;
}

function fakeServer(answers: Record<string, (seen: Seen) => unknown>) {
  const requests: Array<Seen & { readonly call: string }> = [];
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        const url = new URL(request.url);
        for (const [key, value] of request.urlParams.params) {
          if (typeof value === "string") url.searchParams.append(key, value);
        }
        const call = `${request.method} ${url.pathname}`;
        const seen = {
          url,
          authorization: request.headers.authorization,
          body:
            request.body._tag === "Uint8Array"
              ? JSON.parse(new TextDecoder().decode(request.body.body))
              : null,
        };
        requests.push({ ...seen, call });
        const answer = answers[call];
        const answered = answer?.(seen);
        return HttpClientResponse.fromWeb(
          request,
          answer === undefined
            ? new Response("<status/>", { status: 401 })
            : answered === undefined
              ? new Response(null, { status: 204 })
              : Response.json(answered),
        );
      }),
    ),
  );
  const host = Layer.succeed(
    IssueTrackerHost.IssueTrackerHost,
    IssueTrackerHost.IssueTrackerHost.of({
      credentials: {
        get: (kind) =>
          Effect.succeed(
            kind === "jira-data-center"
              ? Option.some({ token: "pat", fields: { url: "https://corp.test/jira" } })
              : Option.none(),
          ),
      },
    }),
  );
  return {
    requests,
    tracker: make.pipe(Effect.provide(Layer.merge(http, host))),
    sent: (call: string) => requests.find((request) => request.call === call)?.body,
  };
}

describe("Jira Data Center", () => {
  it.effect("connects with the token alone, under the path the server is mounted on", () =>
    Effect.gen(function* () {
      const server = fakeServer({
        "GET /jira/rest/api/2/myself": () => ALICE,
        "GET /jira/rest/api/2/project": () => [{ key: "SHOP", name: "Boutique" }],
      });
      const api = yield* server.tracker;
      const probe = yield* api.probeCredential({
        token: "new",
        fields: { url: "https://corp.test/jira/secure/Dashboard.jspa" },
      });
      expect(probe).toEqual({
        account: "Alice Durand",
        workspace: "corp.test/jira",
        scopes: [{ key: "SHOP", name: "Boutique" }],
      });
      expect(server.requests.every((each) => each.authorization === "Bearer new")).toBe(true);

      const refused = yield* api
        .probeCredential({ token: "bad", fields: { url: "https://elsewhere.test/x" } })
        .pipe(Effect.flip);
      expect(refused.reason).toBe("unauthenticated");
    }),
  );

  it.effect("carries a listing on from an offset until the total is read", () =>
    Effect.gen(function* () {
      const server = fakeServer({
        "POST /jira/rest/api/2/search": () => ({ issues: [issue(null)], total: 2 }),
      });
      const api = yield* server.tracker;
      const list = (cursor?: string) =>
        api.listIssues({
          ...TARGET,
          state: "all",
          involvement: "all",
          limit: 1,
          sort: "updated",
          cursor,
        });
      const first = yield* list();
      expect(first.nextCursor).toBe("1");
      expect(first.items[0]?.url).toBe("https://corp.test/jira/browse/SHOP-1");
      expect((yield* list("1")).nextCursor).toBeNull();
    }),
  );

  it.effect("moves, assigns and writes in the server's own terms", () =>
    Effect.gen(function* () {
      const server = fakeServer({
        "GET /jira/rest/api/2/issue/SHOP-1": () =>
          issue("h2. Avant", { transitions: [{ id: "31", name: "Terminer", to: DONE }] }),
        "GET /jira/rest/api/2/user/assignable/search": () => [ALICE],
        "PUT /jira/rest/api/2/issue/SHOP-1": () => undefined,
        "POST /jira/rest/api/2/issue/SHOP-1/transitions": () => undefined,
      });
      const api = yield* server.tracker;
      yield* api.setState!({ ...TARGET, key: "SHOP-1", state: "Done" });
      expect(server.sent("POST /jira/rest/api/2/issue/SHOP-1/transitions")).toEqual({
        transition: { id: "31" },
      });
      yield* api.update!({
        ...TARGET,
        key: "SHOP-1",
        body: "## Après\n\n**gras**",
        assignees: ["Alice Durand"],
      });
      expect(server.sent("PUT /jira/rest/api/2/issue/SHOP-1")).toEqual({
        fields: { description: "h2. Après\n\n*gras*", assignee: { name: "adurand" } },
      });
    }),
  );

  it.effect("lists each status of the project's workflows once, in board order", () =>
    Effect.gen(function* () {
      const REVIEW = { name: "En relecture", statusCategory: { key: "indeterminate" } };
      const server = fakeServer({
        "GET /jira/rest/api/2/project/SHOP/statuses": () => [
          { name: "Story", statuses: [DONE, TODO] },
          { name: "Bug", statuses: [TODO, REVIEW, DONE] },
        ],
      });
      const api = yield* server.tracker;
      expect(yield* api.listStates!(TARGET)).toEqual([
        { category: "open", name: "To Do" },
        { category: "open", name: "En relecture" },
        { category: "closed", name: "Done" },
      ]);
    }),
  );

  it.effect("reads the chosen fields under the names this Jira gives them", () =>
    Effect.gen(function* () {
      const listed = issue(null);
      const server = fakeServer({
        "GET /jira/rest/api/2/field": () => [
          { id: "customfield_7", name: "Story Points", custom: true },
          { id: "summary", name: "Résumé", custom: false },
          { id: "priority", name: "Priorité", custom: false },
        ],
        "POST /jira/rest/api/2/search": () => ({
          total: 1,
          names: {
            priority: "Priorité",
            duedate: "Échéance",
            customfield_7: "Story Points",
            customfield_8: "Sprint",
            customfield_9: "Ancien sprint",
            components: "Composants",
            parent: "Parent",
          },
          issues: [
            {
              ...listed,
              fields: {
                ...listed.fields,
                priority: { id: "2", name: "Haute" },
                duedate: "2026-07-14",
                customfield_7: 5,
                customfield_8: [
                  { name: "Sprint 1", state: "closed" },
                  { name: "Sprint 2", state: "active" },
                ],
                customfield_9: [
                  "com.atlassian.greenhopper.service.sprint.Sprint@1f[id=3,rapidViewId=1,state=ACTIVE,name=Sprint 3,goal=]",
                ],
                components: [],
                parent: { key: "SHOP-9", fields: { summary: "Paiement" } },
              },
            },
          ],
        }),
      });
      const api = yield* server.tracker;
      expect(yield* api.listFields!(TARGET)).toEqual([
        { id: "priority", name: "Priorité" },
        { id: "customfield_7", name: "Story Points" },
      ]);
      const page = yield* api.listIssues({
        ...TARGET,
        state: "all",
        involvement: "all",
        limit: 1,
        sort: "updated",
        fields: [
          "priority",
          "duedate",
          "customfield_7",
          "customfield_8",
          "customfield_9",
          "components",
          "parent",
          "customfield_deleted",
        ],
      });
      expect(page.items[0]?.fields).toEqual([
        { id: "priority", name: "Priorité", kind: "text", value: "Haute" },
        { id: "duedate", name: "Échéance", kind: "date", value: "2026-07-14" },
        { id: "customfield_7", name: "Story Points", kind: "number", value: "5" },
        { id: "customfield_8", name: "Sprint", kind: "text", value: "Sprint 2" },
        { id: "customfield_9", name: "Ancien sprint", kind: "text", value: "Sprint 3" },
        { id: "components", name: "Composants", kind: "text", value: null },
        { id: "parent", name: "Parent", kind: "text", value: "SHOP-9 Paiement" },
      ]);
    }),
  );

  it.effect("leaves a description it could not write back untouched", () =>
    Effect.gen(function* () {
      const server = fakeServer({
        "GET /jira/rest/api/2/issue/SHOP-1": () => issue("Voir [~adurand]"),
      });
      const api = yield* server.tracker;
      const refused = yield* api.update!({ ...TARGET, key: "SHOP-1", body: "x" }).pipe(Effect.flip);
      expect(refused.detail).toContain("Edit it in Jira");
    }),
  );

  it.effect("files a service desk comment as an internal note unless told otherwise", () =>
    Effect.gen(function* () {
      const server = fakeServer({
        // An older server names the project without its type.
        "GET /jira/rest/api/2/issue/SHOP-1": () => ({ fields: { project: { key: "SHOP" } } }),
        "GET /jira/rest/api/2/project/SHOP": () => ({
          key: "SHOP",
          projectTypeKey: "service_desk",
        }),
        "POST /jira/rest/api/2/issue/SHOP-1/comment": () => ({}),
      });
      const api = yield* server.tracker;
      yield* api.comment!({ ...TARGET, key: "SHOP-1", body: "Note" });
      expect(server.sent("POST /jira/rest/api/2/issue/SHOP-1/comment")).toEqual({
        body: "Note",
        properties: [{ key: "sd.public.comment", value: { internal: true } }],
      });
    }),
  );

  it("reads issue links on any server but Jira Cloud's", () => {
    expect(parseIssueUrl(new URL("https://corp.test/jira/browse/SHOP-12?x=1"))).toEqual({
      host: "jira-data-center",
      workspace: "corp.test/jira",
      scope: "SHOP",
      key: "SHOP-12",
    });
    expect(parseIssueUrl(new URL("https://acme.atlassian.net/browse/SHOP-12"))).toBeNull();
  });
});
