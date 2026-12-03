import { httpJson } from "../http.mjs";

function requireToken(env) {
  const token = env.GITHUB_TOKEN;
  if (!token) {
    throw new Error(
      'GitHub code host enabled but GITHUB_TOKEN is missing; set the token or remove "github" from defaults.codeHosts',
    );
  }
  return token;
}

function mapCombinedCi(state) {
  if (state === "success") return "green";
  if (state === "failure" || state === "error") return "red";
  return "pending";
}

function mapCheckRuns(checkRuns) {
  if (!checkRuns?.length) return null;
  const conclusions = checkRuns.map((r) => r.conclusion ?? r.status);
  if (checkRuns.some((r) => r.status !== "completed")) return "pending";
  if (conclusions.every((c) => c === "success" || c === "skipped" || c === "neutral")) {
    return "green";
  }
  if (conclusions.some((c) => c === "failure" || c === "timed_out" || c === "cancelled")) {
    return "red";
  }
  return "pending";
}

/**
 * GitHub.com REST adapter for one repo. Returns native PR shapes (router prefixes ids).
 */
export function createGitHubCodeHost({
  owner,
  repo,
  baseBranch = "main",
  token,
  apiBase = "https://api.github.com",
  fetchImpl = fetch,
  env = process.env,
} = {}) {
  token = token ?? requireToken(env);
  const root = `${apiBase.replace(/\/$/, "")}/repos/${owner}/${repo}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    Accept: "application/vnd.github+json",
  };

  async function api(path, opts = {}) {
    return httpJson(`${root}${path}`, { ...opts, headers: { ...headers, ...opts.headers }, fetchImpl });
  }

  async function ciForSha(sha) {
    if (!sha) return "pending";
    try {
      const checks = await api(`/commits/${encodeURIComponent(sha)}/check-runs`);
      const fromChecks = mapCheckRuns(checks.check_runs);
      if (fromChecks) return fromChecks;
    } catch {
      /* fall through to combined status */
    }
    try {
      const status = await api(`/commits/${encodeURIComponent(sha)}/status`);
      return mapCombinedCi(status.state);
    } catch {
      return "pending";
    }
  }

  async function behindBase(head, base) {
    try {
      const cmp = await api(
        `/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`,
      );
      return (cmp.behind_by ?? 0) > 0;
    } catch {
      return false;
    }
  }

  async function normalize(pr) {
    const sha = pr.head?.sha;
    const base = pr.base?.ref ?? baseBranch;
    const headRef = pr.head?.ref;
    const [ci, behind, reviews, comments] = await Promise.all([
      ciForSha(sha),
      behindBase(headRef, base),
      api(`/pulls/${pr.number}/reviews`).catch(() => []),
      api(`/issues/${pr.number}/comments`).catch(() => []),
    ]);
    const approved = (reviews ?? []).some((r) => r.state === "APPROVED");
    return {
      id: String(pr.number),
      nativeId: String(pr.number),
      key: undefined,
      repoId: undefined,
      branch: headRef,
      title: pr.title,
      draft: Boolean(pr.draft),
      ci,
      behind,
      comments: (comments ?? []).map((c) => ({
        id: String(c.id),
        body: c.body,
        author: c.user?.login === "jarvis" ? "jarvis" : c.user?.login ?? "reviewer",
        createdAt: c.created_at,
      })),
      approved,
      merged: Boolean(pr.merged_at) || pr.state === "closed" && pr.merged,
      url: pr.html_url ?? null,
      reviewers: [],
    };
  }

  return {
    kind: "github",
    async openDraft({ key, repoId, branch, title }) {
      try {
        const pr = await api("/pulls", {
          method: "POST",
          body: {
            title: title ?? `${key}: ${repoId}`,
            head: branch,
            base: baseBranch,
            draft: true,
          },
        });
        const n = await normalize(pr);
        return { ...n, key, repoId };
      } catch (err) {
        if (err.status === 422) {
          throw new Error(
            `GitHub openDraft failed for ${owner}/${repo} branch "${branch}": ${err.message} (branch must exist on the remote; Jarvis does not push)`,
          );
        }
        throw err;
      }
    },

    async markReady(nativeId) {
      const pr = await api(`/pulls/${nativeId}`, {
        method: "PATCH",
        body: { draft: false },
      });
      return normalize(pr);
    },

    async reply(nativeId, body, { inReplyTo = null } = {}) {
      const payload = { body };
      // Issue comments API has no parent; keep inReplyTo only in returned meta when unused.
      const entry = await api(`/issues/${nativeId}/comments`, {
        method: "POST",
        body: payload,
      });
      return {
        id: String(entry.id),
        body: entry.body,
        author: "jarvis",
        inReplyTo,
        createdAt: entry.created_at,
      };
    },

    async status(nativeId) {
      const pr = await api(`/pulls/${nativeId}`);
      return normalize(pr);
    },

    async listOpen() {
      const prs = await api("/pulls?state=open&per_page=100");
      const out = [];
      for (const pr of prs) {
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
      await api(`/pulls/${nativeId}/merge`, {
        method: "PUT",
        body: { merge_method: "merge" },
      });
      const pr = await api(`/pulls/${nativeId}`);
      return normalize(pr);
    },
  };
}

export function createGitHubCodeHostFactory({ env = process.env, fetchImpl, apiBase } = {}) {
  return (repo) => {
    if (!repo.owner || !repo.repo) {
      throw new Error(
        `GitHub repo "${repo.id}" needs owner and repo fields in repos.json`,
      );
    }
    return createGitHubCodeHost({
      owner: repo.owner,
      repo: repo.repo,
      baseBranch: repo.baseBranch ?? "main",
      env,
      fetchImpl,
      apiBase,
    });
  };
}

export { mapCombinedCi, mapCheckRuns };
