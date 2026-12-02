import assert from "node:assert/strict";
import http from "node:http";
import { describe, it, before, after } from "node:test";
import {
  createGitHubIssuesTracker,
  encodeGitHubIssueKey,
  parseGitHubIssueKey,
} from "../src/ports/issue-tracker/github-issues.mjs";
import { createIssueTrackerPort } from "../src/ports/issue-tracker.mjs";

describe("GitHub issue keys", () => {
  it("encodes and parses gh-<repoId>-<n>", () => {
    assert.equal(encodeGitHubIssueKey("app", 7), "gh-app-7");
    assert.deepEqual(parseGitHubIssueKey("gh-app-7"), {
      repoId: "app",
      number: "7",
    });
    assert.deepEqual(parseGitHubIssueKey("gh-my-app-12"), {
      repoId: "my-app",
      number: "12",
    });
    assert.equal(parseGitHubIssueKey("PROJ-1"), null);
  });
});

describe("GitHub Issues tracker against fake HTTP", () => {
  let server;
  let baseUrl;

  before(async () => {
    server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const path = url.pathname;
      const send = (code, body) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };

      if (path === "/user" && req.method === "GET") {
        return send(200, { login: "marek" });
      }

      if (path === "/repos/acme/work/issues" && req.method === "GET") {
        return send(200, [
          {
            number: 3,
            title: "Ship export",
            body: "details",
            state: "open",
            updated_at: "2026-01-01T00:00:00Z",
            assignee: { login: "marek" },
          },
          {
            number: 4,
            title: "A PR",
            pull_request: { url: "https://example/pr/4" },
            state: "open",
            assignee: { login: "marek" },
          },
        ]);
      }

      const issueMatch = path.match(/^\/repos\/acme\/work\/issues\/(\d+)$/);
      if (issueMatch && req.method === "GET") {
        return send(200, {
          number: Number(issueMatch[1]),
          title: "Ship export",
          body: "details",
          state: "open",
          updated_at: "2026-01-01T00:00:00Z",
          assignee: { login: "marek" },
        });
      }

      const commentMatch = path.match(
        /^\/repos\/acme\/work\/issues\/(\d+)\/comments$/,
      );
      if (commentMatch && req.method === "POST") {
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", () => {
          const body = JSON.parse(raw || "{}");
          send(201, {
            id: 99,
            body: body.body,
            created_at: new Date().toISOString(),
          });
        });
        return;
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

  it("lists assigned issues with gh- keys and skips PRs", async () => {
    const tracker = createGitHubIssuesTracker({
      owner: "acme",
      repo: "work",
      repoId: "work",
      token: "t",
      apiBase: baseUrl,
    });
    const assigned = await tracker.listAssigned();
    assert.equal(assigned.length, 1);
    assert.equal(assigned[0].key, "gh-work-3");
    assert.equal(assigned[0].tracker, "github");
    assert.equal(assigned[0].github.number, 3);

    const one = await tracker.get("gh-work-3");
    assert.equal(one.title, "Ship export");

    const comment = await tracker.comment("gh-work-3", "on it");
    assert.equal(comment.author, "jarvis");
  });

  it("requires GITHUB_TOKEN and githubIssues config", async () => {
    const port = createIssueTrackerPort({
      reposConfig: {
        defaults: { issueTrackers: ["github"] },
        repos: [],
      },
      env: {},
    });
    await assert.rejects(() => port.listAssigned(), /githubIssues|GITHUB_TOKEN/);
  });

  it("wires into createIssueTrackerPort", async () => {
    const port = createIssueTrackerPort({
      reposConfig: {
        defaults: {
          issueTrackers: ["github"],
          githubIssues: { owner: "acme", repo: "work", repoId: "work" },
        },
        repos: [],
      },
      env: { GITHUB_TOKEN: "t" },
      githubApiBase: baseUrl,
    });
    const assigned = await port.listAssigned();
    assert.equal(assigned[0].key, "gh-work-3");
  });
});
