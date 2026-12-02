import { readJson } from "../fsutil.mjs";
import { getPaths } from "../paths.mjs";

/**
 * Branch naming and planning helpers.
 * Real git checkout is deferred until live repos are wired; the machine
 * records intended branches so implement sessions know where to work.
 */
export function loadReposConfig(reposPath) {
  reposPath = reposPath ?? getPaths().REPOS_PATH;
  return readJson(reposPath, { repos: [], defaults: { branchPrefix: "jarvis" } });
}

export function branchName(key, subtaskId, { branchPrefix = "jarvis" } = {}) {
  const slug = subtaskId && subtaskId !== "all" ? subtaskId : "main";
  return `${branchPrefix}/${key}/${slug}`;
}

/**
 * Ensure every subtask (or the whole task) has a planned branch per repo.
 * Returns branch records for the ledger / session prompt.
 */
export function planBranches(task, reposConfig = loadReposConfig()) {
  const prefix = reposConfig.defaults?.branchPrefix ?? "jarvis";
  const subtasks =
    task.subtasks?.length > 0
      ? task.subtasks
      : [{ id: "all", repoIds: reposConfig.repos.map((r) => r.id), status: "pending" }];

  const branches = [];
  for (const sub of subtasks) {
    const repoIds = sub.repoIds?.length
      ? sub.repoIds
      : reposConfig.repos.map((r) => r.id);
    for (const repoId of repoIds) {
      const repo = reposConfig.repos.find((r) => r.id === repoId);
      if (!repo) continue;
      branches.push({
        subtaskId: sub.id,
        repoId,
        branch: branchName(task.key, sub.id, { branchPrefix: prefix }),
        baseBranch: repo.baseBranch,
        path: repo.path,
        prepared: true,
      });
    }
  }
  return branches;
}
