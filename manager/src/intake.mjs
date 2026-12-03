import { upsertAssigned, loadTask, saveTask } from "./ledger.mjs";
import { appendTranscript } from "./pipeline.mjs";
import { resolveDefaultProjectId } from "./settings.mjs";

/**
 * Normalize inbound events from webhook or tick into ledger updates.
 *
 * Supported types:
 * - assigned: { type, key, title?, version?, tracker?, projectId? }
 * - issue_updated: { type, key, title?, version?, comment? }
 * - comment: { type, key, comment: { body, author } }
 */
export function intakeEvent(event, { issueTracker, jira, reposConfig } = {}) {
  const tracker = issueTracker ?? jira;
  if (!event || !event.type) {
    throw new Error("intake event requires type");
  }

  switch (event.type) {
    case "assigned": {
      const issue = tracker?.get?.(event.key) ?? {
        key: event.key,
        title: event.title ?? event.key,
        version: event.version ?? "1",
        tracker: event.tracker ?? "fixture",
      };
      // get may be async on live trackers — callers that need live get should await separately.
      if (issue && typeof issue.then === "function") {
        throw new Error("intakeEvent assigned with async get: use reconcileAssigned");
      }
      if (tracker && event.upsert && typeof tracker.upsertIssue === "function") {
        tracker.upsertIssue({
          key: event.key,
          title: event.title ?? issue.title,
          version: event.version ?? issue.version,
          description: event.description,
        });
      }
      const projectId = resolveDefaultProjectId(
        reposConfig,
        event.projectId ?? issue.projectId ?? null,
      );
      const task = upsertAssigned({
        key: event.key,
        title: event.title ?? issue.title,
        version: event.version ?? issue.version ?? "1",
        tracker: event.tracker ?? issue.tracker ?? "fixture",
        projectId,
      });
      return { ok: true, action: "upserted", task };
    }

    case "issue_updated":
    case "comment": {
      let task = loadTask(event.key);
      if (!task && tracker) {
        const issue = tracker.get(event.key);
        if (issue && typeof issue.then === "function") {
          throw new Error("intakeEvent comment with async get: resolve issue first");
        }
        if (issue) task = upsertAssigned(issue);
      }
      if (!task) return { ok: false, action: "unknown_key", key: event.key };

      const humanComment =
        event.comment?.author && event.comment.author !== "jarvis"
          ? event.comment
          : null;

      if (event.version) {
        task.lastSeenIssueVersion = event.version;
      }

      if (humanComment && task.phase === "open") {
        const body = humanComment.body ?? "";
        task.humanReply = body;
        task.blocked = null;
        // New input — allow another open session / follow-up.
        task.sessionAttempt = null;
        if (body) appendTranscript(task.key, { role: "you", text: body });
      }

      saveTask(task);
      return { ok: true, action: "updated", task };
    }

    default:
      throw new Error(`Unknown intake type: ${event.type}`);
  }
}

/**
 * Reconcile assigned issues from the issue tracker port into the ledger (no model).
 */
export async function reconcileAssigned(issueTracker, { reposConfig } = {}) {
  const assigned = await issueTracker.listAssigned();
  return assigned.map((issue) =>
    intakeEvent(
      {
        type: "assigned",
        key: issue.key,
        title: issue.title,
        version: issue.version,
        tracker: issue.tracker,
        projectId: issue.projectId,
      },
      { issueTracker, reposConfig },
    ),
  );
}
