import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createLocalBoardClient } from "../ui/clients/local-board.js";
import { createLocalChatClient } from "../ui/clients/local-chat.js";
import { createSdkChatClient } from "../ui/clients/sdk-chat.js";
import { createGenerationGate } from "../ui/lib/chat-contract.js";
import { renderMarkdown } from "../ui/lib/chat-markdown.js";
import { createFixtureServer } from "../src/fixture-ui-server.mjs";
import {
  eventsToMessages,
  mergeEventsById,
  mergeMessagesById,
} from "../ui/lib/sdk-chat-map.js";
import { normalizeBoardPayload } from "../ui/lib/board-contract.js";

describe("local board client", () => {
  it("surfaces fetch failure instead of empty cards", async () => {
    const board = createLocalBoardClient({
      fetchBoard: async () => {
        throw Object.assign(new Error("subtasks failed"), { code: "board_unavailable" });
      },
    });
    const state = await board.refresh();
    assert.equal(state.status, "error");
    assert.equal(state.error.code, "board_unavailable");
    assert.equal(state.payload, null);
  });

  it("keeps last cards when a later refresh fails", async () => {
    let fail = false;
    const board = createLocalBoardClient({
      fetchBoard: async () => {
        if (fail) throw new Error("boom");
        return {
          columns: [],
          cards: [
            {
              key: "card-1",
              task: "PROJ-123",
              title: "One",
              phase: "open",
              project: "proj-a",
              repository: "repo-a",
              auto_dispatch: { enabled: true, available: true },
            },
          ],
        };
      },
    });
    const ok = await board.refresh();
    assert.equal(ok.status, "ready");
    assert.equal(ok.payload.cards.length, 1);
    fail = true;
    const err = await board.refresh();
    assert.equal(err.status, "error");
    assert.equal(err.payload.cards[0].key, "card-1");
  });

  it("does not write when an action is unsupported", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      return {
        ok: true,
        json: async () => ({}),
      };
    };
    try {
      const board = createLocalBoardClient({
        fetchBoard: async () => ({
          columns: [],
          cards: [
            {
              key: "card-1",
              task: "PROJ-123",
              title: "One",
              phase: "open",
              actions: [],
            },
          ],
        }),
      });
      await board.refresh();
      const result = await board.runAction("card-1", "pause");
      assert.equal(result.ok, false);
      assert.equal(result.wrote, false);
      assert.equal(result.error.code, "unsupported_action");
      assert.equal(fetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("chat generation gate", () => {
  it("ignores stale tokens after a card change", () => {
    const gate = createGenerationGate();
    const first = gate.bump();
    const second = gate.bump();
    assert.equal(gate.isCurrent(first), false);
    assert.equal(gate.isCurrent(second), true);
  });
});

describe("local chat client", () => {
  it("keeps requestId open when a workflow decision fails", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const path = String(url);
      if (path.includes("/api/pipeline")) {
        return {
          ok: true,
          json: async () => ({
            columns: {
              open: [
                {
                  key: "PROJ-123",
                  title: "Export",
                  phase: "open",
                  transcript: [],
                  pendingApprovals: [{ id: "req-1", kind: "jira_comment", draft: "Ask?", status: "pending" }],
                },
              ],
            },
            approvals: [
              {
                taskKey: "PROJ-123",
                id: "req-1",
                kind: "jira_comment",
                draft: "Ask?",
              },
            ],
          }),
        };
      }
      if (path.includes("/approvals/")) {
        return {
          ok: false,
          statusText: "fail",
          json: async () => ({ error: { code: "decide_failed", message: "nope" } }),
        };
      }
      return { ok: false, statusText: "missing", json: async () => ({}) };
    };
    try {
      const board = {
        getSnapshot: () => ({
          payload: {
            cards: [{ key: "card-a", task: "PROJ-123", title: "Export", phase: "open" }],
          },
        }),
      };
      const chat = createLocalChatClient({ boardClient: board });
      await chat.selectCard("card-a");
      assert.equal(chat.getModel().decisions[0].requestId, "req-1");
      const result = await chat.respondDecision({ requestId: "req-1", accept: true });
      assert.equal(result.ok, false);
      assert.equal(result.keptOpen, true);
      assert.equal(result.requestId, "req-1");
      assert.equal(chat.getModel().decisions[0].requestId, "req-1");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("does not fall back to another ticket when the card is unknown to pipeline", async () => {
    const board = {
      getSnapshot: () => ({
        payload: {
          cards: [{ key: "card-orphan", task: "PROJ-999", title: "Orphan", phase: "open" }],
        },
      }),
    };
    const chat = createLocalChatClient({
      boardClient: board,
      fetchPipeline: async () => ({
        columns: {
          open: [{ key: "PROJ-1", title: "Other", transcript: [{ role: "you", text: "hi" }] }],
        },
        approvals: [],
      }),
    });
    const model = await chat.selectCard("card-orphan");
    assert.equal(model.status, "no_session");
    assert.equal(model.target.task, "PROJ-999");
    assert.equal(model.messages.length, 0);
  });
});

describe("markdown renderer", () => {
  it("renders fenced diffs without raw HTML", () => {
    const html = renderMarkdown('See:\n\n```diff\n-a\n+b\n```\n\n<script>x</script>');
    assert.match(html, /md-diff/);
    assert.match(html, /diff-del/);
    assert.match(html, /diff-add/);
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /<script>/);
  });
});

describe("chat refresh UI policy", () => {
  it("keeps composer draft across refresh and does not force scroll when reading older messages", async () => {
    const { mergeComposerDraft, computeStickToBottom } = await import("../ui/chat.js");
    assert.equal(mergeComposerDraft("hello", "hello world"), "hello world");
    assert.equal(mergeComposerDraft("kept", null), "kept");
    assert.equal(computeStickToBottom(10), true);
    assert.equal(computeStickToBottom(80), false);
  });
});

describe("fixture board/chat SDK", () => {
  it("opens distinct sessions for two PROJ-123 cards when pipeline is down", async () => {
    const { server, state } = createFixtureServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    try {
      const pipeline = await fetch(`${base}/api/pipeline`);
      assert.equal(pipeline.status, 404);

      const board = await fetch(`${base}/api/subtasks`).then((r) => r.json());
      const twins = board.cards.filter((c) => c.task === "PROJ-123");
      assert.equal(twins.length, 2);
      assert.equal(twins.every((c) => c.assigned === null), true);
      assert.equal(twins[0].key, "board/PROJ-123/api");
      assert.equal(twins[0].phase, "implement");
      assert.equal(twins[1].key, "board/PROJ-123/docs");
      assert.equal(twins[1].phase, "verification");
      const retained = board.cards.find((c) => c.retained === true);
      assert.equal(retained?.phase, "pr-maintain");
      assert.equal(retained?.assigned, false);

      const normalized = normalizeBoardPayload(board);
      assert.equal(normalized.payload.cards.find((c) => c.key === twins[0].key).assigned, null);
      assert.equal(normalized.payload.cards.find((c) => c.key === retained.key).retained, true);

      const a = await fetch(
        `${base}/api/chat/target?key=${encodeURIComponent("board/PROJ-123/api")}`,
      ).then((r) => r.json());
      const b = await fetch(
        `${base}/api/chat/target?key=${encodeURIComponent("board/PROJ-123/docs")}`,
      ).then((r) => r.json());
      assert.equal(a.session.id, "session-a");
      assert.equal(b.session.id, "session-b");
      assert.notEqual(a.session.id, b.session.id);
      assert.equal(a.session.backend, "sdk");
      assert.equal(a.session_host.backend, undefined);
      assert.equal(a.workflow.create, false);
      assert.equal(a.workflow.resume, false);

      const noPause = board.cards.find((c) => c.key === "board/PROJ-123/docs");
      assert.deepEqual(noPause.actions, []);

      const denied = await fetch(
        `${base}/api/board/cards/${encodeURIComponent("board/PROJ-123/docs")}/actions/pause`,
        { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      );
      assert.equal(denied.status, 400);
      assert.equal(
        state.cards.find((c) => c.key === "board/PROJ-123/docs").activity.state,
        "idle",
      );

      const history = await fetch(
        `${base}/api/chat/history?key=${encodeURIComponent("board/PROJ-123/api")}&session=session-a`,
      ).then((r) => r.json());
      assert.equal(history.events[0].type, "user.message");
      assert.equal(typeof history.events[0].data.content, "string");
      assert.ok(a.session_host.sessions.some((s) => s.id === "session-a-archive"));

      const archive = await fetch(
        `${base}/api/chat/history?key=${encodeURIComponent("board/PROJ-123/api")}&session=session-a-archive`,
      ).then((r) => r.json());
      assert.equal(archive.hasMore, true);
      assert.equal(archive.cursor, "older");
      const archiveOlder = await fetch(
        `${base}/api/chat/history?key=${encodeURIComponent("board/PROJ-123/api")}&session=session-a-archive&cursor=older`,
      ).then((r) => r.json());
      assert.ok((archiveOlder.events ?? []).length > 0);
    } finally {
      server.close();
    }
  });

  it("sdk chat client ignores a late target response after card change", async () => {
    class FakeWs {
      constructor() {
        this.readyState = 1;
        this.sent = [];
        queueMicrotask(() => {
          this.onopen?.();
          this.onmessage?.({
            data: JSON.stringify({
              type: "ready",
              sessionId: "session-b",
              historyTruncated: false,
              historyCursor: null,
            }),
          });
        });
      }
      send(data) {
        this.sent.push(data);
      }
      close() {}
    }
    let releaseA;
    const waitA = new Promise((resolve) => {
      releaseA = resolve;
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes(encodeURIComponent("board/PROJ-123/api")) && u.includes("target")) {
        await waitA;
        return {
          ok: true,
          json: async () => ({
            card: { key: "board/PROJ-123/api", task: "PROJ-123", title: "A" },
            session: {
              id: "session-a",
              state: "idle",
              readOnly: false,
              chat_available: true,
              generation: 1,
              backend: "sdk",
            },
            session_host: { sessions: [{ id: "session-a" }] },
            workflow: { create: false, resume: true },
          }),
        };
      }
      if (u.includes(encodeURIComponent("board/PROJ-123/docs")) && u.includes("target")) {
        return {
          ok: true,
          json: async () => ({
            card: { key: "board/PROJ-123/docs", task: "PROJ-123", title: "B" },
            session: {
              id: "session-b",
              state: "idle",
              readOnly: false,
              chat_available: true,
              generation: 1,
              backend: "sdk",
            },
            session_host: { sessions: [{ id: "session-b" }] },
            workflow: { create: true, resume: true },
          }),
        };
      }
      if (u.includes("history")) {
        return {
          ok: true,
          json: async () => ({
            events: u.includes("session-a")
              ? [{ id: "from-a", type: "assistant.message", data: { content: "A" } }]
              : [{ id: "from-b", type: "assistant.message", data: { content: "B" } }],
            cursor: null,
            hasMore: false,
          }),
        };
      }
      return { ok: false, statusText: "nope", json: async () => ({}) };
    };
    try {
      const chat = createSdkChatClient({ WebSocketImpl: FakeWs });
      const pendingA = chat.selectCard("board/PROJ-123/api");
      await chat.selectCard("board/PROJ-123/docs");
      releaseA();
      await pendingA;
      assert.equal(chat.getModel().session.id, "session-b");
      assert.equal(
        chat.getModel().messages.some((m) => String(m.text) === "A"),
        false,
      );
      assert.equal(chat.getModel().messages[0]?.text, "B");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("dedupes history and live messages by id", () => {
    const merged = mergeMessagesById(
      [{ id: "1", role: "agent", text: "a" }],
      [
        { id: "1", role: "agent", text: "a-live" },
        { id: "2", role: "user", text: "b" },
      ],
    );
    assert.equal(merged.length, 2);
    assert.equal(merged.find((m) => m.id === "1").text, "a-live");
  });

  it("composes assistant stream across distinct event ids per agent", () => {
    const events = [
      { id: "evt-11", type: "assistant.message_delta", data: { deltaContent: "Pier" } },
      { id: "evt-12", type: "assistant.message_delta", data: { deltaContent: "wszy" } },
      {
        id: "evt-sub-1",
        type: "assistant.message_delta",
        agentId: "sub",
        data: { deltaContent: "Other" },
      },
      { id: "evt-13", type: "assistant.message", data: { content: "Pierwszy" } },
    ];
    const merged = mergeEventsById(events, [
      { id: "evt-11", type: "assistant.message_delta", data: { deltaContent: "Pier" } },
    ]);
    assert.equal(merged.length, 4);
    const messages = eventsToMessages(merged);
    assert.equal(messages.find((m) => m.text === "Pierwszy")?.role, "agent");
    assert.equal(messages.some((m) => m.streaming && m.text === "Other"), true);
  });
});
