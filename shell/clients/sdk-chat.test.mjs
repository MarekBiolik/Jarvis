import test from "node:test";
import assert from "node:assert/strict";
import { createSdkChatClient } from "./sdk-chat.js";

test("SDK resume submits the same session and generation while keeping readonly history", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path, options) => {
    requests.push({ path, options });
    const payload = path.includes("/target")
      ? { card: { assigned: true }, workflow: { resume: true },
          session: { id: "sdk-session", backend: "sdk", generation: 4, state: "stopped", chat_available: false } }
      : path.includes("/history")
        ? { events: [{ id: "message", type: "user.message", data: { content: "Saved context" } }] }
        : { ok: true };
    return { ok: true, json: async () => payload };
  };
  try {
    const client = createSdkChatClient();
    await client.selectCard("task/TEST-1/default");
    assert.equal(client.getModel().status, "readonly");
    assert.equal(client.getModel().messages[0].text, "Saved context");
    await client.resumeSession({ requestId: "resume-command" });
    const resume = requests.find(({ options }) => options.method === "POST");
    assert.equal(resume.path, "/api/chat/session/resume");
    assert.deepEqual(JSON.parse(resume.options.body), {
      key: "task/TEST-1/default", session: "sdk-session", generation: 4, requestId: "resume-command",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("host offline is visible instead of unavailable legacy chat", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({
    error: { code: "session_host_offline", message: "SDK host offline: Cannot start host" },
  }) });
  try {
    const client = createSdkChatClient();
    await client.selectCard("task/TEST-1/default");
    assert.equal(client.getModel().status, "error");
    assert.equal(client.getModel().error.code, "session_host_offline");
    assert.match(client.getModel().error.message, /SDK host offline/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("legacy resume preserves the configured transport without SDK fields", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path, options) => {
    requests.push({ path, options });
    return { ok: true, json: async () => ({
      card: { assigned: true }, workflow: { resume: true },
      session: { id: "legacy-session", backend: "legacy", chat_available: false },
    }) };
  };
  try {
    const client = createSdkChatClient({ paths: { target: "/target", resume: "/custom-legacy-resume" } });
    await client.selectCard("card");
    await client.resumeSession({ requestId: "resume-command" });
    const resume = requests.find(({ options }) => options.method === "POST");
    assert.equal(resume.path, "/custom-legacy-resume");
    assert.deepEqual(JSON.parse(resume.options.body), { key: "card", session: "legacy-session" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("retained chat follows host opt-in and remains read-only when required", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path, options) => {
    requests.push({ path, method: options.method });
    return {
      ok: true,
      json: async () => ({
        card: { task: "PROJ-200", retained: true, assigned: false },
        workflow: { create: true, resume: true },
        session: null,
      }),
    };
  };
  try {
    const normal = createSdkChatClient();
    await normal.selectCard("board/PROJ-200/retained");
    assert.equal(normal.getModel().capabilities.createSession, false);

    const optedIn = createSdkChatClient({ previewInMine: true });
    await optedIn.selectCard("board/PROJ-200/retained");
    assert.equal(optedIn.getModel().capabilities.createSession, true);

    const readOnly = createSdkChatClient({ previewInMine: true, readOnly: true });
    await readOnly.selectCard("board/PROJ-200/retained");
    assert.equal(readOnly.getModel().capabilities.createSession, false);
    assert.equal((await readOnly.createSession()).ok, false);
    assert.ok(requests.every((request) => request.method === "GET"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("older history precedes current messages and deduplicates replay", async () => {
  const originalFetch = globalThis.fetch;
  const event = (id) => ({ id, type: "user.message", data: { content: id } });
  globalThis.fetch = async (path) => {
    const url = new URL(path, "http://localhost");
    const payload = url.pathname.endsWith("/target")
      ? { card: { assigned: true }, session: { id: "current", backend: "sdk", generation: 1 } }
      : url.searchParams.has("cursor")
        ? { events: [event("old"), event("new")], hasMore: false }
        : { events: [event("new")], cursor: "older", hasMore: true };
    return { ok: true, json: async () => payload };
  };
  class Socket {
    close() {}
  }
  try {
    const client = createSdkChatClient({ WebSocketImpl: Socket });
    await client.selectCard("card");
    await client.loadOlder();
    assert.deepEqual(client.getModel().messages.map((message) => message.text), ["old", "new"]);
    await client.selectSession("archive");
    await client.loadOlder();
    assert.deepEqual(client.getModel().messages.map((message) => message.text), ["old", "new"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("interrupted current session loads archive history without opening a socket", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path) => {
    const url = new URL(path, "http://localhost");
    requests.push(url);
    if (url.pathname.endsWith("/target")) return { ok: true, json: async () => ({
      card: { assigned: true }, workflow: { create: true },
      session: { id: "interrupted", backend: "sdk", generation: 1, state: "interrupted", chat_available: false },
    }) };
    assert.equal(url.searchParams.has("generation"), false);
    return { ok: true, json: async () => url.searchParams.has("cursor")
      ? { events: [{ id: "older", type: "user.message", data: { content: "Earlier" } }], hasMore: false }
      : { events: [{ id: "answer", type: "tool.execution_complete",
          data: { toolCallId: "q", answer: "My answer" } }], cursor: "older", hasMore: true } };
  };
  class Socket {
    constructor() { throw new Error("Interrupted sessions must not connect"); }
  }
  try {
    const client = createSdkChatClient({ WebSocketImpl: Socket });
    await client.selectCard("card");
    assert.equal(client.getModel().status, "readonly");
    assert.equal(client.getModel().session.readOnly, true);
    assert.equal(client.getModel().capabilities.createSession, true);
    await client.loadOlder();
    assert.deepEqual(client.getModel().messages.filter((message) => message.role === "user")
      .map((message) => message.text), ["Earlier", "My answer"]);
    assert.equal(requests.filter((url) => url.pathname.endsWith("/history")).length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("read-only view of a live SDK session keeps the active history cursor's generation", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path) => {
    const url = new URL(path, "http://localhost");
    requests.push(url);
    return { ok: true, json: async () => url.pathname.endsWith("/target")
      ? { card: { assigned: true }, session: { id: "live", backend: "sdk", generation: 2, chat_available: true } }
      : url.searchParams.has("cursor") ? { events: [], hasMore: false }
        : { events: [], cursor: "older", hasMore: true } };
  };
  try {
    const client = createSdkChatClient({ readOnly: true });
    await client.selectCard("card");
    await client.loadOlder();
    assert.equal(client.getModel().status, "readonly");
    assert.deepEqual(requests.filter((url) => url.pathname.endsWith("/history"))
      .map((url) => url.searchParams.get("generation")), ["2", "2"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("legacy live sessions use the legacy socket without SDK history", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path) => {
    requests.push(path);
    return { ok: true, json: async () => ({
      card: { assigned: true }, workflow: { resume: true },
      session: { id: "legacy", backend: "legacy", chat_available: true },
    }) };
  };
  let socket;
  class Socket {
    constructor(url) { this.url = url; this.frames = []; socket = this; }
    send(frame) { this.frames.push(JSON.parse(frame)); }
    close() {}
  }
  try {
    const client = createSdkChatClient({ WebSocketImpl: Socket });
    await client.selectCard("card");
    assert.match(socket.url, /\/api\/chat\/ws\?/);
    assert.equal(requests.length, 1);
    socket.onmessage({ data: JSON.stringify({ type: "ready", sessionId: "legacy" }) });
    socket.onmessage({ data: JSON.stringify({
      type: "snapshot", permissions: [{ requestId: "permission", request: { kind: "shell" } }],
    }) });
    await client.sendMessage("hello");
    await client.respondDecision({ requestId: "permission", sessionId: "legacy", accept: false });
    assert.deepEqual(socket.frames, [{ type: "message", text: "hello" },
      { type: "permission", requestId: "permission", decision: "deny" }]);
    const again = await client.respondDecision({ requestId: "permission", sessionId: "legacy", accept: true });
    assert.equal(again.error.code, "decision_pending");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("live empty deltas do not make bubbles and question text survives completion", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (path) => ({
    ok: true,
    json: async () => path.includes("/target")
      ? { card: { assigned: true }, session: { id: "session", backend: "sdk",
                                              generation: 1, chat_available: true } }
      : { events: [], hasMore: false },
  });
  let socket;
  class Socket {
    constructor() { socket = this; }
    close() {}
  }
  try {
    const client = createSdkChatClient({ WebSocketImpl: Socket });
    await client.selectCard("card");
    const emit = (event) => socket.onmessage({ data: JSON.stringify({ type: "event", event }) });
    emit({ id: "d", type: "assistant.message_delta", data: { deltaContent: " " } });
    assert.equal(client.getModel().streaming, null);
    assert.deepEqual(client.getModel().messages, []);
    emit({ id: "s", type: "tool.execution_start",
      data: { toolCallId: "call", toolName: "ask_user", question: "Choose an option?" } });
    emit({ id: "c", type: "tool.execution_complete", data: { toolCallId: "call", error: false } });
    assert.equal(client.getModel().messages[0].tool.question, "Choose an option?");
    assert.equal(client.getModel().messages[0].tool.status, "ok");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("refresh follows a new session but never submits stale decisions", async () => {
  const originalFetch = globalThis.fetch;
  let generation = 1;
  globalThis.fetch = async (path) => ({
    ok: true,
    json: async () => path.includes("/target")
      ? { card: { assigned: true }, session: { id: `session-${generation}`, backend: "sdk",
                                              generation, chat_available: true } }
      : { events: [], hasMore: false },
  });
  let socket;
  class Socket {
    constructor() { this.frames = []; socket = this; }
    send(frame) { this.frames.push(JSON.parse(frame)); }
    close() {}
  }
  try {
    const client = createSdkChatClient({ WebSocketImpl: Socket });
    await client.selectCard("card");
    socket.onmessage({ data: JSON.stringify({ type: "ready", sessionId: "session-1" }) });
    socket.onmessage({ data: JSON.stringify({
      type: "snapshot", userInput: [{ requestId: "same", request: { question: "Old?" } }],
    }) });
    generation = 2;
    await client.refresh();
    socket.onmessage({ data: JSON.stringify({ type: "ready", sessionId: "session-2" }) });
    socket.onmessage({ data: JSON.stringify({
      type: "snapshot", userInput: [{ requestId: "same", request: { question: "New?" } }],
    }) });
    const result = await client.respondDecision({ requestId: "same", sessionId: "session-1", text: "old" });
    assert.equal(result.error.code, "session_mismatch");
    assert.deepEqual(socket.frames, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a stale decision cannot answer a reused request in a new generation", async () => {
  const originalFetch = globalThis.fetch;
  let generation = 1;
  globalThis.fetch = async (path) => ({
    ok: true,
    json: async () => path.includes("/target")
      ? { card: { assigned: true }, session: { id: "session", backend: "sdk",
                                              generation, chat_available: true } }
      : { events: [], hasMore: false },
  });
  let socket;
  class Socket {
    constructor() { this.frames = []; socket = this; }
    send(frame) { this.frames.push(JSON.parse(frame)); }
    close() {}
  }
  try {
    const client = createSdkChatClient({ WebSocketImpl: Socket });
    await client.selectCard("card");
    socket.onmessage({ data: JSON.stringify({ type: "ready", sessionId: "session" }) });
    socket.onmessage({ data: JSON.stringify({
      type: "snapshot", userInput: [{ requestId: "same", request: { question: "Old?" } }],
    }) });
    const old = client.getModel().decisions[0];
    generation = 2;
    await client.refresh();
    socket.onmessage({ data: JSON.stringify({ type: "ready", sessionId: "session" }) });
    socket.onmessage({ data: JSON.stringify({
      type: "snapshot", userInput: [{ requestId: "same", request: { question: "New?" } }],
    }) });
    const result = await client.respondDecision({ ...old, text: "old" });
    assert.equal(result.error.code, "session_mismatch");
    assert.deepEqual(socket.frames, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("SDK tier, recovery and session actions use configured transport", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path, options) => {
    requests.push({ path, ...options });
    const payload = path.includes("/target")
      ? { card: { assigned: true }, workflow: {
          create: true, resume: true, recovery_question: { id: "question", question: "Continue?", generation: 1 },
        }, session: { id: "session", backend: "sdk", generation: 1, chat_available: true } }
      : path.includes("/history") ? { events: [], hasMore: false } : { ok: true };
    return { ok: true, json: async () => payload };
  };
  let socket;
  class Socket {
    constructor() { this.frames = []; socket = this; }
    send(frame) { this.frames.push(JSON.parse(frame)); }
    close() {}
  }
  try {
    const client = createSdkChatClient({
      WebSocketImpl: Socket,
      paths: { target: "/target", history: "/history", create: "/create", resume: "/resume",
               ws: "/sdk-ws", legacyWs: "/legacy-ws", recovery: "/recovery" },
      writeIntent: { name: "X-Jarvis-Board", value: "1" },
    });
    await client.selectCard("card");
    await assert.rejects(() => client.setTier("high"), /not ready/);
    socket.onmessage({ data: JSON.stringify({ type: "ready", sessionId: "session" }) });
    await client.setTier("high");
    assert.deepEqual(socket.frames, [{ type: "tier", tier: "high" }]);
    await assert.rejects(() => client.answerRecovery("question", 0, "old"), /no longer active/);
    await client.answerRecovery("question", 1, "continue");
    const recovery = requests.find((request) => request.path === "/recovery");
    assert.equal(recovery.headers["X-Jarvis-Board"], "1");
    assert.deepEqual(JSON.parse(recovery.body), { key: "card", questionId: "question", answer: "continue" });
    await client.createSession({ tier: "high", requestId: "request" });
    const create = requests.find((request) => request.path === "/create");
    assert.deepEqual(JSON.parse(create.body), { key: "card", tier: "high", requestId: "request" });
    await client.resumeSession();
    assert.equal(requests.find((request) => request.path === "/resume").headers["X-Jarvis-Board"], "1");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
