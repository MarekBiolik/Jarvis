function normalizeTrackers(issueTrackers) {
  if (!issueTrackers) return [];
  if (typeof issueTrackers === "string") return [issueTrackers];
  if (Array.isArray(issueTrackers)) return issueTrackers;
  return [];
}

/**
 * Fan-out issue tracker. Adapters injected for jira / github (later tasks).
 */
export function createIssueTrackerRouter({
  reposConfig,
  adapters = {},
} = {}) {
  const enabled = normalizeTrackers(reposConfig?.defaults?.issueTrackers);
  const byKind = new Map();

  function adapterFor(kind) {
    if (byKind.has(kind)) return byKind.get(kind);
    if (!enabled.includes(kind)) {
      throw new Error(
        `Issue tracker "${kind}" is not in defaults.issueTrackers (${enabled.join(", ")})`,
      );
    }
    const factory = adapters[kind];
    if (typeof factory !== "function") {
      throw new Error(`No issue tracker adapter registered for "${kind}"`);
    }
    const adapter = factory(reposConfig);
    byKind.set(kind, adapter);
    return adapter;
  }

  function inferKind(key, explicit) {
    if (explicit) return explicit;
    if (String(key).startsWith("gh-")) return "github";
    if (enabled.includes("jira")) return "jira";
    if (enabled.includes("github")) return "github";
    return enabled[0];
  }

  return {
    kind: "router",
    async listAssigned() {
      const out = [];
      for (const kind of enabled) {
        const adapter = adapterFor(kind);
        const issues = await adapter.listAssigned();
        for (const issue of issues) {
          out.push({ ...issue, tracker: issue.tracker ?? kind });
        }
      }
      return out;
    },

    async get(key, { trackerKind } = {}) {
      const kind = inferKind(key, trackerKind);
      const adapter = adapterFor(kind);
      const issue = await adapter.get(key);
      if (!issue) return null;
      return { ...issue, tracker: issue.tracker ?? kind };
    },

    async comment(key, body, { trackerKind } = {}) {
      const kind = inferKind(key, trackerKind);
      const adapter = adapterFor(kind);
      return adapter.comment(key, body);
    },
  };
}

export { normalizeTrackers };
