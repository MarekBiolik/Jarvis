import { httpJson } from "../http.mjs";

function requireToken(env) {
  const token = env.BITBUCKET_TOKEN;
  if (!token) {
    throw new Error(
      'Bitbucket code host enabled but BITBUCKET_TOKEN is missing; set the token or remove "bitbucket" from defaults.codeHosts',
    );
  }
  return token;
}

export function mapBitbucketStatuses(values) {
  const list = values ?? [];
  if (list.length === 0) return "pending";
  const states = list.map((s) => String(s.state ?? "").toUpperCase());
  if (states.some((s) => s === "INPROGRESS" || s === "PENDING")) return "pending";
  if (states.some((s) => s === "FAILED" || s === "STOPPED" || s === "ERROR")) return "red";
  if (states.every((s) => s === "SUCCESSFUL")) return "green";
  return "pending";
}

/**
 * Bitbucket Cloud API 2.0 adapter for one repo.
 */
export function createBitbucketCodeHost({
  workspace,
  repo,
  baseBranch = "main",
  token,
  apiBase = "https://api.bitbucket.org/2.0",
  fetchImpl = fetch,
  env = process.env,
} = {}) {
  token = token ?? requireToken(env);
  const root = `${apiBase.replace(/\/$/, "")}/repositories/${workspace}/${repo}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };

  async function api(path, opts = {}) {
    return httpJson(`${root}${path}`, {
      ...opts,
      headers: { ...headers, ...opts.headers },
      fetchImpl,
    });
  }

  async function ciForHash(hash) {
    if (!hash) return "pending";
    try {
      const data = await api(`/commit/${encodeURIComponent(hash)}/statuses`);
      return mapBitbucketStatuses(data.values);
    } catch {
      return "pending";
    }
  }

  async function isBehind(sourceBranch, destBranch) {
    try {
      const data = await api(
        `/commits?include=${encodeURIComponent(destBranch)}&exclude=${encodeURIComponent(sourceBranch)}&pagelen=1`,
      );
      return (data.values?.length ?? 0) > 0;
    } catch {
      return false;
    }
  }

  async function normalize(pr) {
    const id = String(pr.id);
    const branch = pr.source?.branch?.name;
    const dest = pr.destination?.branch?.name ?? baseBranch;
    const hash = pr.source?.commit?.hash;
    const [ci, behind, commentsPage] = await Promise.all([
      ciForHash(hash),
      isBehind(branch, dest),
      api(`/pullrequests/${id}/comments?pagelen=50`).catch(() => ({ values: [] })),
    ]);
    const approved = (pr.participants ?? []).some((p) => p.approved);
    return {
      id,
      nativeId: id,
      branch,
      title: pr.title,
      draft: Boolean(pr.draft),
      ci,
      behind,
      comments: (commentsPage.values ?? []).map((c) => ({
        id: String(c.id),
        body: c.content?.raw ?? "",
        author: c.user?.nickname === "jarvis" || c.user?.display_name === "jarvis"
          ? "jarvis"
          : c.user?.nickname ?? c.user?.display_name ?? "reviewer",
        createdAt: c.created_on,
      })),
      approved,
      merged: pr.state === "MERGED",
      url: pr.links?.html?.href ?? null,
      reviewers: [],
    };
  }

  return {
    kind: "bitbucket",
    async openDraft({ key, repoId, branch, title }) {
      try {
        const pr = await api("/pullrequests", {
          method: "POST",
          body: {
            title: title ?? `${key}: ${repoId}`,
            source: { branch: { name: branch } },
            destination: { branch: { name: baseBranch } },
            draft: true,
            close_source_branch: false,
          },
        });
        const n = await normalize(pr);
        return { ...n, key, repoId };
      } catch (err) {
        if (err.status === 400 || err.status === 404) {
          throw new Error(
            `Bitbucket openDraft failed for ${workspace}/${repo} branch "${branch}": ${err.message} (branch must exist on the remote; Jarvis does not push)`,
          );
        }
        throw err;
      }
    },

    async markReady(nativeId) {
      const pr = await api(`/pullrequests/${nativeId}`, {
        method: "PUT",
        body: { draft: false },
      });
      return normalize(pr);
    },

    async reply(nativeId, body, { inReplyTo = null } = {}) {
      const payload = { content: { raw: body } };
      if (inReplyTo) {
        payload.parent = { id: Number(inReplyTo) || inReplyTo };
      }
      const entry = await api(`/pullrequests/${nativeId}/comments`, {
        method: "POST",
        body: payload,
      });
      return {
        id: String(entry.id),
        body: entry.content?.raw ?? body,
        author: "jarvis",
        inReplyTo,
        createdAt: entry.created_on,
      };
    },

    async status(nativeId) {
      const pr = await api(`/pullrequests/${nativeId}`);
      return normalize(pr);
    },

    async listOpen() {
      const data = await api("/pullrequests?state=OPEN&pagelen=50");
      const out = [];
      for (const pr of data.values ?? []) {
        out.push(await normalize(pr));
      }
      return out;
    },

    async listForKey(key) {
      const all = await this.listOpen();
      return all.filter(
        (pr) =>
          (pr.branch ?? "").includes(`/${key}/`) || (pr.title ?? "").startsWith(key),
      );
    },

    async merge(nativeId) {
      await api(`/pullrequests/${nativeId}/merge`, {
        method: "POST",
        body: {
          merge_strategy: "merge_commit",
          close_source_branch: false,
        },
      });
      const pr = await api(`/pullrequests/${nativeId}`);
      return normalize(pr);
    },
  };
}

export function createBitbucketCodeHostFactory({
  env = process.env,
  fetchImpl,
  apiBase,
} = {}) {
  return (repo) => {
    const workspace = repo.workspace ?? repo.owner;
    if (!workspace || !repo.repo) {
      throw new Error(
        `Bitbucket repo "${repo.id}" needs workspace (or owner) and repo fields in repos.json`,
      );
    }
    return createBitbucketCodeHost({
      workspace,
      repo: repo.repo,
      baseBranch: repo.baseBranch ?? "main",
      env,
      fetchImpl,
      apiBase,
    });
  };
}
