import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { makeTempRoot, createTestDeps, cleanupRoot } from "./helpers.mjs";
import { intakeEvent } from "../src/intake.mjs";
import { stepTask } from "../src/machine.mjs";
import { boardPayload } from "../src/board.mjs";
import { createServer } from "../src/server.mjs";
import { writePlanArtifact } from "../src/ports/session.mjs";

describe("board API", () => {
  let root;

  afterEach(() => {
    if (root) cleanupRoot(root);
    root = null;
  });

  it("groups tasks into phase columns", async () => {
    root = makeTempRoot();
    const deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key }) => {
        if (phase === "open") {
          writePlanArtifact(key, { basedOn: "1", summary: "x", subtasks: [] });
        }
      },
    });

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps);

    const board = boardPayload();
    assert.equal(board.columns.implement.length, 1);
    assert.equal(board.columns.implement[0].key, "PROJ-1");
    assert.equal(board.columns.implement[0].badge, "idle");
    assert.equal(board.columns.open.length, 0);
  });

  it("GET /api/board returns JSON columns", async () => {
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

    const body = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}/api/board`, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))));
      }).on("error", reject);
    });

    server.close();
    assert.equal(body.columns.open[0].key, "PROJ-1");
    assert.equal(body.columns.open[0].title, "Export");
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
