import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createCodeHostPort,
  createCodeHostRouter,
  prBelongsToTask,
} from "../src/ports/code-host.mjs";

describe("prBelongsToTask", () => {
  it("matches jarvis/<KEY>/ branch prefix", () => {
    assert.equal(
      prBelongsToTask({ branch: "jarvis/PROJ-1/main", title: "x" }, "PROJ-1"),
      true,
    );
    assert.equal(
      prBelongsToTask({ branch: "jarvis/PROJ-2/main", title: "x" }, "PROJ-1"),
      false,
    );
  });

  it("matches title starting with key", () => {
    assert.equal(
      prBelongsToTask({ branch: "feature/x", title: "PROJ-1: export" }, "PROJ-1"),
      true,
    );
  });
});

function fakeAdapter(host, store) {
  return (repo) => ({
    kind: host,
    openDraft({ key, repoId, branch, title }) {
      const id = String(store.next++);
      const pr = {
        id,
        key,
        repoId,
        branch,
        title,
        draft: true,
        ci: "pending",
        behind: false,
        comments: [],
        approved: false,
        merged: false,
      };
      store.prs.push(pr);
      return pr;
    },
    markReady(id) {
      const pr = store.prs.find((p) => p.id === id);
      pr.draft = false;
      return pr;
    },
    reply() {
      return { id: "c1" };
    },
    status(id) {
      return store.prs.find((p) => p.id === id) ?? null;
    },
    listOpen() {
      return store.prs.filter((p) => p.host === host || true);
    },
    listForKey(key) {
      return store.prs.filter((p) => p.key === key);
    },
    merge(id) {
      const pr = store.prs.find((p) => p.id === id);
      pr.merged = true;
      return pr;
    },
  });
}

describe("code host router", () => {
  it("routes openDraft per repo.host and prefixes PR ids", async () => {
    const ghStore = { next: 1, prs: [] };
    const bbStore = { next: 1, prs: [] };
    const reposConfig = {
      defaults: { codeHosts: ["github", "bitbucket"], branchPrefix: "jarvis" },
      repos: [
        { id: "app", host: "github", owner: "acme", repo: "app" },
        { id: "tests", host: "bitbucket", workspace: "acme", repo: "tests" },
      ],
    };
    const router = createCodeHostRouter({
      reposConfig,
      adapters: {
        github: fakeAdapter("github", ghStore),
        bitbucket: fakeAdapter("bitbucket", bbStore),
      },
    });

    const ghPr = await router.openDraft({
      key: "PROJ-1",
      repoId: "app",
      branch: "jarvis/PROJ-1/main",
      title: "PROJ-1: app",
    });
    const bbPr = await router.openDraft({
      key: "PROJ-1",
      repoId: "tests",
      branch: "jarvis/PROJ-1/main",
      title: "PROJ-1: tests",
    });

    assert.equal(ghPr.id, "github:app:1");
    assert.equal(bbPr.id, "bitbucket:tests:1");

    const listed = await router.listForKey("PROJ-1");
    assert.equal(listed.length, 2);
    assert.ok(listed.every((p) => p.id.includes(":")));
  });

  it("filters listForKey by branch/title match rule", async () => {
    const store = { next: 1, prs: [] };
    const adapterFactory = (repo) => {
      const inner = fakeAdapter("github", store)(repo);
      return {
        ...inner,
        listOpen() {
          return [
            {
              id: "9",
              repoId: repo.id,
              branch: "jarvis/PROJ-1/main",
              title: "PROJ-1: ok",
              merged: false,
            },
            {
              id: "10",
              repoId: repo.id,
              branch: "other/branch",
              title: "Unrelated",
              merged: false,
            },
          ];
        },
      };
    };
    const router = createCodeHostRouter({
      reposConfig: {
        defaults: { codeHosts: ["github"], branchPrefix: "jarvis" },
        repos: [{ id: "app", host: "github" }],
      },
      adapters: { github: adapterFactory },
    });
    const listed = await router.listForKey("PROJ-1");
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, "github:app:9");
  });

  it("does not expose rebase on the router", () => {
    const router = createCodeHostRouter({
      reposConfig: {
        defaults: { codeHosts: ["github"] },
        repos: [{ id: "app", host: "github" }],
      },
      adapters: {
        github: () => ({
          openDraft() {},
          listOpen() {
            return [];
          },
        }),
      },
    });
    assert.equal(typeof router.rebase, "undefined");
    assert.equal(typeof router.setCi, "undefined");
  });
});

describe("createCodeHostPort", () => {
  it("returns fixture when codeHosts is unset", () => {
    const port = createCodeHostPort({
      reposConfig: { defaults: {}, repos: [] },
      fixtureOptions: { fixturePath: "nonexistent-will-use-default-on-write-only" },
    });
    // Without a real path, kind is enough — use in-memory via temp in other tests.
    assert.equal(port.kind, "fixture");
    assert.equal(typeof port.rebase, "function");
    assert.equal(typeof port.setCi, "function");
  });

  it("returns router when codeHosts is set", () => {
    const port = createCodeHostPort({
      reposConfig: {
        defaults: { codeHosts: ["github"] },
        repos: [{ id: "app", host: "github" }],
      },
      adapters: {
        github: () => ({
          listOpen() {
            return [];
          },
        }),
      },
    });
    assert.equal(port.kind, "router");
  });
});
