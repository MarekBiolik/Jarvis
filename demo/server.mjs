import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { acceptWebSocket } from "./ws-lite.mjs";
import { buildOrbitPayload } from "../tools/orbit/orbit-scan.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "shell", "dist");
const ORBIT_DIST = path.join(DIST, "orbit");
const TMP = path.join(ROOT, "demo", "tmp");
const INTENT_HEADER = "x-board-intent";
const INTENT_VALUE = "1";
const DEFAULT_PORT = Number(process.env.JARVIS_DEMO_PORT ?? 5212);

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

function parseArgs(argv) {
  const out = { port: DEFAULT_PORT, liveChat: false, workdir: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--port") out.port = Number(argv[++i]);
    else if (a.startsWith("--port=")) out.port = Number(a.slice(7));
    else if (a === "--live-chat") out.liveChat = true;
    else if (a === "--workdir") out.workdir = argv[++i];
  }
  return out;
}

function now() {
  return new Date().toISOString();
}

function sdkEvent(id, type, data, agentId) {
  const ev = { id, type, data };
  if (agentId) ev.agentId = agentId;
  return ev;
}

function createState() {
  const older = Array.from({ length: 8 }, (_, i) =>
    sdkEvent(
      `old-${i + 1}`,
      i % 2 === 0 ? "user.message" : "assistant.message",
      {
        content:
          i % 2 === 0 ? `Older note ${i + 1}` : `Earlier agent reply ${i + 1}`,
      },
    ),
  );
  const recentA = [
    sdkEvent("a-1", "user.message", {
      content: "Please implement the export path.",
    }),
    sdkEvent("a-2", "assistant.message", {
      content:
        "Working on `repo-a` with skill **brain**.\n\n```diff\n@@\n-export function legacy() {}\n+export function exportCsv() {}\n```",
    }),
    sdkEvent("a-tool-start", "tool.execution_start", {
      toolCallId: "a-tool",
      toolName: "session-status",
    }),
    sdkEvent("a-tool-done", "tool.execution_complete", {
      toolCallId: "a-tool",
      result: "Listed files in repo-a",
    }),
  ];
  return {
    dropBoard: false,
    failDecide: false,
    shellConfig: {
      contractVersion: 1,
      readOnly: true,
      allowSettingsWrite: true,
      writeIntent: { name: "X-Board-Intent", value: "1" },
      features: {
        board: true,
        chat: true,
        sessions: true,
        settings: true,
        orbit: true,
      },
    },
    settings: {
      skills: [
        {
          id: "brain",
          label: "brain",
          path: path.join(TMP, "skills", "brain"),
          color: "#59CEF8",
        },
      ],
      projects: [
        {
          id: "proj-a",
          label: "Project A",
          path: path.join(TMP, "projects", "proj-a"),
          color: "#34d048",
        },
      ],
      projectsReadOnly: false,
    },
    orbit: {
      generatedAt: now(),
      nodes: [
        { id: "core", label: "Jarvis", type: "core" },
        { id: "skill-brain", label: "brain", type: "skill" },
        { id: "proj-a", label: "Project A", type: "project" },
      ],
      edges: [
        { from: "core", to: "skill-brain" },
        { from: "core", to: "proj-a" },
      ],
    },
    sessionsLedger: {
      generatedAt: now(),
      warnings: ["Ledger fixture-x skipped: unreadable"],
      sessions: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          title: "PROJ-123 implement",
          status: "idle",
          startedAt: "2026-01-01T10:00:00Z",
          lastRecordedAt: "2026-01-01T11:00:00Z",
          project: { id: "proj-a", label: "Project A" },
          associations: [
            { card: "board/PROJ-123/api", task: "PROJ-123", phase: "implement" },
          ],
          sources: ["tracker", "code-host"],
          models: [
            { model: "model-a", calls: 12, credits: 0.84, creditsPartial: false },
          ],
          credits: { value: 0.84, partial: false },
          tokens: { input: 120000, output: 9000 },
        },
        {
          id: "00000000-0000-4000-8000-000000000002",
          title: "Orphan session",
          status: "idle",
          startedAt: "2026-01-01T09:00:00Z",
          lastRecordedAt: "2026-01-01T09:30:00Z",
          project: null,
          associations: [],
          sources: ["brain"],
          models: [
            { model: "model-a", calls: 1, credits: 0.0004, creditsPartial: true },
          ],
          credits: { value: 0.0004, partial: true },
          tokens: { input: 100, output: 20 },
        },
        {
          id: "00000000-0000-4000-8000-000000000003",
          title: "Zero credits",
          status: "idle",
          startedAt: "2026-01-01T08:00:00Z",
          lastRecordedAt: "2026-01-01T08:05:00Z",
          project: { id: "proj-a", label: "Project A" },
          associations: [
            { card: "board/PROJ-123/docs", task: "PROJ-123", phase: "verification" },
            { card: "board/PROJ-200/retained", task: "PROJ-200", phase: "pr-maintain" },
          ],
          sources: ["pr"],
          models: [{ model: "model-b", calls: 2, credits: 0, creditsPartial: false }],
          credits: { value: 0, partial: false },
          tokens: null,
        },
        {
          id: "00000000-0000-4000-8000-000000000004",
          title: "Missing credits",
          status: "idle",
          startedAt: "2026-01-01T07:00:00Z",
          lastRecordedAt: "2026-01-01T07:10:00Z",
          project: { id: "proj-a", label: "Project A" },
          associations: [
            { card: "board/PROJ-123/api", task: "PROJ-123", phase: "implement" },
          ],
          sources: ["tracker"],
          models: [],
          credits: { value: null, partial: false },
          tokens: { input: 10, output: 2 },
        },
      ],
    },
    cards: [
      {
        key: "board/PROJ-123/api",
        task: "PROJ-123",
        title: "Export history CSV",
        subtask: "api",
        phase: "implement",
        project: "proj-a",
        repository: "repo-a",
        jira_url: "https://example.test/browse/PROJ-123",
        pr: null,
        activity: { state: "waiting", since: now(), reason: "Needs input" },
        sessions: [{ id: "session-a", provider: "sdk" }],
        kind: "other",
        assigned: null,
        retained: false,
        task_subtask_count: 2,
        actions: [],
        updatedAt: now(),
      },
      {
        key: "board/PROJ-123/docs",
        task: "PROJ-123",
        title: "Export history CSV",
        subtask: "docs",
        phase: "verification",
        project: "proj-a",
        repository: "repo-a",
        jira_url: "https://example.test/browse/PROJ-123",
        pr: null,
        activity: { state: "idle", since: now() },
        sessions: [{ id: "session-b", provider: "sdk" }],
        kind: "other",
        assigned: null,
        retained: false,
        task_subtask_count: 2,
        actions: [],
        updatedAt: now(),
      },
      {
        key: "board/PROJ-200/retained",
        task: "PROJ-200",
        title: "Kept without current assignment",
        subtask: "default",
        phase: "pr-maintain",
        project: "proj-a",
        repository: "repo-a",
        jira_url: null,
        pr: "https://example.test/repo-a/pull/3",
        activity: { state: "idle", since: now() },
        sessions: [{ id: "session-retained", provider: "sdk", ended: true }],
        kind: "other",
        assigned: false,
        retained: true,
        task_subtask_count: 1,
        actions: [],
        updatedAt: now(),
      },
    ],
    sessions: {
      "board/PROJ-123/api": {
        id: "session-a",
        state: "waiting",
        readOnly: false,
        backend: "sdk",
        chat_available: true,
        generation: 3,
        hostSessions: [
          { id: "session-a" },
          { id: "session-a-archive" },
        ],
        older,
        events: recentA,
        snapshot: {
          busy: false,
          permissions: [
            {
              requestId: "req-tool-1",
              request: {
                kind: "shell",
                intention: "Agent wants to run skill **pr** on `repo-a`.",
                fullCommandText: "skill pr --repo repo-a",
              },
            },
          ],
          userInput: [
            {
              requestId: "req-q-1",
              request: {
                question: "Pick an export format.",
                choices: ["csv", "json"],
                allowFreeform: true,
              },
            },
          ],
          elicitation: [
            {
              requestId: "req-form-1",
              request: {
                message: "Fill the form for skill `brain`.",
                requestedSchema: {
                  required: ["path"],
                  properties: {
                    path: {
                      type: "string",
                      title: "Output path",
                      default: "out/export.csv",
                    },
                    rows: {
                      type: "number",
                      title: "Row limit",
                      default: 100,
                    },
                    gzip: {
                      type: "boolean",
                      title: "Compress",
                      default: false,
                    },
                    format: {
                      type: "string",
                      title: "Format",
                      enum: ["csv", "json"],
                      default: "csv",
                    },
                    cols: {
                      type: "array",
                      title: "Columns",
                      items: { enum: ["date", "user"] },
                      default: ["date"],
                    },
                  },
                },
              },
            },
          ],
          plans: [
            {
              requestId: "req-plan-1",
              request: {
                summary: "Proposed plan",
                planContent: "1. Wire export\n2. Add tests\n3. Open PR via skill `pr`",
                actions: [
                  { id: "ship", label: "Ship as proposed" },
                  { id: "revise", label: "Revise scope" },
                ],
                recommendedAction: "ship",
              },
            },
          ],
          plan: "1. Wire export\n2. Add tests\n3. Open PR via skill `pr`",
        },
        // Preview cards: create/resume stay off even if a source later sends flags.
        create: false,
        resume: false,
      },
      "board/PROJ-123/docs": {
        id: "session-b",
        state: "idle",
        readOnly: false,
        backend: "sdk",
        chat_available: true,
        generation: 1,
        hostSessions: [{ id: "session-b" }],
        older: [],
        events: [
          sdkEvent("b-1", "assistant.message", {
            content: "Second subtask session for the same ticket.",
          }),
        ],
        snapshot: {
          busy: false,
          permissions: [],
          userInput: [],
          elicitation: [],
          plans: [],
          plan: null,
        },
        create: false,
        resume: false,
      },
      "board/PROJ-200/retained": {
        id: "session-retained",
        state: "idle",
        readOnly: true,
        backend: "sdk",
        chat_available: false,
        generation: 1,
        hostSessions: [{ id: "session-retained" }],
        older: [],
        events: [
          sdkEvent("ro-1", "session.error", {
            message: "Session closed. Read only.",
          }),
        ],
        snapshot: { busy: false, permissions: [], userInput: [], elicitation: [], plans: [], plan: null },
        create: false,
        resume: false,
      },
    },
    archives: {
      "session-a-archive": {
        id: "session-a-archive",
        older: Array.from({ length: 4 }, (_, i) =>
          sdkEvent(`arch-old-${i + 1}`, "assistant.message", {
            content: `Older archived note ${i + 1}.`,
          }),
        ),
        events: [
          sdkEvent("arch-1", "assistant.message", {
            content: "Archived turn from a prior generation.",
          }),
          sdkEvent("arch-2", "user.message", {
            content: "Continue from the archive page.",
          }),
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
  if (active && (!sessionId || sessionId === active.id)) {
    return { kind: "active", session: active, cardKey };
  }
  if (sessionId && state.archives[sessionId]) {
    return { kind: "archive", session: state.archives[sessionId], cardKey };
  }
  return null;
}

function requestExists(session, requestId) {
  const snap = session.snapshot ?? {};
  for (const p of snap.permissions ?? []) {
    if (p.requestId === requestId) return true;
  }
  for (const q of snap.userInput ?? []) {
    if (q.requestId === requestId) return true;
  }
  for (const e of snap.elicitation ?? []) {
    if (e.requestId === requestId) return true;
  }
  for (const p of snap.plans ?? []) {
    if (p.requestId === requestId) return true;
  }
  return false;
}

function streamReply(state, cardKey, text) {
  const session = state.sessions[cardKey];
  if (!session || session.readOnly) return;
  const stamp = Date.now();
  const parts = text.match(/.{1,18}/gs) || [text];
  session.snapshot.busy = true;
  broadcast(state, cardKey, { type: "snapshot", ...session.snapshot });
  let i = 0;
  const tick = () => {
    if (i >= parts.length) {
      const full = parts.join("");
      // Final message gets its own event.id — distinct from every delta.
      const event = sdkEvent(`evt-${stamp}-final`, "assistant.message", {
        content: full,
      });
      session.events.push(event);
      session.snapshot.busy = false;
      broadcast(state, cardKey, { type: "event", event });
      broadcast(state, cardKey, { type: "snapshot", ...session.snapshot });
      return;
    }
    broadcast(state, cardKey, {
      type: "event",
      event: sdkEvent(`evt-${stamp}-d${i}`, "assistant.message_delta", {
        deltaContent: parts[i],
      }),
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
  if (Array.isArray(snap.userInput)) {
    snap.userInput = snap.userInput.filter((q) => q.requestId !== requestId);
  }
  if (Array.isArray(snap.elicitation)) {
    snap.elicitation = snap.elicitation.filter((e) => e.requestId !== requestId);
  }
  if (Array.isArray(snap.plans)) {
    snap.plans = snap.plans.filter((p) => p.requestId !== requestId);
  }
}

function targetPayload(card, session) {
  return {
    card,
    session: session
      ? {
          id: session.id,
          state: session.state,
          readOnly: session.readOnly,
          chat_available: session.chat_available,
          generation: session.generation,
          backend: session.backend,
        }
      : null,
    // session_host has no backend — transport comes from session.backend.
    session_host: {
      sessions: session?.hostSessions ?? [],
    },
    workflow: {
      create: Boolean(session?.create),
      resume: Boolean(session?.resume),
    },
  };
}

export function createDemoServer(state = createState(), { port = DEFAULT_PORT } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);

      if (req.method === "GET" && url.pathname === "/shell-config.json") {
        send(res, 200, state.shellConfig);
        return;
      }

      if (req.method === "GET" && (url.pathname === "/api/pipeline" || url.pathname === "/api/subtasks")) {
        send(res, 404, {
          error: { code: "not_found", message: "legacy route removed; use /api/board" },
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/board") {
        if (state.dropBoard || url.searchParams.get("fail") === "1") {
          send(res, 503, {
            error: { code: "board_unavailable", message: "Board source failed." },
          });
          return;
        }
        send(res, 200, boardPayload(state));
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/sessions") {
        send(res, 200, state.sessionsLedger);
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/settings") {
        send(res, 200, state.settings);
        return;
      }

      if (req.method === "PUT" && url.pathname === "/api/settings") {
        if (state.shellConfig.readOnly && !state.shellConfig.allowSettingsWrite) {
          send(res, 403, {
            error: { code: "read_only", message: "Settings write disabled" },
          });
          return;
        }
        if (!requireIntent(req, res)) return;
        const body = await readBody(req);
        const fields = {};
        for (const [i, p] of (body.projects ?? []).entries()) {
          if (p?.path && !path.isAbsolute(String(p.path))) {
            fields[`projects[${i}].path`] = "Path must be absolute";
          }
        }
        if (Object.keys(fields).length) {
          send(res, 422, {
            error: { code: "validation_failed", message: "Invalid settings", fields },
          });
          return;
        }
        state.settings = {
          skills: body.skills ?? state.settings.skills,
          projects: state.settings.projectsReadOnly
            ? state.settings.projects
            : body.projects ?? state.settings.projects,
          projectsReadOnly: state.settings.projectsReadOnly,
        };
        // Rescan only after Settings write — never at demo boot.
        try {
          const scanned = buildOrbitPayload({
            skills: state.settings.skills,
            projects: state.settings.projects,
          });
          state.orbit = scanned;
          fs.mkdirSync(path.join(TMP, "orbit"), { recursive: true });
          fs.writeFileSync(
            path.join(TMP, "orbit", "orbit.json"),
            JSON.stringify(scanned, null, 2) + "\n",
          );
        } catch {
          /* keep previous orbit map; do not swap to a silent fixture */
        }
        send(res, 200, state.settings);
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/orbit") {
        send(res, 200, state.orbit);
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
      if (req.method === "POST" && url.pathname === "/api/fixture/rotate-session") {
        const body = await readBody(req);
        const key = String(body.key || "board/PROJ-123/api");
        const session = state.sessions[key];
        if (!session) {
          send(res, 404, { error: { code: "no_session", message: "No session" } });
          return;
        }
        const previousId = session.id;
        state.archives[previousId] = {
          id: previousId,
          events: [...session.events],
        };
        session.id = `session-a-rot-${Date.now()}`;
        session.generation = Number(session.generation || 1) + 1;
        session.hostSessions = [
          { id: session.id },
          { id: previousId },
          ...(session.hostSessions ?? []).filter(
            (s) => s.id !== previousId && s.id !== session.id,
          ),
        ];
        session.events = [
          sdkEvent(`rot-${Date.now()}`, "assistant.message", {
            content: `Rotated session from ${previousId}.`,
          }),
        ];
        const card = state.cards.find((c) => c.key === key);
        if (card) {
          card.sessions = [{ id: session.id, provider: "sdk" }];
          card.updatedAt = now();
        }
        send(res, 200, {
          ok: true,
          session: {
            id: session.id,
            generation: session.generation,
            previousId,
          },
        });
        return;
      }

      const actionMatch = url.pathname.match(
        /^\/api\/board\/cards\/(.+)\/actions\/([^/]+)$/,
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

      // Card keys may contain slashes (board/PROJ-123/api) — match via query only.
      if (req.method === "GET" && url.pathname === "/api/chat/target") {
        const key = url.searchParams.get("key");
        const card = state.cards.find((c) => c.key === key);
        const session = state.sessions[key];
        if (!card) {
          send(res, 404, { error: { code: "unknown_card", message: "Unknown card" } });
          return;
        }
        send(res, 200, targetPayload(card, session));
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

      if (req.method === "POST" && url.pathname === "/api/agent/resume") {
        send(res, 404, {
          error: { code: "not_found", message: "Use /api/chat/session/resume" },
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/chat/session/create") {
        if (state.shellConfig.readOnly) {
          send(res, 403, { error: { code: "read_only", message: "Writes disabled" } });
          return;
        }
        if (!requireIntent(req, res)) return;
        const body = await readBody(req);
        const key = body.key;
        const tier = body.tier;
        if (tier !== "standard" && tier !== "high") {
          send(res, 400, {
            error: { code: "invalid_tier", message: "tier must be standard or high" },
          });
          return;
        }
        const existing = state.sessions[key];
        if (existing && existing.create !== true) {
          send(res, 403, {
            error: { code: "create_disabled", message: "Create is not enabled" },
          });
          return;
        }
        state.sessions[key] = {
          id: `session-new-${Date.now()}`,
          state: "idle",
          readOnly: false,
          backend: "sdk",
          chat_available: true,
          generation: 1,
          hostSessions: [],
          older: [],
          events: [],
          snapshot: {
            busy: false,
            permissions: [],
            userInput: [],
            elicitation: [],
            plans: [],
            plan: null,
          },
          create: false,
          resume: true,
        };
        state.sessions[key].hostSessions = [{ id: state.sessions[key].id }];
        const card = state.cards.find((c) => c.key === key);
        if (card) {
          card.sessions = [{ id: state.sessions[key].id, provider: "sdk" }];
        }
        send(res, 200, {
          ok: true,
          session: {
            id: state.sessions[key].id,
            state: "idle",
            generation: 1,
            chat_available: true,
            backend: "sdk",
          },
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/chat/session/resume") {
        if (state.shellConfig.readOnly) {
          send(res, 403, { error: { code: "read_only", message: "Writes disabled" } });
          return;
        }
        if (!requireIntent(req, res)) return;
        const body = await readBody(req);
        const session = state.sessions[body.key];
        if (!session) {
          send(res, 404, { error: { code: "no_session", message: "No session" } });
          return;
        }
        if (session.resume !== true) {
          send(res, 403, {
            error: { code: "resume_disabled", message: "Resume is not enabled" },
          });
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
            backend: "sdk",
          },
        });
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
        serveFile(res, DIST, "index.html");
        return;
      }

      if (req.method === "GET" && (url.pathname === "/orbit" || url.pathname.startsWith("/orbit/"))) {
        if (url.pathname === "/orbit") {
          res.writeHead(302, { location: "/orbit/" });
          res.end();
          return;
        }
        const rel = decodeURIComponent(url.pathname.slice("/orbit/".length)) || "index.html";
        serveFile(res, ORBIT_DIST, rel);
        return;
      }

      if (req.method === "GET") {
        const rel = url.pathname.slice(1);
        if (rel) {
          serveFile(res, DIST, rel);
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
    if (state.shellConfig.readOnly) {
      socket.destroy();
      return;
    }
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    if (url.pathname !== "/api/chat/session-ws") {
      socket.destroy();
      return;
    }
    const cardKey = url.searchParams.get("key");
    const sessionId = url.searchParams.get("session");
    const generation = url.searchParams.get("generation");
    const client = acceptWebSocket(req, socket, head);
    if (!client) return;
    const sockKey = `${cardKey}:${sessionId}:${generation ?? ""}`;
    state.sockets.set(sockKey, client);
    const session = state.sessions[cardKey];

    if (!session || session.id !== sessionId) {
      client.send({
        type: "error",
        code: "session_mismatch",
        message: "Session not active on this card",
      });
      return;
    }
    if (session.chat_available === false) {
      client.send({
        type: "error",
        code: "chat_unavailable",
        message: "Chat is not available",
      });
      return;
    }
    // Archive ids never open a socket — history-only path.
    if (state.archives[sessionId] && session.id !== sessionId) {
      client.send({
        type: "error",
        code: "archive_readonly",
        message: "Archive sessions have no live socket",
      });
      return;
    }

    client.send({
      type: "ready",
      sessionId: session.id,
      historyTruncated: Boolean(session.older?.length),
      historyCursor: session.older?.length ? "older" : null,
    });
    // Replay events already served over HTTP so the client can dedupe by event.id.
    for (const event of session.events ?? []) {
      client.send({ type: "event", event });
    }
    client.send({ type: "snapshot", ...session.snapshot });

    client.onMessage((raw) => {
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        return;
      }
      const sess = state.sessions[cardKey];
      if (!sess || sess.readOnly || sess.id !== sessionId) {
        client.send({ type: "error", code: "readonly", message: "Session not writable" });
        return;
      }
      if (
        generation != null &&
        String(sess.generation) !== String(generation)
      ) {
        client.send({
          type: "error",
          code: "stale_generation",
          message: "Generation changed",
        });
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
        const event = sdkEvent(`u-${Date.now()}`, "user.message", {
          content: String(data.text || ""),
        });
        sess.events.push(event);
        broadcast(state, cardKey, { type: "event", event });
        streamReply(
          state,
          cardKey,
          "Ack. Continuing with skill `brain` on the open change.",
        );
        return;
      }
      if (data.type === "permission") {
        const requestId = String(data.requestId || "");
        if (!requestExists(sess, requestId)) {
          client.send({
            type: "error",
            code: "unknown_request",
            message: "Unknown requestId",
          });
          return;
        }
        if (data.decision !== "allow" && data.decision !== "deny") {
          client.send({
            type: "error",
            code: "invalid_decision",
            message: "decision must be allow or deny",
          });
          return;
        }
        clearRequest(sess, requestId);
        // Card stays until next snapshot omits it — do not fake a resolve event.
        broadcast(state, cardKey, { type: "snapshot", ...sess.snapshot });
        return;
      }
      if (data.type === "userInput") {
        const requestId = String(data.requestId || "");
        if (!requestExists(sess, requestId)) {
          client.send({
            type: "error",
            code: "unknown_request",
            message: "Unknown requestId",
          });
          return;
        }
        clearRequest(sess, requestId);
        broadcast(state, cardKey, { type: "snapshot", ...sess.snapshot });
        return;
      }
      if (data.type === "elicitation") {
        const requestId = String(data.requestId || "");
        if (!requestExists(sess, requestId)) {
          client.send({
            type: "error",
            code: "unknown_request",
            message: "Unknown requestId",
          });
          return;
        }
        if (
          data.action !== "accept" &&
          data.action !== "decline" &&
          data.action !== "cancel"
        ) {
          client.send({
            type: "error",
            code: "invalid_action",
            message: "elicitation.action must be accept, decline, or cancel",
          });
          return;
        }
        clearRequest(sess, requestId);
        broadcast(state, cardKey, { type: "snapshot", ...sess.snapshot });
        return;
      }
      if (data.type === "plan") {
        const requestId = String(data.requestId || "");
        if (!requestExists(sess, requestId)) {
          client.send({
            type: "error",
            code: "unknown_request",
            message: "Unknown requestId",
          });
          return;
        }
        clearRequest(sess, requestId);
        broadcast(state, cardKey, { type: "snapshot", ...sess.snapshot });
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
  (process.argv[1].endsWith("server.mjs") || process.argv[1].endsWith("server.js"));

function seedDemoFixtureTree() {
  const skillDir = path.join(TMP, "skills", "brain", ".github", "skills", "brain");
  const projectDir = path.join(TMP, "projects", "proj-a");
  fs.mkdirSync(skillDir, { recursive: true });
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(
    path.join(skillDir, "SKILL.md"),
    "# brain\n\nFictional demo skill for Orbit scans.\n",
  );
  fs.writeFileSync(
    path.join(projectDir, "README.md"),
    "# Project A\n\nFictional demo project.\n",
  );
}

if (isMain) {
  fs.mkdirSync(TMP, { recursive: true });
  seedDemoFixtureTree();
  const args = parseArgs(process.argv.slice(2));
  if (args.liveChat) {
    console.error(
      "Live chat requires an isolating sandbox; refuse to start without explicit host isolation beyond --workdir.",
    );
    process.exit(2);
  }
  const { server } = createDemoServer(undefined, { port: args.port });
  server.listen(args.port, "127.0.0.1", () => {
    console.log(`Jarvis demo listening on http://127.0.0.1:${args.port}`);
  });
}

export function createFixtureServer(state, opts) {
  return createDemoServer(state, opts);
}
