import assert from "node:assert/strict";
import http from "node:http";
import { describe, it, before, after } from "node:test";
import { createJiraCloudIssueTracker } from "../src/ports/issue-tracker/jira-cloud.mjs";
import { createIssueTrackerPort } from "../src/ports/issue-tracker.mjs";

describe("Jira Cloud issue tracker against fake HTTP", () => {
  let server;
  let baseUrl;
  let state;

  before(async () => {
    state = {
      issues: {
        "PROJ-1": {
          key: "PROJ-1",
          id: "10001",
          fields: {
            summary: "Export CSV",
            description: "Ship export",
            status: { name: "In Progress" },
            assignee: { emailAddress: "me@example.com" },
            updated: "2026-01-01T00:00:00.000+0000",
          },
        },
      },
      comments: {},
    };
    server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const path = url.pathname;
      const send = (code, body) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };

      if (req.method === "POST" && path === "/rest/api/3/search") {
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", () => {
          send(200, { issues: Object.values(state.issues) });
        });
        return;
      }

      const issueMatch = path.match(/^\/rest\/api\/3\/issue\/([^/]+)$/);
      if (issueMatch && req.method === "GET") {
        const issue = state.issues[decodeURIComponent(issueMatch[1])];
        return send(issue ? 200 : 404, issue ?? { errorMessages: ["Not Found"] });
      }

      const commentMatch = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/comment$/);
      if (commentMatch && req.method === "POST") {
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", () => {
          const entry = {
            id: "100",
            created: new Date().toISOString(),
          };
          state.comments[commentMatch[1]] = state.comments[commentMatch[1]] ?? [];
          state.comments[commentMatch[1]].push(entry);
          send(201, entry);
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

  it("lists, gets, and comments", async () => {
    const tracker = createJiraCloudIssueTracker({
      baseUrl,
      email: "me@example.com",
      apiToken: "token",
    });
    const assigned = await tracker.listAssigned();
    assert.equal(assigned.length, 1);
    assert.equal(assigned[0].key, "PROJ-1");
    assert.equal(assigned[0].tracker, "jira");

    const one = await tracker.get("PROJ-1");
    assert.equal(one.title, "Export CSV");

    const comment = await tracker.comment("PROJ-1", "hello");
    assert.equal(comment.author, "jarvis");
  });

  it("requires credentials when jira enabled", async () => {
    const port = createIssueTrackerPort({
      reposConfig: { defaults: { issueTrackers: ["jira"] }, repos: [] },
      env: {},
    });
    await assert.rejects(() => port.listAssigned(), /JIRA_BASE_URL/);
  });

  it("wires into createIssueTrackerPort", async () => {
    const port = createIssueTrackerPort({
      reposConfig: { defaults: { issueTrackers: ["jira"] }, repos: [] },
      env: {
        JIRA_BASE_URL: baseUrl,
        JIRA_EMAIL: "me@example.com",
        JIRA_API_TOKEN: "token",
      },
      jiraApiBase: baseUrl,
    });
    const assigned = await port.listAssigned();
    assert.equal(assigned[0].key, "PROJ-1");
  });
});
