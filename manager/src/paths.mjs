import path from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function derived(root, { keepPackagePrompts = false } = {}) {
  return {
    MANAGER_ROOT: root,
    STATE_DIR: path.join(root, "state"),
    TASKS_DIR: path.join(root, "tasks"),
    SCRATCH_DIR: path.join(root, "scratch"),
    FIXTURES_DIR: path.join(root, "fixtures"),
    PROMPTS_DIR: keepPackagePrompts
      ? path.join(PACKAGE_ROOT, "prompts")
      : path.join(root, "prompts"),
    REPOS_PATH: path.join(root, "repos.json"),
    JIRA_FIXTURE: path.join(root, "fixtures", "jira.json"),
    BITBUCKET_FIXTURE: path.join(root, "fixtures", "bitbucket.json"),
  };
}

let current = derived(PACKAGE_ROOT);

/** Redirect all manager paths (tests). Keeps prompts from the real package. */
export function configurePaths(root) {
  current = derived(root, { keepPackagePrompts: root !== PACKAGE_ROOT });
  return current;
}

export function resetPaths() {
  current = derived(PACKAGE_ROOT);
  return current;
}

export function getPaths() {
  return current;
}

export function taskDir(key) {
  return path.join(current.TASKS_DIR, key);
}

export function statePath(key) {
  return path.join(current.STATE_DIR, `${key}.json`);
}

export function scratchDir(key) {
  return path.join(current.SCRATCH_DIR, key);
}

export { PACKAGE_ROOT };
