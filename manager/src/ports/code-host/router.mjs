import { prBelongsToTask } from "./match.mjs";

function normalizeHosts(codeHosts) {
  if (!codeHosts) return [];
  if (typeof codeHosts === "string") return [codeHosts];
  if (Array.isArray(codeHosts)) return codeHosts;
  return [];
}

function parsePrId(prId) {
  const parts = String(prId).split(":");
  if (parts.length >= 3) {
    return { host: parts[0], repoId: parts[1], nativeId: parts.slice(2).join(":") };
  }
  return { host: "fixture", repoId: null, nativeId: String(prId) };
}

/**
 * Fan-out code host: each repo picks an adapter by `repo.host`.
 * Methods are async so live HTTP adapters can be awaited; fixture stays sync under await.
 */
export function createCodeHostRouter({
  reposConfig,
  adapters = {},
  branchPrefix,
} = {}) {
  const repos = reposConfig?.repos ?? [];
  const enabled = new Set(normalizeHosts(reposConfig?.defaults?.codeHosts));
  const prefix =
    branchPrefix ?? reposConfig?.defaults?.branchPrefix ?? "jarvis";

  const byRepoId = new Map();

  function adapterForRepo(repo) {
    if (byRepoId.has(repo.id)) return byRepoId.get(repo.id);

    const host = repo.host;
    if (!host) {
      throw new Error(
        `Repo "${repo.id}" has no host; set host to one of: ${[...enabled].join(", ") || "(none configured)"}`,
      );
    }
    if (!enabled.has(host)) {
      throw new Error(
        `Repo "${repo.id}" host "${host}" is not in defaults.codeHosts (${[...enabled].join(", ")})`,
      );
    }
    const factory = adapters[host];
    if (typeof factory !== "function") {
      throw new Error(
        `No code host adapter registered for "${host}" (repo "${repo.id}")`,
      );
    }
    const adapter = factory(repo);
    byRepoId.set(repo.id, adapter);
    return adapter;
  }

  function adapterForPrId(prId) {
    const { host, repoId, nativeId } = parsePrId(prId);
    if (host === "fixture") {
      throw new Error(`Fixture PR id "${prId}" is not valid on a live code host router`);
    }
    const repo = repos.find((r) => r.id === repoId);
    if (!repo) throw new Error(`Unknown repoId in PR id: ${prId}`);
    const adapter = adapterForRepo(repo);
    return { adapter, nativeId, host, repoId };
  }

  function withPrefixedId(host, repoId, pr) {
    if (!pr) return null;
    const nativeId = pr.nativeId ?? pr.id;
    return {
      ...pr,
      id: `${host}:${repoId}:${nativeId}`,
      nativeId: String(nativeId),
      host,
      repoId: pr.repoId ?? repoId,
    };
  }

  return {
    kind: "router",
    async openDraft({ key, repoId, branch, title }) {
      const repo = repos.find((r) => r.id === repoId);
      if (!repo) throw new Error(`Unknown repoId: ${repoId}`);
      const adapter = adapterForRepo(repo);
      const pr = await adapter.openDraft({ key, repoId, branch, title });
      return withPrefixedId(repo.host, repoId, pr);
    },

    async markReady(prId) {
      const { adapter, nativeId, host, repoId } = adapterForPrId(prId);
      return withPrefixedId(host, repoId, await adapter.markReady(nativeId));
    },

    async reply(prId, body, opts) {
      const { adapter, nativeId } = adapterForPrId(prId);
      return adapter.reply(nativeId, body, opts);
    },

    async status(prId) {
      const { adapter, nativeId, host, repoId } = adapterForPrId(prId);
      return withPrefixedId(host, repoId, await adapter.status(nativeId));
    },

    async listForKey(key, opts = {}) {
      const out = [];
      for (const repo of repos) {
        if (!repo.host || !enabled.has(repo.host)) continue;
        const adapter = adapterForRepo(repo);
        const listed = await (typeof adapter.listOpen === "function"
          ? adapter.listOpen(repo)
          : adapter.listForKey?.(key, opts) ?? []);
        for (const pr of listed) {
          const normalized = withPrefixedId(repo.host, repo.id, pr);
          if (prBelongsToTask(normalized, key, { branchPrefix: prefix })) {
            out.push({ ...normalized, key });
          }
        }
      }
      if (!opts.includeMerged) {
        return out.filter((pr) => !pr.merged);
      }
      return out;
    },

    async merge(prId) {
      const { adapter, nativeId, host, repoId } = adapterForPrId(prId);
      return withPrefixedId(host, repoId, await adapter.merge(nativeId));
    },
  };
}

export { parsePrId, normalizeHosts };
