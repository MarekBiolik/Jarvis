import { httpJson } from "../http.mjs";

export function encodeGitHubIssueKey(repoId, number) {
  return `gh-${repoId}-${number}`;
}

export function parseGitHubIssueKey(key) {
  if (!String(key).startsWith("gh-")) return null;
  const rest = String(key).slice(3);
  const idx = rest.lastIndexOf("-");
  if (idx <= 0) return null;
  const repoId = rest.slice(0, idx);
  const number = rest.slice(idx + 1);
  if (!/^\d+$/.test(number)) return null;
  return { repoId, number };
}

function resolveTrackerRepo(reposConfig) {
  const cfg = reposConfig?.defaults?.githubIssues;
  if (!cfg) {
    throw new Error(
      'GitHub Issues tracker enabled but defaults.githubIssues is missing (need { repoId } or { owner, repo })',
    );
  }
  if (cfg.owner && cfg.repo) {
    return {
      repoId: cfg.repoId ?? cfg.repo,
      owner: cfg.owner,
      repo: cfg.repo,
    };
  }
  if (cfg.repoId) {
    const repo = (reposConfig.repos ?? []).find((r) => r.id === cfg.repoId);
    if (!repo?.owner || !repo?.repo) {
      throw new Error(
        `defaults.githubIssues.repoId "${cfg.repoId}" must match a repos[] entry with owner and repo`,
      );
    }
    return { repoId: repo.id, owner: repo.owner, repo: repo.repo };
  }
  throw new Error(
    "defaults.githubIssues must include { owner, repo } or { repoId }",
  );
}

function requireToken(env) {
  const token = env.GITHUB_TOKEN;
  if (!token) {
    throw new Error(
      'GitHub Issues tracker enabled but GITHUB_TOKEN is missing; set the token or remove "github" from defaults.issueTrackers',
    );
  }
  return token;
}

/**
 * GitHub Issues as an issue tracker. Keys are gh-<repoId>-<n>.
 */
export function createGitHubIssuesTracker({
  owner,
  repo,
  repoId,
  token,
  apiBase = "https://api.github.com",
  fetchImpl = fetch,
  env = process.env,
} = {}) {
  token = token ?? requireToken(env);
  if (!owner || !repo || !repoId) {
    throw new Error("GitHub Issues tracker needs owner, repo, and repoId");
  }
  const root = `${apiBase.replace(/\/$/, "")}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    Accept: "application/vnd.github+json",
  };

  async function api(path, opts = {}) {
    return httpJson(`${root}${path}`, {
      ...opts,
      headers: { ...headers, ...opts.headers },
      fetchImpl,
    });
  }

  function mapIssue(raw) {
    return {
      key: encodeGitHubIssueKey(repoId, raw.number),
      title: raw.title,
      description: raw.body ?? "",
      version: String(raw.updated_at ?? raw.number),
      status: raw.state,
      assignee: raw.assignee?.login,
      comments: [],
      tracker: "github",
      github: { owner, repo, number: raw.number, repoId },
    };
  }

  return {
    kind: "github",
    async listAssigned() {
      const me = await api("/user");
      const login = me.login;
      const issues = await api(
        `/repos/${owner}/${repo}/issues?state=open&assignee=${encodeURIComponent(login)}&per_page=50`,
      );
      // GitHub returns PRs in the issues list — skip pull_request entries.
      return (issues ?? [])
        .filter((i) => !i.pull_request)
        .map(mapIssue);
    },

    async get(key) {
      const parsed = parseGitHubIssueKey(key);
      if (!parsed || parsed.repoId !== repoId) return null;
      try {
        const raw = await api(`/repos/${owner}/${repo}/issues/${parsed.number}`);
        if (raw.pull_request) return null;
        return mapIssue(raw);
      } catch (err) {
        if (err.status === 404) return null;
        throw err;
      }
    },

    async comment(key, body) {
      const parsed = parseGitHubIssueKey(key);
      if (!parsed || parsed.repoId !== repoId) {
        throw new Error(`Not a GitHub Issues key for repoId ${repoId}: ${key}`);
      }
      const entry = await api(
        `/repos/${owner}/${repo}/issues/${parsed.number}/comments`,
        { method: "POST", body: { body } },
      );
      return {
        id: String(entry.id),
        body: entry.body,
        author: "jarvis",
        createdAt: entry.created_at,
      };
    },
  };
}

export function createGitHubIssuesTrackerFactory({
  env = process.env,
  fetchImpl,
  apiBase,
} = {}) {
  return (reposConfig) => {
    const resolved = resolveTrackerRepo(reposConfig);
    return createGitHubIssuesTracker({
      ...resolved,
      env,
      fetchImpl,
      apiBase,
    });
  };
}
