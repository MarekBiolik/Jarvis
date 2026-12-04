import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { acceptWebSocket } from "./ws-lite.mjs";

const PORT = Number(process.env.JARVIS_FIXTURE_PORT ?? 5212);
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UI_ROOT = path.join(PACKAGE_ROOT, "ui");
const ORBIT_ROOT = path.resolve(PACKAGE_ROOT, "..", "board");
const INTENT_HEADER = "x-jarvis-intent";
const INTENT_VALUE = "fixture";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".map": "application/json",
};

const FIXTURE_CONFIG = `import { createHttpBoardClient } from "./clients/http-board.js";
import { createSdkChatClient } from "./clients/sdk-chat.js";

export const SOURCE_MODE = "sdk";

export const WRITE_INTENT = {
  name: "x-jarvis-intent",
  value: "fixture",
};

export const BOARD_PATHS = {
  subtasks: "/api/subtasks",
  action: "/api/board/cards/:cardKey/actions/:actionId",
};

export const SDK_PATHS = {
  target: "/api/chat/target",
  history: "/api/chat/history",
  create: "/api/chat/session/create",
  resume: "/api/agent/resume",
  ws: "/api/chat/session-ws",
};

export function createClients() {
  const board = createHttpBoardClient({ paths: BOARD_PATHS });
  const chat = createSdkChatClient({
    paths: SDK_PATHS,
    writeIntent: WRITE_INTENT,
  });
  return { board, chat, mode: "sdk" };
}
`;

function now() {
  return new Date().toISOString();
}

function createState() {
  const older = Array.from({ length: 8 }, (_, i) => ({
    id: `old-${i + 1}`,
    type: i % 2 === 0 ? "user_message" : "assistant_message",
    text: i % 2 === 0 ? `Older note ${i + 1}` : `Earlier agent reply ${i + 1}`,
    at: `2026-01-01T00:0${i}:00.000Z`,
  }));
  const recentA = [
    {
      id: "a-1",
      type: "user_message",
      text: "Please implement the export path.",
      at: "2026-02-01T10:00:00.000Z",
    },
    {
      id: "a-2",
      type: "assistant_message",
      text: "Working on `repo-a` with skill **brain**.\n\n```diff\n@@\n-export function legacy() {}\n+export function exportCsv() {}\n```",
      at: "2026-02-01T10:01:00.000Z",
    },
    {
      id: "a-tool",
      type: "tool_status",
      name: "session-status",
      status: "ok",
      text: "Listed files in repo-a",
      at: "2026-02-01T10:01:30.000Z",
    },
  ];
  return {
    dropBoard: false,
    failDecide: false,
    cards: [
      {
        key: "card-proj-123-a",
        task: "PROJ-123",
        title: "Export history CSV",
        subtask: "api",
        phase: "analysis",
        project: "proj-a",
        repository: "repo-a",
        jira_url: "https://example.test/browse/PROJ-123",
        pr: null,
        activity: { state: "waiting", since: now(), reason: "Needs input" },
        sessions: [{ id: "sess-a", provider: "sdk" }],
        kind: "other",
        assigned: false,
        task_subtask_count: 2,
        actions: [],
        updatedAt: now(),
      },
      {
        key: "card-proj-123-b",
        task: "PROJ-123",
        title: "Export history CSV",
        subtask: "docs",
        phase: "review",
        project: "proj-a",
        repository: "repo-a",
        jira_url: "https://example.test/browse/PROJ-123",
        pr: null,
        activity: { state: "idle", since: now() },
        sessions: [{ id: "sess-b", provider: "sdk" }],
        kind: "other",
        assigned: false,
        task_subtask_count: 2,
        actions: [],
        updatedAt: now(),
      },
      {
        key: "card-readonly",
        task: "PROJ-200",
        title: "Archived spike",
        subtask: "default",
        phase: "review",
        project: "proj-a",
        repository: "repo-a",
        jira_url: null,
        pr: "https://example.test/repo-a/pull/3",
        activity: { state: "idle", since: now() },
        sessions: [{ id: "sess-ro", provider: "sdk", ended: true }],
        kind: "other",
        assigned: false,
        task_subtask_count: 1,
        actions: [],
        updatedAt: now(),
      },
    ],
    sessions: {
      "card-proj-123-a": {
        id: "sess-a",
        state: "waiting",
        readOnly: false,
        chat_available: true,
        generation: 3,
        altSession: "sess-a-archive",
        older,
        events: recentA,
        snapshot: {
          busy: false,
          permissions: [
            {
              requestId: "req-tool-1",
              tool: "pr",
              title: "Allow skill `pr`",
              description: "Agent wants to run skill **pr** on `repo-a`.",
            },
          ],
          userInput: {
            requestId: "req-q-1",
            title: "Which format?",
            prompt: "Pick an export format.",
            options: [
              { id: "csv", label: "CSV" },
              { id: "json", label: "JSON" },
            ],
            allowFreeform: true,
          },
          elicitation: {
            requestId: "req-form-1",
            title: "Export options",
            description: "Fill the form for skill `brain`.",
            fields: [
              { id: "path", label: "Output path", type: "text", value: "out/export.csv" },
              { id: "rows", label: "Row limit", type: "number", value: 100 },
              { id: "gzip", label: "Compress", type: "boolean", value: false },
              {
                id: "format",
                label: "Format",
                type: "choice",
                value: "csv",
                options: [
                  { id: "csv", label: "CSV" },
                  { id: "json", label: "JSON" },
                ],
              },
              {
                id: "cols",
                label: "Columns",
                type: "multi",
                value: ["date"],
                options: [
                  { id: "date", label: "Date" },
                  { id: "user", label: "User" },
                ],
              },
            ],
          },
          plan: {
            requestId: "req-plan-1",
            title: "Proposed plan",
            body: "1. Wire export\n2. Add tests\n3. Open PR via skill `pr`",
            actions: [
              { id: "ship", label: "Ship as proposed" },
              { id: "revise", label: "Revise scope" },
            ],
          },
        },
        canCreate: false,
        canResume: true,
      },
      "card-proj-123-b": {
        id: "sess-b",
        state: "idle",
        readOnly: false,
        chat_available: true,
        generation: 1,
        older: [],
        events: [
          {
            id: "b-1",
            type: "assistant_message",
            text: "Second subtask session for the same ticket.",
            at: "2026-02-01T11:00:00.000Z",
          },
        ],
        snapshot: { busy: false, permissions: [], userInput: null, elicitation: null, plan: null },
        canCreate: true,
        canResume: true,
      },
      "card-readonly": {
        id: "sess-ro",
        state: "idle",
        readOnly: true,
        chat_available: false,
        generation: 1,
        older: [],
        events: [
          {
            id: "ro-1",
            type: "system",
            text: "Session closed. Read only.",
            at: "2026-01-15T00:00:00.000Z",
          },
        ],
        snapshot: { busy: false },
        canCreate: false,
        canResume: false,
      },
    },
    archives: {
      "sess-a-archive": {
        id: "sess-a-archive",
        events: [
          {
            id: "arch-1",
            type: "assistant_message",
            text: "Archived turn from a prior generation.",
            at: "2026-01-20T00:00:00.000Z",
          },
        ],
      },
    },
    sockets: new Map(),
  };
}

