import assert from "node:assert/strict";
import http from "node:http";
import { describe, it, before, after } from "node:test";
import {
  createGitHubCodeHost,
  mapCombinedCi,
  mapCheckRuns,
} from "../src/ports/code-host/github.mjs";
import { createCodeHostPort } from "../src/ports/code-host.mjs";

describe("GitHub CI mapping", () => {
  it("maps combined status", () => {
    assert.equal(mapCombinedCi("success"), "green");
    assert.equal(mapCombinedCi("failure"), "red");
    assert.equal(mapCombinedCi("pending"), "pending");
  });

  it("maps check runs", () => {
    assert.equal(
      mapCheckRuns([{ status: "completed", conclusion: "success" }]),
      "green",
    );
    assert.equal(
      mapCheckRuns([{ status: "in_progress", conclusion: null }]),
      "pending",
    );
    assert.equal(
      mapCheckRuns([{ status: "completed", conclusion: "failure" }]),
      "red",
    );
  });
});

describe("GitHub code host against fake HTTP", () => {
  let server;
  let baseUrl;
  let state;

  before(async () => {
    state = {
      pulls: [],
      comments: {},
      reviews: {},
      statuses: {},
      checks: {},
      compareBehind: 0,
    };
    server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const path = url.pathname;
      const send = (code, body) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };

      if (req.method === "POST" && path === "/repos/acme/app/pulls") {
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", () => {
          const body = JSON.parse(raw || "{}");
          if (body.head === "missing-branch") {
            send(422, { message: "Validation Failed" });
            return;
          }
          const pr = {
            number: state.pulls.length + 1,
            title: body.title,
            draft: body.draft !== false,
            head: { ref: body.head, sha: "abc123" },
            base: { ref: body.base },
            state: "open",
            merged: false,
            merged_at: null,
          };
          state.pulls.push(pr);
          state.comments[pr.number] = [];
          state.reviews[pr.number] = [];
          state.statuses["abc123"] = { state: "pending" };
          state.checks["abc123"] = { check_runs: [] };
          send(201, pr);
        });
        return;
      }

      const pullMatch = path.match(/^\/repos\/acme\/app\/pulls\/(\d+)$/);
      if (pullMatch && req.method === "GET") {
        const pr = state.pulls.find((p) => String(p.number) === pullMatch[1]);
        return send(pr ? 200 : 404, pr ?? { message: "Not Found" });
      }
      if (pullMatch && req.method === "PATCH") {
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", () => {
          const body = JSON.parse(raw || "{}");
          const pr = state.pulls.find((p) => String(p.number) === pullMatch[1]);
          if (!pr) return send(404, { message: "Not Found" });
          if (body.draft === false) pr.draft = false;
          send(200, pr);
        });
        return;
      }

      const mergeMatch = path.match(/^\/repos\/acme\/app\/pulls\/(\d+)\/merge$/);
      if (mergeMatch && req.method === "PUT") {
        const pr = state.pulls.find((p) => String(p.number) === mergeMatch[1]);
        if (!pr) return send(404, { message: "Not Found" });
        pr.merged = true;
        pr.merged_at = new Date().toISOString();
        pr.state = "closed";
        return send(200, { merged: true });
      }

      const listPulls = path === "/repos/acme/app/pulls";
      if (listPulls && req.method === "GET") {
        return send(
          200,
          state.pulls.filter((p) => p.state === "open" || !p.merged_at),
        );
      }

      const commentsMatch = path.match(/^\/repos\/acme\/app\/issues\/(\d+)\/comments$/);
      if (commentsMatch && req.method === "GET") {
        return send(200, state.comments[commentsMatch[1]] ?? []);
      }
      if (commentsMatch && req.method === "POST") {
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", () => {
          const body = JSON.parse(raw || "{}");
          const entry = {
            id: Date.now(),
            body: body.body,
            user: { login: "jarvis" },
            created_at: new Date().toISOString(),
          };
          state.comments[commentsMatch[1]] = state.comments[commentsMatch[1]] ?? [];
          state.comments[commentsMatch[1]].push(entry);
          send(201, entry);
        });
        return;
      }

      const reviewsMatch = path.match(/^\/repos\/acme\/app\/pulls\/(\d+)\/reviews$/);
      if (reviewsMatch && req.method === "GET") {
        return send(200, state.reviews[reviewsMatch[1]] ?? []);
      }

      const statusMatch = path.match(/^\/repos\/acme\/app\/commits\/([^/]+)\/status$/);
      if (statusMatch && req.method === "GET") {
        return send(200, state.statuses[statusMatch[1]] ?? { state: "pending" });
      }

      const checksMatch = path.match(/^\/repos\/acme\/app\/commits\/([^/]+)\/check-runs$/);
      if (checksMatch && req.method === "GET") {
        return send(200, state.checks[checksMatch[1]] ?? { check_runs: [] });
      }

      const compareMatch = path.match(/^\/repos\/acme\/app\/compare\/(.+)$/);
      if (compareMatch && req.method === "GET") {
        return send(200, { behind_by: state.compareBehind, ahead_by: 1 });
      }

      send(404, { message: `no mock for ${req.method} ${path}` });
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("opens draft, marks ready, replies, merges", async () => {
    const host = createGitHubCodeHost({
      owner: "acme",
      repo: "app",
      token: "test-token",
      apiBase: baseUrl,
    });

    const draft = await host.openDraft({
      key: "PROJ-1",
      repoId: "app",
      branch: "jarvis/PROJ-1/main",
      title: "PROJ-1: app",
    });
    assert.equal(draft.id, "1");
    assert.equal(draft.draft, true);
    assert.equal(draft.ci, "pending");

    const ready = await host.markReady("1");
    assert.equal(ready.draft, false);

    const comment = await host.reply("1", "thanks");
    assert.equal(comment.author, "jarvis");

    state.statuses.abc123 = { state: "success" };
    const merged = await host.merge("1");
    assert.equal(merged.merged, true);
  });

  it("surfaces missing-branch error without pushing", async () => {
    const host = createGitHubCodeHost({
      owner: "acme",
      repo: "app",
      token: "test-token",
      apiBase: baseUrl,
    });
    await assert.rejects(
      () =>
        host.openDraft({
          key: "PROJ-1",
          repoId: "app",
          branch: "missing-branch",
          title: "PROJ-1: x",
        }),
      /branch must exist/,
    );
  });

  it("createCodeHostPort requires GITHUB_TOKEN when github enabled", async () => {
    const port = createCodeHostPort({
      reposConfig: {
        defaults: { codeHosts: ["github"] },
        repos: [{ id: "app", host: "github", owner: "acme", repo: "app" }],
      },
      env: {},
    });
    await assert.rejects(
      () =>
        port.openDraft({
          key: "PROJ-1",
          repoId: "app",
          branch: "jarvis/PROJ-1/main",
          title: "PROJ-1",
        }),
      /GITHUB_TOKEN/,
    );
  });

  it("router prefixes github PR ids", async () => {
    const port = createCodeHostPort({
      reposConfig: {
        defaults: { codeHosts: ["github"], branchPrefix: "jarvis" },
        repos: [{ id: "app", host: "github", owner: "acme", repo: "app", baseBranch: "main" }],
      },
      env: { GITHUB_TOKEN: "t" },
      githubApiBase: baseUrl,
    });
    const pr = await port.openDraft({
      key: "PROJ-1",
      repoId: "app",
      branch: "jarvis/PROJ-1/main",
      title: "PROJ-1: app",
    });
    assert.equal(pr.id, "github:app:2");
  });
});
