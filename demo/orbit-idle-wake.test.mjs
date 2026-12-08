/**
 * Browser-level idle/wake regressions for Orbit canvas.
 * Launches system Chrome/Edge headless (no new npm dependency).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createDemoServer, createState } from "./server.mjs";

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.EDGE_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

function findChrome() {
  for (const p of CHROME_CANDIDATES) {
    try {
      if (p && fs.existsSync(p)) return p;
    } catch {
      /* continue */
    }
  }
  return null;
}

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          try {
            resolve(JSON.parse(raw));
          } catch (err) {
            reject(err);
          }
        });
      })
      .on("error", reject);
  });
}

async function waitFor(fn, { timeoutMs = 15000, intervalMs = 100 } = {}) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`waitFor timed out: ${JSON.stringify(last)}`);
}

class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    if (typeof globalThis.WebSocket !== "function") {
      throw new Error("No WebSocket implementation available for CDP (need Node 22+)");
    }
    this.ws = new globalThis.WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve);
      this.ws.addEventListener("error", reject);
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  evaluate(expression) {
    return this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }).then((r) => {
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.text || "evaluate failed");
      }
      return r.result?.value;
    });
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
  }
}

const FICTIONAL = {
  generatedAt: "2025-04-21T12:00:00Z",
  nodes: [
    { id: "core", label: "Jarvis", type: "core" },
    { id: "project-alpha", label: "Alpha repository", type: "project", color: "#34D048" },
    { id: "project-beta", label: "Beta repository", type: "project", color: "#59CEF8" },
    {
      id: "skill:alpha/github/build",
      label: "build",
      type: "skill",
      project: "Alpha repository",
      mtime: 1745236800000,
    },
    {
      id: "skill:global/direct/notes",
      label: "notes",
      type: "skill",
      mtime: 1745150400000,
      color: "#C0A060",
    },
  ],
  edges: [
    { from: "core", to: "project-alpha" },
    { from: "core", to: "project-beta" },
    { from: "project-alpha", to: "skill:alpha/github/build" },
    { from: "core", to: "skill:global/direct/notes" },
  ],
};