function send(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body, null, 2));
}

function serveFile(res, root, rel) {
  const cleaned = String(rel || "index.html").replace(/^[/\\]+/, "");
  if (!cleaned || cleaned.split(/[/\\]/).includes("..")) {
    send(res, 404, { error: { code: "not_found", message: "not_found" } });
    return;
  }
  const rootResolved = path.resolve(root);
  const file = path.resolve(rootResolved, cleaned);
  if (file !== rootResolved && !file.startsWith(rootResolved + path.sep)) {
    send(res, 404, { error: { code: "not_found", message: "not_found" } });
    return;
  }
  let target = file;
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, "index.html");
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    send(res, 404, { error: { code: "not_found", message: "not_found" } });
    return;
  }
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    "content-type": MIME[ext] ?? "application/octet-stream",
    "cache-control": "no-store",
  });
  fs.createReadStream(target).pipe(res);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return {};
  }
}

function requireIntent(req, res) {
  const got = req.headers[INTENT_HEADER];
  if (got !== INTENT_VALUE) {
    send(res, 403, {
      error: { code: "intent_required", message: `Missing ${INTENT_HEADER}` },
    });
    return false;
  }
  return true;
}

function boardPayload(state) {
  return {
    columns: [
      { id: "open", label: "OPEN" },
      { id: "implement", label: "IMPLEMENT" },
      { id: "verification", label: "VERIFY" },
      { id: "pr-maintain", label: "MAINTAIN" },
      { id: "merged", label: "MERGED" },
    ],
    cards: state.cards,
    generatedAt: now(),
  };
}

function broadcast(state, cardKey, event) {
  for (const [key, sock] of state.sockets) {
    if (key.startsWith(`${cardKey}:`)) sock.send(event);
  }
}

function resolveSession(state, cardKey, sessionId) {
  const active = state.sessions[cardKey];
  if (active && (!sessionId || sessionId === active.id)) return { kind: "active", session: active };
  if (sessionId && state.archives[sessionId]) {
    return { kind: "archive", session: state.archives[sessionId] };
  }
  return null;
}

