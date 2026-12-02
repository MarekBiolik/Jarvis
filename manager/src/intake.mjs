import { upsertAssigned, loadTask, saveTask } from "./ledger.mjs";

/**
 * Normalize inbound events from webhook or tick into ledger updates.
 *
 * Supported types:
 * - assigned: { type, key, title?, version? }
 * - issue_updated: { type, key, title?, version?, comment? }
 * - comment: { type, key, comment: { body, author } }
 */
export function intakeEvent(event, { jira } = {}) {
  if (!event || !event.type) {
    throw new Error("intake event requires type");
  }

  switch (event.type) {
    case "assigned": {
      const issue = jira?.get(event.key) ?? {
        key: event.key,
        title: event.title ?? event.key,
        version: event.version ?? "1",
      };
      if (jira && event.upsert) {
        jira.upsertIssue({
          key: event.key,
          title: event.title ?? issue.title,
          version: event.version ?? issue.version,
          description: event.description,
        });
      }
      const task = upsertAssigned({
        key: event.key,
        title: event.title ?? issue.title,
        version: event.version ?? issue.version ?? "1",
      });
      return { ok: true, action: "upserted", task };
    }

    case "issue_updated":
    case "comment": {
      let task = loadTask(event.key);
      if (!task && jira) {
        const issue = jira.get(event.key);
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
        task.humanReply = humanComment.body ?? "";
        task.blocked = null;
        // New input — allow another open session / follow-up.
        task.sessionAttempt = null;
      }

      saveTask(task);
      return { ok: true, action: "updated", task };
    }

    default:
      throw new Error(`Unknown intake type: ${event.type}`);
  }
}

/**
 * Reconcile assigned issues from Jira port into the ledger (no model).
 */
export function reconcileAssigned(jira) {
  const assigned = jira.listAssigned();
  return assigned.map((issue) =>
    intakeEvent(
      { type: "assigned", key: issue.key, title: issue.title, version: issue.version },
      { jira },
    ),
  );
}
