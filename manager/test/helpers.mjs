import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFixtureIssueTracker } from "../src/ports/issue-tracker.mjs";
import { createFixtureCodeHost } from "../src/ports/code-host.mjs";
import { createFakeSessionPort } from "../src/ports/session.mjs";
import { configurePaths, resetPaths } from "../src/paths.mjs";
import { readJson } from "../src/fsutil.mjs";

export function makeTempRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-mgr-"));
  for (const sub of ["state", "tasks", "scratch", "fixtures", "repos/app", "repos/system-tests"]) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  fs.writeFileSync(
    path.join(dir, "fixtures", "jira.json"),
    JSON.stringify(
      {
        assignee: "me",
        issues: {
          "PROJ-1": {
            key: "PROJ-1",
            title: "Add workout history export",
            description: "Export completed workouts as CSV.",
            assignee: "me",
            status: "In Progress",
            version: "1",
            comments: [],
          },
        },
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(
    path.join(dir, "fixtures", "bitbucket.json"),
    JSON.stringify({ prs: {} }, null, 2),
  );
  fs.writeFileSync(
    path.join(dir, "repos.json"),
    JSON.stringify(
      {
        repos: [
          {
            id: "app",
            label: "App",
            path: path.join(dir, "repos", "app"),
            baseBranch: "main",
            ciGates: ["jenkins"],
          },
          {
            id: "system-tests",
            label: "System tests",
            path: path.join(dir, "repos", "system-tests"),
            baseBranch: "main",
            ciGates: ["jenkins"],
          },
        ],
        defaults: { parallelRuns: 1, branchPrefix: "jarvis" },
      },
      null,
      2,
    ),
  );
  return dir;
}

export function installRoot(root) {
  configurePaths(root);
  return root;
}

export function cleanupRoot(root) {
  resetPaths();
  fs.rmSync(root, { recursive: true, force: true });
}

export function createTestDeps(root, { sessionHandler } = {}) {
  installRoot(root);
  const codeHost = createFixtureCodeHost({
    fixturePath: path.join(root, "fixtures", "bitbucket.json"),
  });
  const issueTracker = createFixtureIssueTracker({
    fixturePath: path.join(root, "fixtures", "jira.json"),
  });
  return {
    issueTracker,
    /** @deprecated use issueTracker */
    jira: issueTracker,
    codeHost,
    /** @deprecated use codeHost */
    bitbucket: codeHost,
    session: createFakeSessionPort({ handler: sessionHandler }),
    reposConfig: readJson(path.join(root, "repos.json")),
    root,
  };
}