function streamReply(state, cardKey, text) {
  const session = state.sessions[cardKey];
  if (!session || session.readOnly) return;
  const messageId = `stream-${Date.now()}`;
  const parts = text.match(/.{1,18}/gs) || [text];
  session.snapshot.busy = true;
  broadcast(state, cardKey, { type: "snapshot", snapshot: session.snapshot });
  let i = 0;
  const tick = () => {
    if (i >= parts.length) {
      const full = parts.join("");
      const event = {
        id: messageId,
        type: "assistant_message",
        text: full,
        at: now(),
      };
      session.events.push(event);
      session.snapshot.busy = false;
      broadcast(state, cardKey, {
        type: "event",
        event: { type: "stream_end", messageId, text: full },
      });
      broadcast(state, cardKey, { type: "event", event });
      broadcast(state, cardKey, { type: "snapshot", snapshot: session.snapshot });
      return;
    }
    broadcast(state, cardKey, {
      type: "event",
      event: { type: "assistant_delta", messageId, text: parts[i] },
    });
    i += 1;
    setTimeout(tick, 35);
  };
  setTimeout(tick, 60);
}

function clearRequest(session, requestId) {
  const snap = session.snapshot;
  if (!snap) return;
  if (Array.isArray(snap.permissions)) {
    snap.permissions = snap.permissions.filter((p) => p.requestId !== requestId);
  }
  if (snap.userInput?.requestId === requestId) snap.userInput = null;
  if (snap.elicitation?.requestId === requestId) snap.elicitation = null;
  if (snap.plan?.requestId === requestId) snap.plan = null;
  if (Array.isArray(snap.plans)) {
    snap.plans = snap.plans.filter((p) => p.requestId !== requestId);
  }
}