test("Orbit idle canvas wakes on zoom and search, then settles; pause stops draws", async (t) => {
  const chromePath = findChrome();
  if (!chromePath) {
    t.skip("Chrome/Edge not found for headless CDP idle-wake test");
    return;
  }

  const state = createState();
  state.orbit = FICTIONAL;
  const { server } = createDemoServer(state, { port: 0 });
  const port = await listen(server);
  const debugPort = await freePort();
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-idle-"));
  // Standalone (non-embed) so the loop is not shell-paused at boot.
  const url = `http://127.0.0.1:${port}/orbit/`;

  const chrome = spawn(
    chromePath,
    [
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userData}`,
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1280,800",
      url,
    ],
    { stdio: "ignore" },
  );

  let cdp;
  try {
    const targets = await waitFor(async () => {
      try {
        const list = await httpGetJson(`http://127.0.0.1:${debugPort}/json/list`);
        return list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) || null;
      } catch {
        return null;
      }
    });

    cdp = new CdpSession(targets.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");

    await waitFor(async () => {
      const ready = await cdp.evaluate(
        `!!(window.__brain && window.__brain.getDrawCount && document.body.classList.contains('online'))`,
      );
      return ready;
    });

    // Prefer Timeline (flat structured) for idle settle; Motion off for static path.
    await cdp.evaluate(`(() => {
      document.getElementById('boot')?.click();
      const orbit = document.getElementById('orbit');
      if (orbit?.getAttribute('aria-pressed') === 'true') orbit.click();
      document.querySelector('[data-view=timeline]')?.click();
    })()`);
    // Dust morph (~1.4s) + fit window (~2.5s); then snap any residual easing and wake once.
    await new Promise((r) => setTimeout(r, 4200));
    await cdp.evaluate(`(() => {
      const b = window.__brain;
      for (const n of b.state.nodes) { n.x = n.tx; n.y = n.ty; n.z = n.tz; }
      const g = b.cam.goal;
      Object.assign(b.cam, { yaw: g.yaw, pitch: g.pitch, dist: g.dist, tx: g.tx, ty: g.ty, tz: g.tz, cx: g.cx, cy: g.cy });
      b.wakeLoop(false);
    })()`);
    await waitFor(async () => cdp.evaluate(`!window.__brain.isLoopRunning()`), {
      timeoutMs: 8000,
    });

    await cdp.evaluate(`window.__brain.resetDrawCount()`);
    await new Promise((r) => setTimeout(r, 1200));
    const idle = await cdp.evaluate(`({ draws: window.__brain.getDrawCount(), running: window.__brain.isLoopRunning() })`);
    assert.equal(idle.running, false, "settled Timeline must stop the loop");
    assert.equal(idle.draws, 0, "settled Timeline must not keep drawing");

    const beforeZoom = await cdp.evaluate(`window.__brain.cam.dist`);
    await cdp.evaluate(`window.__brain.resetDrawCount()`);
    await cdp.evaluate(`document.querySelector('[data-zoom=in]')?.click()`);
    await waitFor(async () => {
      return cdp.evaluate(`window.__brain.getDrawCount() > 0`);
    }, { timeoutMs: 5000 });
    const afterZoom = await cdp.evaluate(`({
      draws: window.__brain.getDrawCount(),
      goalDist: window.__brain.cam.goal.dist,
      dist: window.__brain.cam.dist,
      before: ${JSON.stringify(beforeZoom)},
    })`);
    assert.ok(afterZoom.draws >= 1, "zoom must wake at least one draw");
    assert.notEqual(afterZoom.goalDist, beforeZoom, "zoom must change camera goal distance");
    // Allow easing: displayed dist should move toward the new goal.
    await waitFor(async () => {
      return cdp.evaluate(`Math.abs(window.__brain.cam.dist - window.__brain.cam.goal.dist) < 2`);
    }, { timeoutMs: 5000 });
    const zoomedDist = await cdp.evaluate(`window.__brain.cam.dist`);
    assert.notEqual(Math.round(zoomedDist), Math.round(beforeZoom), "displayed camera distance must update");

    await waitFor(async () => cdp.evaluate(`!window.__brain.isLoopRunning()`), { timeoutMs: 8000 });
    await cdp.evaluate(`window.__brain.resetDrawCount()`);
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(await cdp.evaluate(`window.__brain.getDrawCount()`), 0, "must settle again after zoom");

    // Search highlight wake + clear.
    await cdp.evaluate(`window.__brain.resetDrawCount()`);
    await cdp.evaluate(`(() => {
      const input = document.getElementById('search');
      input.value = 'build';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(async () => cdp.evaluate(`window.__brain.getDrawCount() > 0`), { timeoutMs: 5000 });
    const searchState = await cdp.evaluate(`({
      draws: window.__brain.getDrawCount(),
      hits: window.__brain.state.searchHits ? [...window.__brain.state.searchHits] : null,
    })`);
    assert.ok(searchState.draws >= 1, "search must wake a draw");
    assert.ok(searchState.hits?.includes("skill:alpha/github/build"), "search must set canvas hits");

    await waitFor(async () => cdp.evaluate(`!window.__brain.isLoopRunning()`), { timeoutMs: 8000 });
    await cdp.evaluate(`window.__brain.resetDrawCount()`);
    await cdp.evaluate(`(() => {
      const input = document.getElementById('search');
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(async () => cdp.evaluate(`window.__brain.getDrawCount() > 0`), { timeoutMs: 5000 });
    const cleared = await cdp.evaluate(`window.__brain.state.searchHits`);
    assert.equal(cleared, null, "clearing search must clear canvas hits");

    // Hidden/pause must stop drawing; resume wakes.
    await waitFor(async () => cdp.evaluate(`!window.__brain.isLoopRunning()`), { timeoutMs: 8000 });
    await cdp.evaluate(`window.postMessage({ type: 'jarvis', action: 'pause' }, location.origin)`);
    await new Promise((r) => setTimeout(r, 100));
    await cdp.evaluate(`window.__brain.resetDrawCount()`);
    await new Promise((r) => setTimeout(r, 800));
    const paused = await cdp.evaluate(`({ draws: window.__brain.getDrawCount(), running: window.__brain.isLoopRunning() })`);
    assert.equal(paused.running, false);
    assert.equal(paused.draws, 0, "paused Orbit must not draw");

    await cdp.evaluate(`window.__brain.resetDrawCount()`);
    await cdp.evaluate(`window.postMessage({ type: 'jarvis', action: 'resume' }, location.origin)`);
    // Resume alone may stay idle if still settled — wake via zoom to prove resume allows draws.
    await cdp.evaluate(`document.querySelector('[data-zoom=out]')?.click()`);
    await waitFor(async () => cdp.evaluate(`window.__brain.getDrawCount() > 0`), { timeoutMs: 5000 });
  } finally {
    cdp?.close();
    chrome.kill("SIGTERM");
    server.close();
    try {
      fs.rmSync(userData, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});
