/**
 * Links the issues a user names in a message to its thread, so they show in the thread's details
 * before an agent has done anything with them.
 *
 * @module orchestration-v2/IssueMentionReactor
 */
import type { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { threadIssueKeysEqual } from "@t3tools/contracts/issue";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { makeDrainableWorker } from "@t3tools/shared/DrainableWorker";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import * as IssueService from "../issue/IssueService.ts";
import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadIssueService from "./ThreadIssueService.ts";

// A pasted log or backlog must not turn into a burst of tracker reads.
const MAX_MENTIONS = 5;
const REMEMBERED_MESSAGES = 1_000;
const MENTION = /(?<![\w[/&#-])#\d+\b|(?<![\w-])[a-z][a-z0-9_]*-\d+\b/gi;

const issueMentions = (text: string) =>
  [...new Set(text.toUpperCase().match(MENTION) ?? [])].slice(0, MAX_MENTIONS);

interface MentionedIssue {
  readonly threadId: ThreadId;
  readonly displayKey: string;
}

export const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const issues = yield* IssueService.IssueService;
  const threadIssues = yield* ThreadIssueService.ThreadIssueService;
  // A message's item is written again as its turn moves on, which must not bring back a link the
  // user has removed since.
  const handled = new Set<MessageId>();

  const link = Effect.fn("IssueMentionReactor.link")(function* (mention: MentionedIssue) {
    const thread = yield* engine.getThreadShell(mention.threadId);
    if (thread === null || thread.projectId === null) return;
    const key = mention.displayKey.replace(/^#/, "");
    const scope = yield* issues.projectScope(thread.projectId, { key });
    // `UTF-8` and the like read as keys, and a tracker serves other scopes than the project's own.
    const prefixed = key === mention.displayKey;
    if (prefixed && !key.startsWith(`${scope.scope.toUpperCase()}-`)) return;
    const ref = { ...scope, key };
    if (thread.issues?.some((linked) => threadIssueKeysEqual(linked, ref))) return;
    const issue = yield* issues.linkMetadata(ref);
    // `#7` also numbers pull requests, and Jira answers a bare number with whatever holds that id.
    if (issue.displayKey.toUpperCase() !== mention.displayKey) return;
    yield* threadIssues.link({ threadId: thread.id, ref, ...issue, source: "manual" });
  });

  const worker = yield* makeDrainableWorker((mention: MentionedIssue) =>
    link(mention).pipe(
      Effect.catch((cause) =>
        Effect.logDebug("a mentioned issue was not linked", { ...mention, cause }),
      ),
    ),
  );

  const handle = Effect.fnUntraced(function* (event: OrchestrationV2DomainEvent) {
    if (event.type !== "turn-item.updated") return;
    const item = event.payload;
    if (item.type !== "user_message" || item.createdBy !== "user") return;
    if (handled.has(item.messageId)) return;
    const mentions = issueMentions(item.text);
    if (mentions.length === 0) return;
    if (handled.size >= REMEMBERED_MESSAGES) handled.clear();
    handled.add(item.messageId);
    for (const displayKey of mentions) {
      yield* worker.enqueue({ threadId: event.threadId, displayKey });
    }
  });

  const start = Effect.fn("IssueMentionReactor.start")(function* () {
    yield* forkParked(
      Stream.runForEach(engine.streamReactorEvents("withTurnItems"), handle).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("issue mention event stream failed", { cause }),
        ),
      ),
    );
  });

  return { start };
});
