import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeTempRoot, createTestDeps, cleanupRoot } from "./helpers.mjs";
import { ensureScratch } from "../src/git/scratch.mjs";
import { planBranches, branchName } from "../src/git/branches.mjs";
import { scratchDir } from "../src/paths.mjs";

describe("isolation", () => {
  let root;

  afterEach(() => {
    if (root) cleanupRoot(root);
    root = null;
  });

  it("scratch dir is per-task and separate from product repos", () => {
    root = makeTempRoot();
    const deps = createTestDeps(root);
    const dir = ensureScratch("PROJ-1");
    assert.equal(dir, scratchDir("PROJ-1"));
    assert.ok(fs.existsSync(path.join(dir, "README.md")));
    assert.ok(!dir.startsWith(deps.reposConfig.repos[0].path));
  });

  it("planBranches names jarvis/<KEY>/<subtask> per repo", () => {
    root = makeTempRoot();
    const deps = createTestDeps(root);
    const branches = planBranches(
      {
        key: "PROJ-1",
        subtasks: [
          { id: "api", repoIds: ["app"] },
          { id: "e2e", repoIds: ["system-tests"] },
        ],
      },
      deps.reposConfig,
    );
    assert.deepEqual(
      branches.map((b) => b.branch),
      ["jarvis/PROJ-1/api", "jarvis/PROJ-1/e2e"],
    );
    assert.equal(branchName("PROJ-9", "all"), "jarvis/PROJ-9/main");
  });
});
