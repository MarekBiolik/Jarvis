import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { makeTempRoot, createTestDeps, cleanupRoot } from "./helpers.mjs";
import { intakeEvent } from "../src/intake.mjs";
import { stepTask } from "../src/machine.mjs";
import { createServer } from "../src/server.mjs";
import { pipelinePayload, appendTranscript } from "../src/pipeline.mjs";
import { buildPrompt, writePlanArtifact } from "../src/ports/session.mjs";
import { writeJson } from "../src/fsutil.mjs";
import { taskDir } from "../src/paths.mjs";
import { loadTask, saveTask } from "../src/ledger.mjs";
import { postTaskMessage } from "../src/messages.mjs";
import { recordCursorRunUsage } from "../src/usage.mjs";

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
}

function request(port, pathname, { method = "GET", body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: pathname,
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = text;
          }
          resolve({ status: res.statusCode, headers: res.headers, body: json, text });
        });
      },
    );
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

describe("pipeline loop", () => {
  let root;

  afterEach(() => {
    if (root) cleanupRoot(root);
    root = null;
  });

  it("does not relaunch open after a finished run without new input", async () => {
    root = makeTempRoot();
    let launches = 0;
    const deps = createTestDeps(root, {
      sessionHandler: async ({ phase }) => {
        if (phase === "open") launches += 1;
        // No plan.json — empty finish
      },
    });

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps);
    assert.equal(launches, 1);

    await stepTask("PROJ-1", deps);
    await stepTask("PROJ-1", deps);
    assert.equal(launches, 1);

    const task = loadTask("PROJ-1");
    assert.equal(task.blocked, "no_artifact");
  });

  it("deferred open does not flip to no_artifact on later ticks", async () => {
    root = makeTempRoot();
    const deps = createTestDeps(root);
    deps.session = {
      kind: "cursor",
      async launch() {
        return {
          id: null,
          agentId: null,
          status: "deferred",
          reason: "CURSOR_API_KEY not set — session not launched",
        };
      },
    };

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps);
    await stepTask("PROJ-1", deps);
    const task = loadTask("PROJ-1");
    assert.equal(task.blocked, null);
    assert.match(task.lastDeferred?.reason ?? "", /CURSOR_API_KEY/);
  });

  it("GET /api/pipeline carries approval drafts", async () => {
    root = makeTempRoot();
    const deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key }) => {
        if (phase === "open") {
          writeJson(path.join(taskDir(key), "clarify.json"), {
            questions: ["Format?"],
          });
          writeJson(path.join(taskDir(key), "proposal.json"), {
            id: "jira-comment-PROJ-1",
            kind: "jira_comment",
            draft: "What date format?",
          });
        }
      },
    });

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps);

    const pipe = pipelinePayload();
    assert.equal(pipe.approvals.length, 1);
    assert.equal(pipe.approvals[0].draft, "What date format?");
    assert.equal(pipe.columns.open[0].pendingApprovals[0].kind, "jira_comment");

    const server = createServer(deps);
    await listen(server);
    const { port } = server.address();
    const res = await request(port, "/api/pipeline");
    server.close();
    assert.equal(res.status, 200);
    assert.equal(res.body.approvals[0].draft, "What date format?");
  });

  it("mock CI green clears waiting_ci path into verify session", async () => {
    root = makeTempRoot();
    let verifyLaunched = false;
    const deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key }) => {
        if (phase === "open") {
          writePlanArtifact(key, { basedOn: "1", summary: "x", subtasks: [] });
        }
        if (phase === "implement") {
          writeJson(path.join(taskDir(key), "implement.json"), {
            repoIds: ["app"],
            summary: "done",
          });
        }
        if (phase === "verify") {
          verifyLaunched = true;
          writeJson(path.join(taskDir(key), "verdict.json"), {
            action: "ready",
            summary: "ok",
          });
        }
      },
    });

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps);
    await stepTask("PROJ-1", deps);

    let result = await stepTask("PROJ-1", deps);
    assert.equal(result.blocked, "waiting_ci");

    const server = createServer(deps);
    await listen(server);
    const { port } = server.address();
    const pr = deps.bitbucket.listForKey("PROJ-1")[0];
    await request(port, `/api/mock/prs/${pr.id}/ci`, {
      method: "POST",
      body: { ci: "green" },
    });
    server.close();

    await stepTask("PROJ-1", deps);
    assert.equal(verifyLaunched, true);
    const task = loadTask("PROJ-1");
    assert.equal(task.blocked, "approval");
  });

  it("buildPrompt includes issue description", () => {
    const prompt = buildPrompt({
      phase: "open",
      key: "PROJ-1",
      cwd: "/tmp",
      extra: {
        issue: {
          key: "PROJ-1",
          title: "Export",
          description: "Export completed workouts as CSV.",
          comments: [],
        },
      },
    });
    assert.match(prompt, /Export completed workouts as CSV/);
    assert.match(prompt, /Do not change product-repo checkouts/);
  });

  it("chat message lands in transcript", async () => {
    root = makeTempRoot();
    const deps = createTestDeps(root, {
      sessionHandler: async () => {},
    });
    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    const result = await postTaskMessage("PROJ-1", "Use ISO dates", deps);

    const file = path.join(taskDir("PROJ-1"), "transcript.jsonl");
    assert.ok(fs.existsSync(file));
    const text = fs.readFileSync(file, "utf8");
    assert.match(text, /Use ISO dates/);
    assert.equal(loadTask("PROJ-1").humanReply, "Use ISO dates");
    assert.equal(result.mode, "continue");
  });

  it("chat resumes an implement session without open-only special case", async () => {
    root = makeTempRoot();
    const resumed = [];
    const deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key }) => {
        if (phase === "open") {
          writePlanArtifact(key, { basedOn: "1", summary: "x", subtasks: [] });
        }
        if (phase === "implement") {
          writeJson(path.join(taskDir(key), "implement.json"), {
            repoIds: ["app"],
            summary: "done",
          });
        }
      },
    });
    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps); // open → implement
    await stepTask("PROJ-1", deps); // implement → verify

    const taskBefore = loadTask("PROJ-1");
    assert.equal(taskBefore.phase, "verify");
    const agentId = taskBefore.runs.slice().reverse().find((r) => r.agentId)?.agentId;
    assert.ok(agentId);

    deps.session = {
      kind: "fake",
      modelId: "test",
      async resume({ key, agentId: id, message, extra }) {
        resumed.push({ key, agentId: id, message, phase: extra?.phase });
        return { id, agentId: id, status: "finished", provider: "fake", modelId: "test" };
      },
    };

    const result = await postTaskMessage("PROJ-1", "Also cover edge cases", deps);
    assert.equal(result.mode, "resumed");
    assert.equal(resumed.length, 1);
    assert.equal(resumed[0].phase, "verify");
    assert.equal(resumed[0].message, "Also cover edge cases");
    assert.equal(loadTask("PROJ-1").humanReply, null);
    assert.equal(loadTask("PROJ-1").runs.at(-1).phase, "verify");
  });

  it("chat continue stores follow-up when there is no agent to resume", async () => {
    root = makeTempRoot();
    const deps = createTestDeps(root);
    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    // Force implement with no runs / agent
    const task = loadTask("PROJ-1");
    task.phase = "implement";
    task.subtasks = [{ id: "api", status: "pending", repoIds: ["app"] }];
    saveTask(task);

    const result = await postTaskMessage("PROJ-1", "Prefer REST over GraphQL", deps);
    assert.equal(result.mode, "continue");
    assert.equal(loadTask("PROJ-1").humanReply, "Prefer REST over GraphQL");
    assert.equal(loadTask("PROJ-1").sessionAttempt, null);
  });

  it("GET /api/usage and pipeline card expose rollups", async () => {
    root = makeTempRoot();
    const deps = createTestDeps(root);
    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    recordCursorRunUsage({
      taskKey: "PROJ-1",
      phase: "open",
      sessionId: "agent-1",
      runId: "run-1",
      modelId: "composer-2.5",
      cumulativeUsage: { inputTokens: 11, outputTokens: 4, totalTokens: 15 },
      cost: 0.2,
    });

    const pipe = pipelinePayload();
    assert.equal(pipe.columns.open[0].usage.tokens.totalTokens, 15);
    assert.equal(pipe.columns.open[0].usage.costs.cents, 0.2);

    const server = createServer(deps);
    await listen(server);
    const { port } = server.address();
    const all = await request(port, "/api/usage");
    const one = await request(port, "/api/usage/PROJ-1");
    server.close();
    assert.equal(all.status, 200);
    assert.equal(one.status, 200);
    assert.equal(one.body.rollup.total.tokens.totalTokens, 15);
    assert.equal(one.body.summary.byModel[0].modelId, "composer-2.5");
  });

  it("HTML serves ledger chat without sample demo", async () => {
    root = makeTempRoot();
    const deps = createTestDeps(root);
    const server = createServer(deps);
    await listen(server);
    const { port } = server.address();
    const home = await request(port, "/");
    const orbit = await request(port, "/orbit/?embed=1");
    const settingsPage = await request(port, "/settings");
    server.close();
    assert.equal(home.status, 200);
    assert.match(home.text, /id="view-chat"/);
    assert.doesNotMatch(home.text, /data-run="settings"/);
    assert.doesNotMatch(home.text, /data-poc=/);
    assert.doesNotMatch(home.text, /Sample · 8 tasks/);
    assert.equal(settingsPage.status, 302);
    assert.equal(settingsPage.headers.location, "/orbit/?system=1");
    assert.equal(orbit.status, 200);
    assert.match(orbit.text, /id="orbit-settings"/);
    assert.match(orbit.text, /id="graph"/);
  });
});
