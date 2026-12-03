import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { makeTempRoot, createTestDeps, cleanupRoot } from "./helpers.mjs";
import { intakeEvent } from "../src/intake.mjs";
import { stepTask } from "../src/machine.mjs";
import { boardPayload, subtasksPayload } from "../src/board.mjs";
import { createServer } from "../src/server.mjs";
import { writePlanArtifact } from "../src/ports/session.mjs";

describe("board API", () => {
  let root;

  afterEach(() => {
    if (root) cleanupRoot(root);
    root = null;
  });

  it("projects tasks into Observer-shaped subtask cards", async () => {
    root = makeTempRoot();
    const deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key }) => {
        if (phase === "open") {
          writePlanArtifact(key, {
            basedOn: "1",
            summary: "x",
            subtasks: [{ id: "api", title: "API", repoIds: ["app"] }],
          });
        }
      },
    });

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps);

    const board = boardPayload();
    assert.ok(Array.isArray(board.columns));
    assert.ok(Array.isArray(board.cards));
    assert.equal(board.cards.length, 1);
    assert.equal(board.cards[0].key, "PROJ-1:api");
    assert.equal(board.cards[0].task, "PROJ-1");
    assert.equal(board.cards[0].phase, "implement");
    assert.equal(board.cards[0].activity.state, "idle");
  });

  it("GET /api/board and /api/subtasks return the same card shape", async () => {
    root = makeTempRoot();
    const deps = createTestDeps(root, {
      sessionHandler: async () => {},
    });
    intakeEvent(
      { type: "assigned", key: "PROJ-1", title: "Export", version: "1" },
      { jira: deps.jira },
    );

    const server = createServer(deps);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();

    const getJson = (pathname) =>
      new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}${pathname}`, (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))));
        }).on("error", reject);
      });

    const board = await getJson("/api/board");
    const subtasks = await getJson("/api/subtasks");
    server.close();

    assert.equal(board.cards[0].task, "PROJ-1");
    assert.equal(board.cards[0].key, "PROJ-1:default");
    assert.equal(board.cards[0].title, "Export");
    assert.equal(board.cards[0].phase, "open");
    assert.equal(subtasks.cards[0].key, board.cards[0].key);
    assert.deepEqual(
      subtasks.columns.map((c) => c.id),
      ["open", "implement", "verification", "pr-maintain", "merged"],
    );
    assert.equal(subtasksPayload().cards.length, board.cards.length);
  });

  it("GET / is the pipeline and /orbit/ is the skill map", async () => {
    root = makeTempRoot();
    const deps = createTestDeps(root);
    const server = createServer(deps);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();

    const read = (pathname) =>
      new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}${pathname}`, (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () =>
            resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }),
          );
        }).on("error", reject);
      });

    const home = await read("/");
    const orbitShell = await read("/orbit/");
    const orbitMap = await read("/orbit/?embed=1");
    const hop = await read("/orbit");
    server.close();

    assert.equal(home.status, 200);
    assert.match(home.body, /Board/);
    assert.match(home.body, />Chat</);
    assert.match(home.body, /id="view-chat"/);
    assert.match(home.body, /led-board/);
    assert.match(home.body, /Orbit/);
    assert.equal(orbitShell.status, 200);
    assert.match(orbitShell.body, /id="orbit-frame"/);
    assert.equal(orbitMap.status, 200);
    assert.match(orbitMap.body, /id="graph"/);
    assert.equal(hop.status, 302);
    assert.equal(hop.headers.location, "/orbit/");
  });
});
