import path from "node:path";
import { readJson } from "../fsutil.mjs";
import { getPaths } from "../paths.mjs";
import { buildReposConfig, loadSettingsFile } from "../settings.mjs";

/**
 * Branch naming and planning helpers.
 * Real git checkout is deferred until live repos are wired; the machine
 * records intended branches so implement sessions know where to work.
 */
export function loadReposConfig(reposPath) {
  reposPath = reposPath ?? getPaths().REPOS_PATH;
  const fileConfig = readJson(reposPath, { repos: [], defaults: { branchPrefix: "jarvis" } });
  // Tests / local overrides: non-empty repos[] skips ~/.jarvis/sources.json.
  const settings = Array.isArray(fileConfig.repos) && fileConfig.repos.length > 0
    ? null
    : loadSettingsFile();
  return buildReposConfig({ reposFileConfig: fileConfig, settings });
}

export function branchName(key, subtaskId, { branchPrefix = "jarvis" } = {}) {
  const slug = subtaskId && subtaskId !== "all" ? subtaskId : "main";
  return `${branchPrefix}/${key}/${slug}`;
}

/** Planned worktree under the product repo (not created until live git). */
export function worktreePathFor(repoPath, branch) {
  const parts = String(branch).split(/[/\\]+/).filter(Boolean);
  return path.join(repoPath, ".jarvis", "worktrees", ...parts);
}

export function reposForTask(task, reposConfig) {
  const all = reposConfig?.repos ?? [];
  if (!task?.projectId) return all;
  return all.filter((r) => (r.projectId ?? r.id) === task.projectId);
}

/**
 * Ensure every subtask (or the whole task) has a planned branch per repo.
 * Empty repoIds → repos for the task's project (not every configured project).
 * Returns branch records for the ledger / session prompt.
 */
export function planBranches(task, reposConfig = loadReposConfig()) {
  const prefix = reposConfig.defaults?.branchPrefix ?? "jarvis";
  const scoped = reposForTask(task, reposConfig);
  const defaultRepoIds = scoped.map((r) => r.id);

  const subtasks =
    task.subtasks?.length > 0
      ? task.subtasks
      : [{ id: "all", repoIds: defaultRepoIds, status: "pending" }];

  const branches = [];
  for (const sub of subtasks) {
    const repoIds = sub.repoIds?.length ? sub.repoIds : defaultRepoIds;
    for (const repoId of repoIds) {
      const repo = scoped.find((r) => r.id === repoId) ?? reposConfig.repos.find((r) => r.id === repoId);
      if (!repo) continue;
      const branch = branchName(task.key, sub.id, { branchPrefix: prefix });
      branches.push({
        subtaskId: sub.id,
        repoId,
        branch,
        baseBranch: repo.baseBranch,
        path: worktreePathFor(repo.path, branch),
        repoPath: repo.path,
        prepared: true,
      });
    }
  }
  return branches;
}
