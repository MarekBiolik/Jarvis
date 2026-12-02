/**
 * Shared rule: a PR belongs to a Jarvis task when its branch is under
 * jarvis/<KEY>/ or its title starts with the issue key.
 */
export function prBelongsToTask(pr, key, { branchPrefix = "jarvis" } = {}) {
  if (!pr || !key) return false;
  const branch = pr.branch ?? "";
  const title = pr.title ?? "";
  const prefix = `${branchPrefix}/${key}/`;
  return branch.startsWith(prefix) || title.startsWith(key);
}
