import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createDeps, refreshDeps } from "./deps.mjs";
import { PACKAGE_ROOT } from "./paths.mjs";
import { intakeEvent } from "./intake.mjs";
import { boardPayload, subtasksPayload } from "./board.mjs";
import { pipelinePayload } from "./pipeline.mjs";
import { listTasks, loadTask, saveTask, hasRunningRun } from "./ledger.mjs";
import {
  acceptApproval,
  rejectApproval,
  listPendingApprovals,
} from "./approvals.mjs";
import { stepTask, stepAll } from "./machine.mjs";
import { runTick } from "./tick.mjs";
import { postTaskMessage } from "./messages.mjs";
import { loadReposConfig } from "./git/branches.mjs";
import { usagePayload, usageSummary } from "./usage.mjs";
import {
  loadSettingsFile,
  saveSettingsFile,
  normalizeSettings,
} from "./settings.mjs";
import { rebuildOrbitMap } from "./orbit-build.mjs";

const PORT = Number(process.env.JARVIS_MANAGER_PORT ?? 5211);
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
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".map": "application/json",
};

function serveFile(res, root, rel) {
  const cleaned = String(rel || "index.html").replace(/^[/\\]+/, "");
  if (!cleaned || cleaned.split(/[/\\]/).includes("..")) {
    send(res, 404, { error: "not_found" });
    return;
  }
  const rootResolved = path.resolve(root);
  const file = path.resolve(rootResolved, cleaned);
  if (file !== rootResolved && !file.startsWith(rootResolved + path.sep)) {
    send(res, 404, { error: "not_found" });
    return;
  }
  let target = file;
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, "index.html");
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    send(res, 404, { error: "not_found" });
    return;
  }
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    "content-type": MIME[ext] ?? "application/octet-stream",
    "cache-control": "no-store",
  });
  fs.createReadStream(target).pipe(res);
}

