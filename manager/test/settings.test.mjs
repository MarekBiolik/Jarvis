import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  projectsToRepos,
  integrationsToHostDefaults,
  buildReposConfig,
  normalizeSettings,
  saveSettingsFile,
  loadSettingsFile,
} from "../src/settings.mjs";

describe("settings", () => {
  let tmp;

  afterEach(() => {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    tmp = null;
  });

  it("projectsToRepos skips implement:false and expands roots", () => {
    const repos = projectsToRepos([
      { id: "harbor", path: "~/code/harbor", implement: false },
      {
        id: "lumen",
        label: "Lumen",
        path: "~/code/lumen",
        implement: true,
        roots: [{ id: "keel", path: "~/code/keel" }],
      },
    ]);
    assert.deepEqual(
      repos.map((r) => ({ id: r.id, projectId: r.projectId })),
      [
        { id: "lumen", projectId: "lumen" },
        { id: "keel", projectId: "lumen" },
      ],
    );
  });

  it("scans map to host lists; all off → empty", () => {
    assert.deepEqual(integrationsToHostDefaults({}), {
      issueTrackers: [],
      codeHosts: [],
    });
    assert.deepEqual(integrationsToHostDefaults({ task: true, pr: true }), {
      issueTrackers: ["jira", "github"],
      codeHosts: ["github", "bitbucket"],
    });
    assert.deepEqual(
      integrationsToHostDefaults({ jira: true, github: true, bitbucket: true }),
      {
        issueTrackers: ["jira", "github"],
        codeHosts: ["github", "bitbucket"],
      },
    );
  });

  it("normalizeSettings migrates legacy integrations to task/pr", () => {
    const migrated = normalizeSettings({
      integrations: { jira: true, bitbucket: true },
    });
    assert.deepEqual(migrated.integrations, { task: true, pr: true });
    assert.deepEqual(normalizeSettings({ integrations: { github: true } }).integrations, {
      task: true,
      pr: true,
    });
  });

  it("buildReposConfig prefers explicit repos.json repos for tests", () => {
    const cfg = buildReposConfig({
      reposFileConfig: {
        repos: [{ id: "app", path: "/tmp/app", baseBranch: "main" }],
        defaults: { tickMinutes: 3 },
      },
      settings: {
        projects: [{ id: "lumen", path: "~/code/lumen", implement: true }],
        integrations: { task: true },
      },
    });
    assert.equal(cfg.repos.length, 1);
    assert.equal(cfg.repos[0].id, "app");
    assert.equal(cfg.defaults.tickMinutes, 3);
  });

  it("buildReposConfig loads projects when repos.json has none", () => {
    const cfg = buildReposConfig({
      reposFileConfig: { defaults: { branchPrefix: "jarvis" } },
      settings: normalizeSettings({
        projects: [
          { id: "harbor", path: "~/code/harbor", implement: false },
          { id: "lumen", path: "~/code/lumen", implement: true },
        ],
        integrations: { pr: true },
      }),
    });
    assert.deepEqual(
      cfg.repos.map((r) => r.id),
      ["lumen"],
    );
    assert.deepEqual(cfg.defaults.codeHosts, ["github", "bitbucket"]);
    assert.deepEqual(cfg.defaults.issueTrackers, []);
  });

  it("save/load round-trip drops legacy core", () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-settings-"));
    const file = path.join(tmp, "sources.json");
    saveSettingsFile(
      {
        core: { id: "core", file: "x" },
        projects: [{ id: "a", path: "/a", implement: true }],
        integrations: { github: true },
      },
      file,
    );
    const loaded = loadSettingsFile(file);
    assert.equal(loaded.core, undefined);
    assert.equal(loaded.projects[0].id, "a");
    assert.deepEqual(loaded.integrations, { task: true, pr: true });
  });
});
