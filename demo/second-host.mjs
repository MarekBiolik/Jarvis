/**
 * Minimal second local host for the PR1 gate: same shell/dist, different board fixture.
 * Listens on 127.0.0.1 only. No credentials, no outbound network.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "shell", "dist");
const PORT = Number(process.env.JARVIS_SECOND_HOST_PORT ?? 5213);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function send(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body, null, 2));
}

function serveDist(res, rel) {
  const cleaned = String(rel || "index.html").replace(/^[/\\]+/, "");
  if (!cleaned || cleaned.split(/[/\\]/).includes("..")) {
    send(res, 404, { error: { code: "not_found", message: "not_found" } });
    return;
  }
  const file = path.resolve(DIST, cleaned);
  if (!file.startsWith(DIST + path.sep) && file !== DIST) {
    send(res, 404, { error: { code: "not_found", message: "not_found" } });
    return;
  }
  let target = file;
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, "index.html");
  }
  if (!fs.existsSync(target)) {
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

const board = {
  columns: [
    { id: "implement", label: "IMPLEMENT" },
    { id: "verification", label: "VERIFY" },
  ],
  cards: [
    {
      key: "board/PROJ-123/api",
      task: "PROJ-123",
      title: "Second-host export card",
      subtask: "api",
      phase: "implement",
      project: "proj-a",
      repository: "repo-a",
      assigned: null,
      retained: false,
      actions: [],
      activity: { state: "idle", since: "2026-01-01T00:00:00Z" },
    },
  ],
  generatedAt: "2026-01-01T12:00:00Z",
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  if (req.method === "GET" && url.pathname === "/shell-config.json") {
    send(res, 200, {
      contractVersion: 1,
      readOnly: true,
      writeIntent: { name: "X-Board-Intent", value: "1" },
      features: { board: true, chat: true, sessions: false, settings: false, orbit: false },
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/board") {
    send(res, 200, board);
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/chat/target") {
    const key = url.searchParams.get("key");
    const card = board.cards.find((c) => c.key === key);
    if (!card) {
      send(res, 404, { error: { code: "unknown_card", message: "Unknown card" } });
      return;
    }
    send(res, 200, {
      card,
      session: {
        id: "session-second",
        state: "idle",
        readOnly: true,
        chat_available: true,
        generation: 1,
        backend: "sdk",
      },
      session_host: { sessions: [{ id: "session-second" }] },
      workflow: { create: false, resume: false },
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/chat/history") {
    send(res, 200, {
      events: [
        {
          id: "second-1",
          type: "assistant.message",
          data: { content: "Archive from the second local host." },
        },
      ],
      cursor: null,
      hasMore: false,
    });
    return;
  }
  if (
    req.method === "GET" &&
    (url.pathname === "/" ||
      url.pathname === "/board" ||
      url.pathname === "/sessions" ||
      url.pathname === "/workbench")
  ) {
    serveDist(res, "index.html");
    return;
  }
  if (req.method === "GET") {
    serveDist(res, url.pathname.slice(1));
    return;
  }
  send(res, 404, { error: { code: "not_found", message: "not_found" } });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Second host on http://127.0.0.1:${PORT}`);
});