function send(res, status, body) {
  const json = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
  });
  res.end(json);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return null;
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function createServer(deps = createDeps()) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);

      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET,POST,PUT,OPTIONS",
          "access-control-allow-headers": "content-type",
        });
        res.end();
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/settings") {
        send(res, 200, { settings: loadSettingsFile() });
        return;
      }

      if (req.method === "PUT" && url.pathname === "/api/settings") {
        const body = (await readBody(req)) ?? {};
        const incoming = body.settings ?? body;
        const settings = saveSettingsFile(normalizeSettings(incoming));
        refreshDeps(deps);
        let rebuilt = false;
        let rebuildError = null;
        try {
          await rebuildOrbitMap();
          rebuilt = true;
        } catch (err) {
          rebuildError = err?.message || String(err);
        }
        send(res, 200, {
          settings,
          rebuilt,
          ...(rebuildError ? { rebuildError } : {}),
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/board") {
        send(res, 200, boardPayload());
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/subtasks") {
        send(res, 200, subtasksPayload());
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/pipeline") {
        send(res, 200, pipelinePayload());
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/tasks") {
        send(res, 200, { tasks: listTasks() });
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/api/tasks/")) {
        const rest = decodeURIComponent(url.pathname.slice("/api/tasks/".length));
        if (rest.includes("/")) {
          send(res, 404, { error: "not_found" });
          return;
        }
        const task = loadTask(rest);
        if (!task) {
          send(res, 404, { error: "not_found" });
          return;
        }
        send(res, 200, task);
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/approvals") {
        send(res, 200, { approvals: listPendingApprovals(listTasks()) });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/usage") {
        const tasks = listTasks();
        send(res, 200, {
          tasks: tasks.map((task) => ({
            key: task.key,
            summary: usageSummary(task.key),
            ...usagePayload(task.key),
          })),
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      const usageMatch = url.pathname.match(/^\/api\/usage\/([^/]+)$/);
      if (req.method === "GET" && usageMatch) {
        const key = decodeURIComponent(usageMatch[1]);
        if (!loadTask(key)) {
          send(res, 404, { error: "not_found" });
          return;
        }
        send(res, 200, {
          summary: usageSummary(key),
          ...usagePayload(key),
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/intake") {
        const body = await readBody(req);
        const result = intakeEvent(body, {
          issueTracker: deps.issueTracker ?? deps.jira,
          reposConfig: deps.reposConfig,
        });
        if (body?.step) {
          const stepped = await stepTask(body.key, deps);
          send(res, 200, { ...result, stepped });
          return;
        }
        send(res, 200, result);
        return;
      }

      const holdMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/hold$/);
      if (req.method === "POST" && holdMatch) {
        const key = decodeURIComponent(holdMatch[1]);
        const task = loadTask(key);
        if (!task) {
          send(res, 404, { error: "not_found" });
          return;
        }
        const body = (await readBody(req)) ?? {};
        const holdNext = body.holdNext !== undefined ? Boolean(body.holdNext) : !task.holdNext;
        task.holdNext = holdNext;
        if (!holdNext && task.blocked === "held") task.blocked = null;
        if (holdNext && !hasRunningRun(task)) task.blocked = "held";
        saveTask(task);
        send(res, 200, { ok: true, task });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/tick") {
        send(res, 200, await runTick(deps));
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/step") {
        const body = (await readBody(req)) ?? {};
        if (body.key) {
          send(res, 200, await stepTask(body.key, deps));
          return;
        }
        send(res, 200, await stepAll(deps));
        return;
      }

      const messageMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/message$/);
      if (req.method === "POST" && messageMatch) {
        const key = decodeURIComponent(messageMatch[1]);
        const body = (await readBody(req)) ?? {};
        send(res, 200, await postTaskMessage(key, body.text ?? body.message, deps));
        return;
      }

      const acceptMatch = url.pathname.match(
        /^\/api\/approvals\/([^/]+)\/([^/]+)\/accept$/,
      );
      if (req.method === "POST" && acceptMatch) {
        const [, key, approvalId] = acceptMatch;
        send(
          res,
          200,
          await acceptApproval(decodeURIComponent(key), decodeURIComponent(approvalId), deps),
        );
        return;
      }

      const rejectMatch = url.pathname.match(
        /^\/api\/approvals\/([^/]+)\/([^/]+)\/reject$/,
      );
      if (req.method === "POST" && rejectMatch) {
        const [, key, approvalId] = rejectMatch;
        send(
          res,
          200,
          rejectApproval(decodeURIComponent(key), decodeURIComponent(approvalId)),
        );
        return;
      }

      // --- mock controls (fixture helpers; not a live code-host client) ---
      const codeHost = deps.codeHost ?? deps.bitbucket;
      const mockPrCi = url.pathname.match(/^\/api\/mock\/prs\/([^/]+)\/ci$/);
      if (req.method === "POST" && mockPrCi) {
        const body = (await readBody(req)) ?? {};
        const pr = codeHost.setCi(decodeURIComponent(mockPrCi[1]), body.ci);
        send(res, 200, { ok: true, pr });
        return;
      }

      const mockPrComment = url.pathname.match(/^\/api\/mock\/prs\/([^/]+)\/comment$/);
      if (req.method === "POST" && mockPrComment) {
        const body = (await readBody(req)) ?? {};
        const entry = codeHost.addComment(
          decodeURIComponent(mockPrComment[1]),
          body.body ?? body.text ?? "",
          { author: body.author ?? "reviewer" },
        );
        send(res, 200, { ok: true, comment: entry });
        return;
      }

      const mockPrBehind = url.pathname.match(/^\/api\/mock\/prs\/([^/]+)\/behind$/);
      if (req.method === "POST" && mockPrBehind) {
        const body = (await readBody(req)) ?? {};
        const pr = codeHost.setBehind(
          decodeURIComponent(mockPrBehind[1]),
          body.behind !== false,
        );
        send(res, 200, { ok: true, pr });
        return;
      }

      const mockPrApproved = url.pathname.match(/^\/api\/mock\/prs\/([^/]+)\/approved$/);
      if (req.method === "POST" && mockPrApproved) {
        const body = (await readBody(req)) ?? {};
        const pr = codeHost.setApproved(
          decodeURIComponent(mockPrApproved[1]),
          body.approved !== false,
        );
        send(res, 200, { ok: true, pr });
        return;
      }

      const mockIssueComment = url.pathname.match(/^\/api\/mock\/issues\/([^/]+)\/comment$/);
      if (req.method === "POST" && mockIssueComment) {
        const key = decodeURIComponent(mockIssueComment[1]);
        const body = (await readBody(req)) ?? {};
        const tracker = deps.issueTracker ?? deps.jira;
        const entry = tracker.addHumanComment(key, body.body ?? body.text ?? "");
        intakeEvent(
          {
            type: "comment",
            key,
            comment: { body: entry.body, author: entry.author },
          },
          { issueTracker: tracker },
        );
        send(res, 200, { ok: true, comment: entry });
        return;
      }

      if (
        req.method === "GET" &&
        (url.pathname === "/" ||
          url.pathname === "/app.css" ||
          url.pathname === "/app.js" ||
          url.pathname === "/shell.js" ||
          url.pathname === "/board.css" ||
          url.pathname === "/board.js" ||
          url.pathname === "/robot.js" ||
          url.pathname === "/sessions.css" ||
          url.pathname === "/sessions.js" ||
          url.pathname === "/run-settings.js")
      ) {
        const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
        serveFile(res, UI_ROOT, rel);
        return;
      }

      // Old /settings URL — gear lives in Orbit (projects) and Run (projects + scans).
      if (
        req.method === "GET" &&
        (url.pathname === "/settings" || url.pathname === "/settings.html")
      ) {
        res.writeHead(302, { location: "/orbit/?system=1" });
        res.end();
        return;
      }

      // Same shell document for Run deep-links; client reads the path.
      if (
        req.method === "GET" &&
        (url.pathname === "/sessions" ||
          url.pathname === "/sessions.html" ||
          url.pathname === "/board" ||
          url.pathname === "/board.html")
      ) {
        serveFile(res, UI_ROOT, "index.html");
        return;
      }

      if (req.method === "GET" && (url.pathname === "/prototype/sessions.html" || url.pathname === "/prototype/sessions")) {
        res.writeHead(302, { location: "/sessions" });
        res.end();
        return;
      }

      if (req.method === "GET" && (url.pathname === "/orbit" || url.pathname.startsWith("/orbit/"))) {
        if (url.pathname === "/orbit") {
          res.writeHead(302, { location: "/orbit/" });
          res.end();
          return;
        }
        const embed = url.searchParams.get("embed") === "1";
        // Shell owns /orbit/ in the manager; the map itself is only embedded (?embed=1) or standalone.
        if (url.pathname === "/orbit/" && !embed) {
          serveFile(res, UI_ROOT, "index.html");
          return;
        }
        const rel = decodeURIComponent(url.pathname.slice("/orbit/".length)) || "index.html";
        serveFile(res, ORBIT_ROOT, rel);
        return;
      }

      send(res, 404, { error: "not_found" });
    } catch (err) {
      send(res, 500, { error: String(err?.message ?? err) });
    }
  });
}

/**
 * Start periodic tick. Only call from the main serve process — tests use createServer alone.
 */
export function startTickLoop(deps = createDeps(), { minutes } = {}) {
  const reposConfig = deps.reposConfig ?? loadReposConfig();
  const mins = minutes ?? reposConfig.defaults?.tickMinutes ?? 5;
  const ms = Math.max(1, mins) * 60 * 1000;
  const handle = setInterval(() => {
    runTick(deps).catch((err) => {
      console.error("tick failed", err);
    });
  }, ms);
  handle.unref?.();
  return handle;
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("server.mjs") || process.argv[1].endsWith("server.js"));

if (isMain) {
  const deps = createDeps();
  const server = createServer(deps);
  startTickLoop(deps);
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Jarvis manager listening on http://127.0.0.1:${PORT}`);
  });
}
