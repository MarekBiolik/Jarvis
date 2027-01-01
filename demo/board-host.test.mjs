/**
 * Browser fixture checks for operational Board host contract.
 * Uses system Chrome/Edge headless (no new npm dependency).
 * Runtime: Node 22+ (WebSocket) and a local Chrome/Edge binary.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { applyWritableDemo, createDemoServer, createState } from "./server.mjs";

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

function httpPostJson(url, body = {}) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(
      url,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(data),
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode, json: JSON.parse(raw || "{}") });
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on("error", reject);
    req.end(data);
  });
}

async function waitFor(fn, { timeoutMs = 20000, intervalMs = 100 } = {}) {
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
        throw new Error(
          r.exceptionDetails.text ||
            r.exceptionDetails.exception?.description ||
            "evaluate failed",
        );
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

test("Board host fixtures: gates, watch, stale, resume, chatUrl, no write on stale", async (t) => {
  const chromePath = findChrome();
  if (!chromePath) {
    t.skip("Chrome/Edge not found for headless CDP board fixture test");
    return;
  }

  const state = applyWritableDemo(createState());
  const longPrState = "WAITING_FOR_REQUIRED_REVIEW_AND_CI";
  state.cards.find((c) => c.key === "board/PROJ-123/api").prState = longPrState;
  const { server } = createDemoServer(state, { port: 0 });
  const port = await listen(server);
  const debugPort = await freePort();
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "board-host-"));
  const url = `http://127.0.0.1:${port}/`;

  const chrome = spawn(
    chromePath,
    [
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userData}`,
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1600,900",
      url,
    ],
    { stdio: "ignore" },
  );

  let cdp;
  try {
    const targets = await waitFor(async () => {
      try {
        const list = await httpGetJson(`http://127.0.0.1:${debugPort}/json/list`);
        return list.find((x) => x.type === "page" && x.webSocketDebuggerUrl) || null;
      } catch {
        return null;
      }
    });

    cdp = new CdpSession(targets.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");

    await waitFor(async () => {
      return cdp.evaluate(`!!document.querySelector('.led-board .card-wrap')`);
    });

    // Open board pane if needed.
    await cdp.evaluate(`document.querySelector('[data-run="board"]')?.click()`);
    await waitFor(async () => {
      return cdp.evaluate(
        `document.body.classList.contains('run-board') || !!document.querySelector('#board .card-wrap')`,
      );
    });

    const snapshot = await cdp.evaluate(`(() => {
      const cards = [...document.querySelectorAll('#board .card-wrap')].map((w) => {
        const key = w.dataset.card;
        const reasonEl = w.querySelector('.card-reason');
        const bannerEl = w.querySelector('.card-unverified');
        const reason =
          reasonEl && !reasonEl.hidden && reasonEl.textContent
            ? reasonEl.textContent
            : null;
        const banner =
          bannerEl && !bannerEl.hidden && bannerEl.textContent
            ? bannerEl.textContent
            : null;
        const gate = w.querySelector('.card-pr-gate:not([hidden])');
        const toggle = w.querySelector('.card-pause:not([hidden])');
        const actions = [...w.querySelectorAll('.card-action-btn')].map((b) => b.textContent);
        const watchRemove = w.querySelector('.card-watch-remove:not([hidden])');
        return {
          key,
          reason,
          banner,
          gate: gate
            ? { label: gate.textContent, status: gate.dataset.status, kind: gate.dataset.kind }
            : null,
          toggle: toggle
            ? {
                on: toggle.classList.contains('on'),
                off: toggle.classList.contains('off'),
                label: toggle.getAttribute('aria-label'),
              }
            : null,
          actions,
          watchRemove: watchRemove
            ? {
                label: watchRemove.getAttribute("aria-label") || watchRemove.title,
                text: watchRemove.textContent,
              }
            : null,
          lane: w.closest('[data-lane]')?.dataset.lane || null,
        };
      });
      const notices = [...document.querySelectorAll('.board-notice')].map((n) => n.textContent);
      return { cards, notices };
    })()`);

    const api = snapshot.cards.find((c) => c.key === "board/PROJ-123/api");
    const docs = snapshot.cards.find((c) => c.key === "board/PROJ-123/docs");
    const retained = snapshot.cards.find((c) => c.key === "board/PROJ-200/retained");
    const watch = snapshot.cards.find((c) => c.key === "board/PROJ-300/watch");
    const unverified = snapshot.cards.find((c) => c.key === "board/PROJ-400/unverified");

    assert.ok(api, "api subtask present");
    assert.ok(docs, "docs subtask present");
    assert.equal(api.reason, null, "status copy is off the card");
    assert.equal(api.banner, null, "retained/unverified copy is off the card");
    assert.equal(api.gate?.status, "pass");
    assert.equal(api.gate?.kind, "ready");
    assert.equal(api.gate?.label, "✓");
    assert.equal(docs.gate?.status, "fail");
    assert.equal(docs.gate?.kind, "merge");
    assert.equal(docs.gate?.label, "✗");
    assert.equal(docs.toggle?.off, true);
    const mergedCard = snapshot.cards.find((c) => c.key === "board/PROJ-500/merged");
    assert.ok(mergedCard, "merged example card present");
    assert.equal(mergedCard.gate?.status, "merged");
    assert.equal(
      await cdp.evaluate(
        `!!document.querySelector('[data-card="board/PROJ-500/merged"] .card-pr-merge-icon')`,
      ),
      true,
      "merged uses GitHub-style merge icon",
    );
    assert.equal(
      await cdp.evaluate(
        `document.querySelector('[data-card="board/PROJ-500/merged"]')?.closest('[data-column]')?.dataset.column`,
      ),
      "merged",
    );
    assert.deepEqual(api.actions, [], "Mine cards no longer show foot action buttons");
    assert.deepEqual(docs.actions, [], "Mine cards no longer show foot action buttons");

    assert.equal(retained?.banner, null, "retained copy is off the card");
    assert.equal(retained.lane, "mine"); // playground: previewInMine folds Preview into Mine
    assert.equal(retained.gate?.status, "unknown"); // stale pass → unknown visual
    assert.equal((retained.actions || []).length, 0);
    assert.equal(
      await cdp.evaluate(
        `document.querySelector('[data-card="board/PROJ-200/retained"]')?.classList.contains('retained')`,
      ),
      true,
      "retained outline remains without banner text",
    );

    assert.equal(unverified?.banner, null, "unverified copy is off the card");
    assert.equal(unverified.lane, "mine");
    assert.equal((unverified.actions || []).length, 0);
    assert.equal(unverified.gate?.status, "unknown");
    assert.equal(
      await cdp.evaluate(`!!document.querySelector('[data-lane="preview"]')`),
      false,
      "playground board has Mine + Watch only",
    );

    assert.equal(watch.lane, "watch");
    assert.equal(watch.actions.includes("Rerun"), false, "rerun removed from Watch chrome");
    assert.deepEqual(watch.actions, [], "Watch has no foot Remove button");
    assert.ok(watch.watchRemove, "Watch remove is a hover × on the card");
    assert.match(String(watch.watchRemove.text), /×/);
    assert.equal(snapshot.notices.length, 0, "board chrome no longer renders host notice bars");
    assert.equal(
      await cdp.evaluate(`document.querySelectorAll('.board-form-action').length`),
      0,
      "board chrome no longer renders Add watch bar",
    );
    assert.equal(
      await cdp.evaluate(
        `!!document.querySelector('[data-column="analysis"] .watch-add-chip, [data-column="analysis"] .watch-add-zone')`,
      ),
      true,
      "analysis column mounts Add/Another from boardActions.column",
    );
    assert.equal(
      await cdp.evaluate(
        `!!document.querySelector('[data-column="review"] .watch-add-zone')`,
      ),
      true,
      "empty review column shows Add zone",
    );

    const layout = await cdp.evaluate(`(() => {
      const board = document.querySelector('.led-board');
      const card = document.querySelector('[data-card="board/PROJ-123/api"] .card');
      const bounds = card.getBoundingClientRect();
      const stage = card.querySelector('.card-stage').getBoundingClientRect();
      const subtask = card.querySelector('.card-subtask').getBoundingClientRect();
      const pause = card.querySelector('.card-pause').getBoundingClientRect();
      const status = card.querySelector('.agent-status').getBoundingClientRect();
      const link = card.querySelector('.card-badge-link');
      const gate = card.querySelector('.card-pr-gate');
      const controls = [...card.querySelectorAll(
        '.card-pause, .card-badge-link:not([hidden]), .card-pr-gate:not([hidden]), .card-action-btn',
      )].map((el) => ({ name: el.className, rect: el.getBoundingClientRect() }));
      return {
        fitsViewport: board.scrollWidth <= board.clientWidth + 1,
        clipped: controls.filter(({ rect }) =>
          rect.left < bounds.left - 1 || rect.right > bounds.right + 1 ||
          rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1,
        ).map(({ name }) => name),
        pauseOnAgent:
          pause.top >= stage.top - 0.5 &&
          pause.bottom <= stage.bottom + 0.5 &&
          pause.left >= stage.left - 0.5 &&
          pause.top < stage.top + stage.height * 0.45,
        statusCentered:
          Math.abs((status.left + status.right) / 2 - (bounds.left + bounds.right) / 2) < 8,
        statusWidth: Math.round(status.width),
        statusRowOrder: [...card.querySelector('.card-status-row').children].map((el) =>
          el.getAttribute("class"),
        ),
        linkText: link?.hidden ? null : link?.textContent,
        gateStatus: gate?.hidden ? null : gate?.dataset.status || null,
        mineActionCount: card.querySelectorAll('.card-action-btn').length,
        reasonHidden: card.querySelector('.card-reason')?.hidden === true,
        healthHidden: card.querySelector('.card-health')?.hidden === true,
        mineHeight: Math.round(
          document.querySelector('[data-card="board/PROJ-123/api"] .card')?.getBoundingClientRect().height || 0,
        ),
        watchHeight: Math.round(
          document.querySelector('[data-card="board/PROJ-300/watch"] .card')?.getBoundingClientRect().height || 0,
        ),
      };
    })()`);
    assert.equal(layout.fitsViewport, true, "Mine + Watch fit without horizontal scroll");
    assert.deepEqual(
      layout.clipped.filter((n) => n.includes("card-pause")),
      [],
      "switch stays inside the card",
    );
    assert.equal(layout.pauseOnAgent, true, "switch overlays the agent (same card height)");
    assert.equal(layout.statusCentered, true, "WAITING/WORKING stays centered");
    assert.equal(layout.statusWidth, 144, "status LED restored to prior size");
    assert.deepEqual(layout.statusRowOrder, [
      "card-pr-gate-slot",
      "agent-status",
      "card-pr-num-slot",
    ]);
    assert.equal(layout.linkText, "#17");
    assert.equal(layout.reasonHidden, true);
    assert.equal(layout.healthHidden, true, "session health copy stays off the card");
    assert.ok(
      Math.abs(layout.mineHeight - layout.watchHeight) <= 4,
      `Mine and Watch cards share height (mine=${layout.mineHeight} watch=${layout.watchHeight})`,
    );
    assert.equal(layout.gateStatus, "pass");
    assert.equal(layout.mineActionCount, 0);
    assert.match(
      String(await cdp.evaluate(
        `document.querySelector('[data-card="board/PROJ-123/api"] .card-badge-link')?.title || ''`,
      )),
      new RegExp(longPrState),
      "long prState stays in the PR title, not the chip label",
    );

    await waitFor(() => cdp.evaluate(`!document.body.classList.contains('shell-booting')`));
    await cdp.evaluate(`document.querySelector('#run-settings-gear').click()`);
    await waitFor(() => cdp.evaluate(`!!document.querySelector('#automation-settings .automation-hero [name=dailyCap]')`));
    const settings = await cdp.evaluate(`(() => {
      const root = document.querySelector('#automation-settings');
      const intakePower = root.querySelector('[data-automation="intake"].automation-power');
      const hero = root.querySelector('.automation-hero');
      return {
        cap: hero.querySelector('[name=dailyCap]').value,
        used: hero.querySelector('[data-usage-count]')?.textContent,
        hasCustomSteppers: hero.querySelectorAll('[data-cap-step]').length === 2,
        intakeOn: intakePower?.getAttribute('aria-pressed') === 'true',
        intakeHasRun: !!root.querySelector('[data-automation="intake"].automation-run'),
        dispatchHasRun: !!root.querySelector('[data-automation="dispatch"].automation-run'),
        intakeIsRow: !!root.querySelector('[data-automation-row="intake"].automation-row'),
        hasSave: !!document.querySelector('#run-settings-pop button[type=submit]'),
        hasSavedLabel: [...document.querySelectorAll('#run-settings-pop .settings-status')]
          .some((el) => /saved/i.test(el.textContent) && !el.hidden),
        hasBudgetHint: /Budget applies/i.test(root.textContent),
      };
    })()`);
    assert.equal(settings.cap, "10");
    assert.equal(settings.used, "2");
    assert.equal(settings.hasCustomSteppers, true);
    assert.equal(settings.intakeOn, false);
    assert.equal(settings.intakeHasRun, true);
    assert.equal(settings.dispatchHasRun, false);
    assert.equal(settings.intakeIsRow, true);
    assert.equal(settings.hasSave, false);
    assert.equal(settings.hasSavedLabel, false);
    assert.equal(settings.hasBudgetHint, false);
    await cdp.evaluate(`(() => {
      const cap = document.querySelector('#automation-settings .automation-hero [name=dailyCap]');
      cap.value = '25';
      cap.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#automation-settings [data-automation="intake"].automation-power').click();
    })()`);
    await waitFor(() => cdp.evaluate(
      `document.querySelector('#automation-settings [data-automation="intake"].automation-power')?.getAttribute('aria-pressed') === 'true'`,
    ));
    // Draft only — host state changes when the panel closes.
    assert.equal(state.automation.dispatch.dailyCap, 10);
    assert.equal(state.automation.intake.paused, true);
    await cdp.evaluate(`document.querySelector('#run-settings-close').click()`);
    await waitFor(() => cdp.evaluate(`document.getElementById('run-settings-pop')?.hidden === true`));
    assert.equal(state.automation.dispatch.dailyCap, 25);
    assert.equal(state.automation.intake.paused, false);

    // Keep controls mounted while both requests are held; Escape without edits must not write.
    const reopened = await cdp.evaluate(`(() => {
      const gear = document.getElementById('run-settings-gear');
      const panel = document.getElementById('run-settings-pop');
      const play = panel.querySelector('.automation-run[data-automation=pr]');
      const fetch = window.fetch;
      const reads = [];
      const writes = [];
      const release = [];
      window.fetch = async (url, opts) => {
        if (url === '/api/settings' || url === '/api/automation') {
          if (opts?.method === 'GET') {
            reads.push(url);
            await new Promise(resolve => release.push(resolve));
          } else {
            writes.push(JSON.parse(opts.body));
          }
        }
        return fetch(url, opts);
      };
      window.restoreSettingsFetch = () => {
        release.splice(0).forEach(resolve => resolve());
        window.fetch = fetch;
      };
      gear.click();
      const sameControl = play === panel.querySelector('.automation-run[data-automation=pr]');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const closedImmediately = panel.hidden && document.activeElement === gear;
      gear.click();
      play.click();
      play.click();
      return { sameControl, closedImmediately, reads, writes, feedback: play.dataset.scanState };
    })()`);
    assert.deepEqual(reopened, {
      sameControl: true,
      closedImmediately: true,
      reads: ["/api/settings", "/api/automation"],
      writes: [{ operation: "pr", run: true, trackStart: true }],
      feedback: "waiting",
    });
    await waitFor(() => cdp.evaluate(
      `document.querySelector('.automation-run[data-automation=pr]').dataset.scanState === 'started'`,
    ));
    await cdp.evaluate(`(() => {
      window.restoreSettingsFetch();
      const cap = document.querySelector('#automation-settings [name=dailyCap]');
      cap.value = '26';
      cap.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('h1').click();
    })()`);
    await waitFor(() => cdp.evaluate(`document.getElementById('run-settings-pop').hidden`));
    assert.equal(state.automation.dispatch.dailyCap, 26);
    assert.equal(await cdp.evaluate(`!document.querySelector('[data-run-saving]')`), true);
    assert.equal(
      await cdp.evaluate(`![...document.querySelectorAll('#run-settings-pop *')]
        .some((el) => /saving/i.test(el.textContent || ''))`),
      true,
    );

    // Keyboard toggle on api pause switch.
    const toggled = await cdp.evaluate(`(() => {
      const wrap = document.querySelector('[data-card="board/PROJ-123/api"]');
      const btn = wrap?.querySelector('.card-pause');
      if (!btn) return null;
      const before = btn.classList.contains('on');
      btn.focus();
      btn.click();
      return { before, pending: btn.getAttribute('aria-busy') };
    })()`);
    assert.equal(toggled.before, true);
    await waitFor(async () => {
      return cdp.evaluate(`(() => {
        const btn = document.querySelector('[data-card="board/PROJ-123/api"] .card-pause');
        return btn && btn.classList.contains('off');
      })()`);
    });

    // PR gate disclosure via keyboard (does not navigate card).
    const gateInspect = await cdp.evaluate(`(() => {
      const gate = document.querySelector('[data-card="board/PROJ-123/api"] .card-pr-gate');
      if (!gate) return null;
      return gate.getAttribute('aria-label');
    })()`);
    assert.match(String(gateInspect), /Ready for review/i);

    // Stale snapshot: fail board refresh → actions must not stay current; no POST.
    await httpPostJson(`http://127.0.0.1:${port}/api/fixture/board-fail`);
    await cdp.evaluate(`window.dispatchEvent(new CustomEvent('jarvis:board-retry'))`);
    await waitFor(async () => {
      return cdp.evaluate(`!!document.querySelector('#board.board-stale, .board-status.stale')`);
    });
    const staleActions = await cdp.evaluate(`(() => ({
      form: document.querySelectorAll('.board-form-action').length,
      cardBtns: document.querySelectorAll('.card-action-btn').length,
      toggles: document.querySelectorAll('.card-pause:not([hidden])').length,
    }))()`);
    assert.equal(staleActions.form, 0);
    assert.equal(staleActions.cardBtns, 0);
    assert.equal(staleActions.toggles, 0);

    // A direct chat link must select the requested card and survive reload.
    await httpPostJson(`http://127.0.0.1:${port}/api/fixture/board-ok`);
    const directChat = "/chat?key=board%2FPROJ-123%2Fdocs";
    await cdp.evaluate(`location.assign(${JSON.stringify(directChat)})`);
    await waitFor(() => cdp.evaluate(`location.pathname === '/chat' && !!document.querySelector('#chat-thread') && document.body.textContent.includes('Second subtask session')`));
    await cdp.evaluate(`location.reload()`);
    await waitFor(() => cdp.evaluate(`location.pathname === '/chat' && !!document.querySelector('#chat-thread') && document.body.textContent.includes('Second subtask session')`));

    // Restore board, then chatUrl handoff with built-in chat off.
    await httpPostJson(`http://127.0.0.1:${port}/api/fixture/chat-off`);
    state.shellConfig.features.previewInMine = true;
    for (const key of ["board/PROJ-200/retained", "board/PROJ-400/unverified"]) {
      state.cards.find((card) => card.key === key).actions = [
        { id: "pause", label: "Auto-dispatch", kind: "toggle", state: false, enabled: true },
      ];
    }
    await cdp.evaluate(`location.reload()`);
    await waitFor(async () => {
      return cdp.evaluate(`!!document.querySelector('#board .card-wrap')`);
    });
    await cdp.evaluate(`document.querySelector('[data-run="board"]')?.click()`);
    for (const key of ["board/PROJ-200/retained", "board/PROJ-400/unverified"]) {
      const card = await cdp.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(`[data-card="${key}"]`)});
        return {
          lane: el?.closest('[data-lane]')?.dataset.lane,
          banner: (() => {
            const b = el?.querySelector('.card-unverified');
            return b && !b.hidden && b.textContent ? b.textContent : null;
          })(),
          toggle: !el?.querySelector('.card-pause')?.hidden,
        };
      })()`);
      assert.equal(card.lane, "mine");
      assert.equal(card.banner, null);
      assert.equal(card.toggle, true);
    }
    assert.equal(await cdp.evaluate(`!!document.querySelector('[data-lane="preview"]')`), false);
    await cdp.evaluate(`document.querySelector('[data-card="board/PROJ-200/retained"] .card-pause').click()`);
    await waitFor(() => state.cards.find((card) => card.key === "board/PROJ-200/retained").actions[0].state);
    // Re-apply writable fields after reload (config is re-read; writable state is in-memory).
    // Demo process still has writable cards; chat feature flag flipped.
    const chatNav = await cdp.evaluate(`(() => {
      const wrap = document.querySelector('[data-card="board/PROJ-123/api"]');
      const card = wrap?.querySelector('.card');
      card?.click();
      return location.pathname + location.search;
    })()`);
    // Handoff may be async via location.assign
    await waitFor(async () => {
      return cdp.evaluate(
        `location.pathname === '/chat' || location.href.includes('chat?key=')`,
      );
    });
    assert.ok(true, `chat handoff reached: ${chatNav}`);
    const chatUi = await cdp.evaluate(`(async () => {
      document.body.innerHTML = '<div id="view-chat"></div>';
      const {renderChat, bindChatView} = await import('/chat.js');
      const root = document.getElementById('view-chat');
      const calls = [];
      let model = {
        draftKey: 'card-a', target: {}, session: {id:'s', generation:1, status:'idle'},
        status:'ready', capabilities:{}, messages:[],
        decisions:[{kind:'form', requestId:'q', sessionId:'s', generation:1, title:'Form',
          fields:[{id:'choice', label:'Choice', type:'choice', options:[{id:'x',label:'X'}], required:true},
                  {id:'flag', label:'Flag', type:'boolean', required:true},
                  {id:'number', label:'Number', type:'integer'},
                  {id:'multi', label:'Multi', type:'multi', options:[{id:'a',label:'A'}]}]}],
      };
      bindChatView(root, {getDecision: id => model.decisions.find(x => x.requestId === id),
        respondDecision: async payload => calls.push(payload), sendMessage: async () => false,
        rerender: () => renderChat(model)});
      renderChat(model);
      const noSelect = root.querySelectorAll('.chat-decide-card select').length === 0;
      const tileCount = root.querySelectorAll('[data-field-tile]').length;
      let input = root.querySelector('textarea[name=text]');
      input.value = 'unsent';
      input.dispatchEvent(new Event('input', {bubbles:true}));
      input.focus();
      input.setSelectionRange(3,3);
      renderChat(model);
      input = root.querySelector('textarea[name=text]');
      const focused = document.activeElement === input && input.selectionStart === 3 && input.value === 'unsent';
      root.querySelector('[data-field-tile][data-value=x]').click();
      root.querySelector('[data-field-tile][data-value=false]').click();
      root.querySelector('input[name=number]').value = '42';
      root.querySelector('input[name=multi]').checked = true;
      root.querySelector('[data-decide-form]').click();
      await new Promise(resolve => setTimeout(resolve, 0));
      root.querySelector('[data-chat-form]').requestSubmit();
      await new Promise(resolve => setTimeout(resolve, 0));
      const preserved = root.querySelector('textarea[name=text]').value === 'unsent';
      model = {...model, draftKey:'card-b', session:{...model.session,id:'s2'}, decisions:[],
        hostSessions:[{id:'s2'},{id:'old-1'},{id:'old-2'}]};
      renderChat(model);
      const isolated = root.querySelector('textarea[name=text]').value === '';
      const historyBadge = root.querySelector('.msg-history-badge')?.textContent === '2';
      model = {...model, draftKey:'card-a', session:{...model.session,id:'s'}, hostSessions:[]};
      renderChat(model);
      const restored = root.querySelector('textarea[name=text]').value === 'unsent';
      const {eventsToMessages} = await import('/lib/sdk-chat-map.js');
      model = {...model, messages:eventsToMessages([
        {id:'empty', type:'assistant.message', data:{content:''}},
        {id:'start', type:'tool.execution_start', data:{toolCallId:'call', toolName:'ask_user', question:'What should I do?'}},
        {id:'done', type:'tool.execution_complete', data:{toolCallId:'call', error:false, answer:'Choose the first option'}},
      ])};
      renderChat(model);
      const bubbles = [...root.querySelectorAll('.msg-bubble')].map(el => el.textContent.trim());
      return {focused,preserved,isolated,restored,calls,bubbles,noSelect,tileCount,historyBadge};
    })()`);
    assert.deepEqual(chatUi, {
      focused: true, preserved: true, isolated: true, restored: true,
      noSelect: true, tileCount: 3, historyBadge: true,
      calls: [{requestId: "q", sessionId: "s", generation: "1", accept: true,
        fields: {choice: "x", flag: false, number: 42, multi: ["a"]}}],
      bubbles: ["Agent · Question · ok\n    What should I do?", "You\n    Choose the first option"],
    });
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
