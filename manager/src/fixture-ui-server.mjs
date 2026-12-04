import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { acceptWebSocket } from "./ws-lite.mjs";

const PORT = Number(process.env.JARVIS_FIXTURE_PORT ?? 5212);
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UI_ROOT = path.join(PACKAGE_ROOT, "ui");
const ORBIT_ROOT = path.resolve(PACKAGE_ROOT, "..", "board");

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
import { createHttpChatClient } from "./clients/http-chat.js";

export const SOURCE_MODE = "http";

export const HTTP_PATHS = {
  board: {
    subtasks: "/api/subtasks",
    action: "/api/board/cards/:cardKey/actions/:actionId",
  },
  chat: {
    target: "/api/chat/target",
    history: "/api/chat/history",
    message: "/api/chat/message",
    decide: "/api/chat/decide",
    create: "/api/chat/sessions",
    resume: "/api/chat/sessions/resume",
    ws: "/api/chat/ws",
  },
};

export function createClients() {
  const board = createHttpBoardClient({ paths: HTTP_PATHS.board });
  const chat = createHttpChatClient({ paths: HTTP_PATHS.chat });
  return { board, chat, mode: "http" };
}
`;

function now() {
  return new Date().toISOString();
}

function createState() {
  const older = Array.from({ length: 8 }, (_, i) => ({
    id: `old-${i + 1}`,
    role: i % 2 === 0 ? "user" : "agent",
    text: i % 2 === 0 ? `Older note ${i + 1}` : `Earlier agent reply ${i + 1}`,
    at: `2026-01-01T00:0${i}:00.000Z`,
  }));
  const recentA = [
    {
      id: "a-1",
      role: "user",
      text: "Please implement the export path.",
      at: "2026-02-01T10:00:00.000Z",
    },
    {
      id: "a-2",
      role: "agent",
      text: "Working on `repo-a` with skill **brain**.\n\n```diff\n@@\n-export function legacy() {}\n+export function exportCsv() {}\n```",
      at: "2026-02-01T10:01:00.000Z",
    },
    {
      id: "a-tool",
      role: "tool",
      text: "Listed files in repo-a",
      tool: { name: "session-status", status: "ok" },
      at: "2026-02-01T10:01:30.000Z",
    },
  ];
  const recentB = [
    {
      id: "b-1",
      role: "agent",
      text: "Second subtask session for the same ticket.",
      at: "2026-02-01T11:00:00.000Z",
    },
  ];

  return {
    dropBoard: false,
    cards: [
      {
        key: "card-proj-123-a",
        task: "PROJ-123",
        title: "Export history CSV",
        subtask: "api",
        phase: "implement",
        project: "proj-a",
        repository: "repo-a",
        jira_url: "https://example.test/browse/PROJ-123",
        pr: null,
        activity: { state: "waiting", since: now(), reason: "Needs tool consent" },
        sessions: [{ id: "sess-a", provider: "cursor" }],
        kind: "other",
        task_subtask_count: 2,
        actions: [
          { id: "pause", label: "Pause", enabled: true, holdNext: false },
        ],
        updatedAt: now(),
      },
      {
        key: "card-proj-123-b",
        task: "PROJ-123",
        title: "Export history CSV",
        subtask: "docs",
        phase: "open",
        project: "proj-a",
        repository: "repo-a",
        jira_url: "https://example.test/browse/PROJ-123",
        pr: null,
        activity: { state: "idle", since: now() },
        sessions: [{ id: "sess-b", provider: "cursor" }],
        kind: "other",
        task_subtask_count: 2,
        actions: [],
        updatedAt: now(),
      },
      {
        key: "card-readonly",
        task: "PROJ-200",
        title: "Archived spike",
        subtask: "default",
        phase: "merged",
        project: "proj-a",
        repository: "repo-a",
        jira_url: null,
        pr: "https://example.test/repo-a/pull/3",
        activity: { state: "idle", since: now() },
        sessions: [{ id: "sess-ro", provider: "cursor", ended: true }],
        kind: "other",
        task_subtask_count: 1,
        actions: [],
        updatedAt: now(),
      },
    ],
    sessions: {
      "card-proj-123-a": {
        id: "sess-a",
        status: "waiting",
        readOnly: false,
        agentId: "sess-a",
        older,
        messages: recentA,
        decisions: [
          {
            requestId: "req-tool-1",
            sessionId: "sess-a",
            kind: "tool_consent",
            title: "Allow skill `pr`",
            body: "Agent wants to run skill **pr** on `repo-a`.",
          },
          {
            requestId: "req-q-1",
            sessionId: "sess-a",
            kind: "agent_question",
            title: "Which format?",
            body: "Pick an export format.",
            options: [
              { id: "csv", label: "CSV" },
              { id: "json", label: "JSON" },
            ],
            allowText: true,
          },
          {
            requestId: "req-form-1",
            sessionId: "sess-a",
            kind: "form",
            title: "Export options",
            body: "Fill the form for skill `brain`.",
            fields: [
              { id: "path", label: "Output path", value: "out/export.csv" },
              { id: "delimiter", label: "Delimiter", value: "," },
            ],
          },
          {
            requestId: "req-plan-1",
            sessionId: "sess-a",
            kind: "plan",
            title: "Proposed plan",
            body: "1. Wire export\n2. Add tests\n3. Open PR via skill `pr`",
          },
        ],
        capabilities: { createSession: false, resumeSession: true },
      },
      "card-proj-123-b": {
        id: "sess-b",
        status: "idle",
        readOnly: false,
        agentId: "sess-b",
        older: [],
        messages: recentB,
        decisions: [],
        capabilities: { createSession: true, resumeSession: true },
      },
      "card-readonly": {
        id: "sess-ro",
        status: "idle",
        readOnly: true,
        agentId: "sess-ro",
        older: [],
        messages: [
          {
            id: "ro-1",
            role: "system",
            text: "Session closed. Read only.",
            at: "2026-01-15T00:00:00.000Z",
          },
        ],
        decisions: [],
        capabilities: { createSession: false, resumeSession: false },
      },
    },
    sockets: new Map(),
  };
}

function send(res, status, body) {
  const json = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(json);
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
    if (key === cardKey) sock.send(event);
  }
}

function streamReply(state, cardKey, text) {
  const session = state.sessions[cardKey];
  if (!session || session.readOnly) return;
  const messageId = `stream-${Date.now()}`;
  const parts = text.match(/.{1,24}/gs) || [text];
  let i = 0;
  const tick = () => {
    if (i >= parts.length) {
      const full = parts.join("");
      const message = {
        id: messageId,
        role: "agent",
        text: full,
        at: now(),
      };
      session.messages.push(message);
      broadcast(state, cardKey, { type: "transcript.stream_end", messageId });
      broadcast(state, cardKey, { type: "transcript.append", message });
      return;
    }
    broadcast(state, cardKey, {
      type: "transcript.stream",
      messageId,
      text: parts[i],
    });
    i += 1;
    setTimeout(tick, 40);
  };
  setTimeout(tick, 80);
}

export function createFixtureServer(state = createState()) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);

      if (req.method === "GET" && url.pathname === "/api/pipeline") {
        send(res, 404, { error: { code: "not_found", message: "pipeline unavailable in fixture" } });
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
          if (!cardKey || key === cardKey) {
            sock.close();
            state.sockets.delete(key);
          }
        }
        send(res, 200, { ok: true });
        return;
      }

      const actionMatch = url.pathname.match(
        /^\/api\/board\/cards\/([^/]+)\/actions\/([^/]+)$/,
      );
      if (req.method === "POST" && actionMatch) {
        const cardKey = decodeURIComponent(actionMatch[1]);
        const actionId = decodeURIComponent(actionMatch[2]);
        const card = state.cards.find((c) => c.key === cardKey);
        const action = card?.actions?.find((a) => a.id === actionId);
        if (!action) {
          send(res, 400, {
            error: { code: "unsupported_action", message: `Action ${actionId} is not supported` },
          });
          return;
        }
        if (!action.enabled) {
          send(res, 400, {
            error: { code: "action_disabled", message: action.reason || "disabled" },
          });
          return;
        }
        if (actionId === "pause") {
          action.holdNext = !action.holdNext;
          action.label = action.holdNext ? "Resume" : "Pause";
          card.activity = {
            state: action.holdNext ? "hold" : "idle",
            since: now(),
          };
        }
        send(res, 200, { ok: true });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/chat/target") {
        const cardKey = url.searchParams.get("cardKey");
        const card = state.cards.find((c) => c.key === cardKey);
        const session = state.sessions[cardKey];
        if (!card) {
          send(res, 404, { error: { code: "unknown_card", message: "Unknown card" } });
          return;
        }
        send(res, 200, {
          target: {
            cardKey: card.key,
            task: card.task,
            title: card.title,
            phase: card.phase,
            project: card.project,
            repository: card.repository,
          },
          session: session
            ? {
                id: session.id,
                status: session.status,
                readOnly: session.readOnly,
                agentId: session.agentId,
              }
            : null,
          decisions: session?.decisions ?? [],
          capabilities: session?.capabilities ?? {
            createSession: true,
            resumeSession: false,
          },
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/chat/history") {
        const cardKey = url.searchParams.get("cardKey");
        const cursor = url.searchParams.get("cursor");
        const session = state.sessions[cardKey];
        if (!session) {
          send(res, 404, { error: { code: "no_session", message: "No session" } });
          return;
        }
        if (!cursor) {
          send(res, 200, {
            session: {
              id: session.id,
              status: session.status,
              readOnly: session.readOnly,
              agentId: session.agentId,
            },
            messages: session.messages,
            olderCursor: session.older?.length ? "older" : null,
            decisions: session.decisions,
          });
          return;
        }
        send(res, 200, {
          messages: session.older ?? [],
          olderCursor: null,
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/chat/message") {
        const body = await readBody(req);
        const cardKey = body.cardKey;
        const session = state.sessions[cardKey];
        if (!session || session.readOnly) {
          send(res, 400, { error: { code: "readonly", message: "Session not writable" } });
          return;
        }
        const message = {
          id: `u-${Date.now()}`,
          role: "user",
          text: String(body.text || ""),
          at: now(),
        };
        session.messages.push(message);
        broadcast(state, cardKey, { type: "transcript.append", message });
        send(res, 200, { ok: true, sessionId: session.id });
        streamReply(
          state,
          cardKey,
          "Ack. Continuing with skill `brain` on the open change.",
        );
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/chat/decide") {
        const body = await readBody(req);
        const session = state.sessions[body.cardKey];
        if (!session) {
          send(res, 404, { error: { code: "no_session", message: "No session" } });
          return;
        }
        if (body.fail) {
          send(res, 500, { error: { code: "decide_failed", message: "Decision rejected by fixture" } });
          return;
        }
        const before = session.decisions.length;
        session.decisions = session.decisions.filter((d) => d.requestId !== body.requestId);
        if (before === session.decisions.length) {
          send(res, 404, { error: { code: "unknown_request", message: "Unknown requestId" } });
          return;
        }
        broadcast(state, body.cardKey, {
          type: "decision.resolved",
          requestId: body.requestId,
        });
        const note = {
          id: `d-${Date.now()}`,
          role: "system",
          text: `Decision ${body.requestId}: ${body.accept === false ? "denied" : body.choice || body.text || "accepted"}`,
          at: now(),
        };
        session.messages.push(note);
        broadcast(state, body.cardKey, { type: "transcript.append", message: note });
        send(res, 200, { ok: true });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/chat/sessions") {
        const body = await readBody(req);
        const cardKey = body.cardKey;
        state.sessions[cardKey] = {
          id: `sess-new-${Date.now()}`,
          status: "idle",
          readOnly: false,
          agentId: `sess-new-${Date.now()}`,
          older: [],
          messages: [],
          decisions: [],
          capabilities: { createSession: false, resumeSession: true },
        };
        send(res, 200, { ok: true, session: state.sessions[cardKey] });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/chat/sessions/resume") {
        const body = await readBody(req);
        const session = state.sessions[body.cardKey];
        if (!session) {
          send(res, 404, { error: { code: "no_session", message: "No session" } });
          return;
        }
        session.status = "working";
        send(res, 200, { ok: true, session });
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
      send(res, 500, { error: { code: "server_error", message: String(err?.message ?? err) } });
    }
  });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
    if (url.pathname !== "/api/chat/ws") {
      socket.destroy();
      return;
    }
    const cardKey = url.searchParams.get("cardKey");
    const client = acceptWebSocket(req, socket, head);
    if (!client) return;
    state.sockets.set(cardKey, client);
    const session = state.sessions[cardKey];
    client.send({ type: "ready" });
    if (session) {
      client.send({
        type: "snapshot",
        payload: {
          session: {
            id: session.id,
            status: session.status,
            readOnly: session.readOnly,
            agentId: session.agentId,
          },
          messages: session.messages,
          decisions: session.decisions,
          capabilities: session.capabilities,
        },
      });
    }
    socket.on("close", () => {
      if (state.sockets.get(cardKey) === client) state.sockets.delete(cardKey);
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
    console.log(`Jarvis fixture UI listening on http://127.0.0.1:${PORT}`);
  });
}