export function createFixtureServer(state = createState()) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);

      if (req.method === "GET" && url.pathname === "/api/pipeline") {
        send(res, 404, {
          error: { code: "not_found", message: "pipeline unavailable in fixture" },
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/subtasks") {
        if (state.dropBoard || url.searchParams.get("fail") === "1") {
          send(res, 503, {
            error: { code: "board_unavailable", message: "Board source failed" },
          });
          return;
        }
        send(res, 200, boardPayload(state));
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/fixture/board-fail") {
        state.dropBoard = true;
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/fixture/board-ok") {
        state.dropBoard = false;
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/fixture/ws-drop") {
        const cardKey = String((await readBody(req)).cardKey || "");
        for (const [key, sock] of [...state.sockets]) {
          if (!cardKey || key.startsWith(`${cardKey}:`)) {
            sock.close();
            state.sockets.delete(key);
          }
        }
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/fixture/decide-fail") {
        state.failDecide = Boolean((await readBody(req)).fail !== false);
        send(res, 200, { ok: true, failDecide: state.failDecide });
        return;
      }

      const actionMatch = url.pathname.match(
        /^\/api\/board\/cards\/([^/]+)\/actions\/([^/]+)$/,
      );
      if (req.method === "POST" && actionMatch) {
        send(res, 400, {
          error: {
            code: "unsupported_action",
            message: "Fixture cards have no write actions",
          },
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/chat/target") {
        const key = url.searchParams.get("key");
        const card = state.cards.find((c) => c.key === key);
        const session = state.sessions[key];
        if (!card) {
          send(res, 404, { error: { code: "unknown_card", message: "Unknown card" } });
          return;
        }
        send(res, 200, {
          card,
          session: session
            ? {
                id: session.id,
                state: session.state,
                readOnly: session.readOnly,
                chat_available: session.chat_available,
                generation: session.generation,
              }
            : null,
          session_host: { backend: "sdk" },
          workflow: {
            canCreate: Boolean(session?.canCreate),
            canResume: Boolean(session?.canResume),
          },
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/chat/history") {
        const key = url.searchParams.get("key");
        const sessionId = url.searchParams.get("session");
        const cursor = url.searchParams.get("cursor");
        const resolved = resolveSession(state, key, sessionId);
        if (!resolved) {
          send(res, 404, { error: { code: "no_session", message: "No session" } });
          return;
        }
        if (resolved.kind === "archive") {
          send(res, 200, {
            events: resolved.session.events,
            cursor: null,
            hasMore: false,
          });
          return;
        }
        const session = resolved.session;
        if (!cursor) {
          send(res, 200, {
            events: session.events,
            cursor: session.older?.length ? "older" : null,
            hasMore: Boolean(session.older?.length),
          });
          return;
        }
        send(res, 200, {
          events: session.older ?? [],
          cursor: null,
          hasMore: false,
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/chat/session/create") {
        if (!requireIntent(req, res)) return;
        const body = await readBody(req);
        const key = body.key;
        state.sessions[key] = {
          id: `sess-new-${Date.now()}`,
          state: "idle",
          readOnly: false,
          chat_available: true,
          generation: 1,
          older: [],
          events: [],
          snapshot: { busy: false },
          canCreate: false,
          canResume: true,
        };
        send(res, 200, {
          ok: true,
          session: {
            id: state.sessions[key].id,
            state: "idle",
            generation: 1,
            chat_available: true,
          },
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/agent/resume") {
        if (!requireIntent(req, res)) return;
        const body = await readBody(req);
        const session = state.sessions[body.key];
        if (!session) {
          send(res, 404, { error: { code: "no_session", message: "No session" } });
          return;
        }
        session.state = "working";
        session.generation = Number(session.generation || 1) + 1;
        send(res, 200, {
          ok: true,
          session: {
            id: session.id,
            state: session.state,
            generation: session.generation,
            chat_available: true,
          },
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/config.js") {
        res.writeHead(200, {
          "content-type": "text/javascript; charset=utf-8",
          "cache-control": "no-store",
        });
        res.end(FIXTURE_CONFIG);
        return;
      }

      if (
        req.method === "GET" &&
        (url.pathname === "/" ||
          url.pathname === "/board" ||
          url.pathname === "/sessions" ||
          url.pathname === "/board.html" ||
          url.pathname === "/sessions.html")
      ) {
        serveFile(res, UI_ROOT, "index.html");
        return;
      }

      if (req.method === "GET" && (url.pathname === "/orbit" || url.pathname.startsWith("/orbit/"))) {
        if (url.pathname === "/orbit") {
          res.writeHead(302, { location: "/orbit/" });
          res.end();
          return;
        }
        const rel = decodeURIComponent(url.pathname.slice("/orbit/".length)) || "index.html";
        serveFile(res, ORBIT_ROOT, rel);
        return;
      }

      if (req.method === "GET") {
        const rel = url.pathname.slice(1);
        if (rel) {
          serveFile(res, UI_ROOT, rel);
          return;
        }
      }

      send(res, 404, { error: { code: "not_found", message: "not_found" } });
    } catch (err) {
      send(res, 500, {
        error: { code: "server_error", message: String(err?.message ?? err) },
      });
    }
  });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
    if (url.pathname !== "/api/chat/session-ws") {
      socket.destroy();
      return;
    }
    const cardKey = url.searchParams.get("key");
    const sessionId = url.searchParams.get("session");
    const client = acceptWebSocket(req, socket, head);
    if (!client) return;
    const sockKey = `${cardKey}:${sessionId}`;
    state.sockets.set(sockKey, client);
    const session = state.sessions[cardKey];
    client.send({ type: "ready", history: true });
    if (session && session.id === sessionId) {
      client.send({ type: "snapshot", snapshot: session.snapshot });
    }
    client.onMessage((raw) => {
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        return;
      }
      const sess = state.sessions[cardKey];
      if (!sess || sess.readOnly) {
        client.send({ type: "error", code: "readonly", message: "Session not writable" });
        return;
      }
      if (state.failDecide && data.type !== "message") {
        client.send({
          type: "error",
          code: "decide_failed",
          message: "Decision rejected by fixture",
        });
        return;
      }
      if (data.type === "message") {
        const event = {
          id: `u-${Date.now()}`,
          type: "user_message",
          text: String(data.text || ""),
          at: now(),
        };
        sess.events.push(event);
        broadcast(state, cardKey, { type: "event", event });
        streamReply(
          state,
          cardKey,
          "Ack. Continuing with skill `brain` on the open change.",
        );
        return;
      }
      if (
        data.type === "permission" ||
        data.type === "userInput" ||
        data.type === "elicitation" ||
        data.type === "plan"
      ) {
        const requestId = String(data.requestId || "");
        clearRequest(sess, requestId);
        const note = {
          id: `d-${Date.now()}`,
          type: "system",
          text: `Decision ${requestId} handled (${data.type})`,
          at: now(),
        };
        sess.events.push(note);
        broadcast(state, cardKey, {
          type: "event",
          event: { type: "decision_resolved", requestId },
        });
        broadcast(state, cardKey, { type: "event", event: note });
        broadcast(state, cardKey, { type: "snapshot", snapshot: sess.snapshot });
      }
    });
    socket.on("close", () => {
      if (state.sockets.get(sockKey) === client) state.sockets.delete(sockKey);
    });
  });

  return { server, state };
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("fixture-ui-server.mjs") ||
    process.argv[1].endsWith("fixture-ui-server.js"));

if (isMain) {
  const { server } = createFixtureServer();
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Jarvis fixture UI (SDK) listening on http://127.0.0.1:${PORT}`);
  });
}
