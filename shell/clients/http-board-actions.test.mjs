import test from "node:test";
import assert from "node:assert/strict";
import { createHttpBoardClient } from "./http-board.js";

function mockFetch(queue) {
  return async (url, init) => {
    const next = queue.shift();
    assert.ok(next, `unexpected fetch ${url}`);
    assert.equal(String(url), next.url);
    assert.equal(init?.method, next.method);
    if (next.body) {
      assert.deepEqual(JSON.parse(init.body), next.body);
    }
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      async json() {
        return next.json;
      },
      async text() {
        return JSON.stringify(next.json);
      },
    };
  };
}

test("preview flow posts preview then execute with token; reject posts nothing", async () => {
  const boardDoc = {
    columns: [{ id: "implement", label: "IMPLEMENT" }],
    generatedAt: "2026-01-01T00:00:00Z",
    cards: [
      {
        key: "board/PROJ-123/api",
        task: "PROJ-123",
        phase: "implement",
        assigned: true,
        actions: [
          {
            id: "ship",
            label: "Ship",
            kind: "button",
            flow: "preview",
          },
        ],
      },
    ],
    notices: [],
    boardActions: [],
  };

  const queue = [
    {
      url: "/api/board",
      method: "GET",
      status: 200,
      json: boardDoc,
    },
    {
      url: "/api/board/cards/board%2FPROJ-123%2Fapi/actions/ship",
      method: "POST",
      status: 200,
      body: { stage: "preview" },
      json: { summary: "Will ship", token: "tok-1" },
    },
    {
      url: "/api/board/cards/board%2FPROJ-123%2Fapi/actions/ship",
      method: "POST",
      status: 200,
      body: { stage: "execute", token: "tok-1" },
      json: { ok: true },
    },
    {
      url: "/api/board",
      method: "GET",
      status: 200,
      json: boardDoc,
    },
  ];
  globalThis.fetch = mockFetch(queue);

  const client = createHttpBoardClient({
    writeIntent: { name: "X-Board-Intent", value: "1" },
  });
  await client.refresh();
  const preview = await client.runAction("board/PROJ-123/api", "ship", {
    body: { stage: "preview" },
  });
  assert.equal(preview.ok, true);
  assert.equal(preview.preview.token, "tok-1");
  assert.equal(preview.wrote, false);

  const executed = await client.runAction("board/PROJ-123/api", "ship", {
    body: { stage: "execute", token: "tok-1" },
  });
  assert.equal(executed.ok, true);
  assert.equal(executed.wrote, true);
  assert.equal(queue.length, 0);
});
