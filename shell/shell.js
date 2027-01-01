/** One chrome shell: Run (pipeline/board/sessions) ↔ Orbit (embedded map). */
import { pathForRoute, resolveShellRoute } from "./lib/shell-route.js";

const eyebrow = document.getElementById("eyebrow");
const btnMenu = document.getElementById("btn-menu");
const btnSys = document.getElementById("btn-sys");
const runActions = document.getElementById("run-actions");
const orbitActions = document.getElementById("orbit-actions");
const paneRun = document.getElementById("pane-run");
const paneOrbit = document.getElementById("pane-orbit");
const frame = document.getElementById("orbit-frame");
const runWithQueue = document.getElementById("run-with-queue");
const runPipeline = document.getElementById("run-pipeline");
const runBoard = document.getElementById("run-board");
const runSessions = document.getElementById("run-sessions");
const runWorkbench = document.getElementById("run-workbench");
const runSettingsGear = document.getElementById("run-settings-gear");
const runSettingsPop = document.getElementById("run-settings-pop");
const bootEl = document.getElementById("shell-boot");
const bootLog = document.getElementById("shell-boot-log");
const bootFill = document.getElementById("shell-boot-fill");
const bootStage = document.getElementById("shell-boot-stage");
const bootNum = document.getElementById("shell-boot-num");

const state = {
  mode: "run",
  runPane: "pipeline",
  orbitTitle: "Orbit",
  orbitReady: false,
  openSystem: false,
  booting: true,
  taskCount: null,
  tasksError: null,
};

function brandKicker() {
  if (state.mode === "orbit") return state.orbitTitle || "Orbit";
  if (state.runPane === "board") return "Board";
  if (state.runPane === "sessions") return "Sessions";
  if (state.runPane === "workbench") return "Workbench";
  if (state.runPane === "pipeline") return "Chat";
  return "Run";
}

function pathFor(next = state) {
  return pathForRoute(next) ?? "/";
}

function features() {
  return window.__SHELL_FEATURES__ ?? null;
}

function stateFromPath(pathname = location.pathname, search = location.search) {
  const params = new URLSearchParams(search);
  const openSystem = params.get("system") === "1";
  const next = resolveShellRoute(pathname, features(), state.runPane);
  if (!next) {
    return { mode: state.mode, runPane: state.runPane, openSystem: false };
  }
  return {
    ...next,
    openSystem: openSystem && next.mode === "orbit",
  };
}

function maybeOpenSystem() {
  if (!state.openSystem || !state.orbitReady || state.booting || state.mode !== "orbit") return;
  state.openSystem = false;
  postOrbit("system");
  // Drop ?system=1 from the URL without leaving Orbit.
  if (new URLSearchParams(location.search).get("system") === "1") {
    history.replaceState({ mode: state.mode, runPane: state.runPane }, "", "/orbit/");
  }
}

function postOrbit(action, extra = {}) {
  if (!frame?.contentWindow) return;
  frame.contentWindow.postMessage({ type: "jarvis", action, ...extra }, location.origin);
}

function setOrbitPaused(paused) {
  postOrbit(paused ? "pause" : "resume");
}

function emitChrome() {
  window.dispatchEvent(
    new CustomEvent("jarvis:chrome", {
      detail: { mode: state.mode, runPane: state.runPane, booting: state.booting },
    }),
  );
}

function applyChrome() {
  const onOrbit = state.mode === "orbit";
  const onSessions = !onOrbit && state.runPane === "sessions";
  const onWorkbench = !onOrbit && state.runPane === "workbench";
  const onPipeline = !onOrbit && state.runPane === "pipeline";
  const onBoard = !onOrbit && state.runPane === "board";

  const kicker = brandKicker();
  eyebrow.textContent = kicker;
  document.title = `JARVIS · ${kicker}`;

  document.querySelectorAll("[data-mode]").forEach((btn) => {
    const on = btn.dataset.mode === state.mode;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
  });

  document.querySelectorAll("[data-run]").forEach((btn) => {
    const on = btn.dataset.run === state.runPane;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
  });

  paneRun.hidden = onOrbit;
  paneRun.classList.toggle("on", !onOrbit);
  paneOrbit.hidden = !onOrbit;
  paneOrbit.classList.toggle("on", onOrbit);
  // Keep settings usable across modes: move an open pop to the visible pane.
  const orbitWasOpen = document.getElementById("orbit-settings-pop")?.hidden === false;
  if (!onOrbit && orbitWasOpen) {
    window.JarvisOrbitShellSettings?.setOpen(false);
    window.JarvisRunSettings?.setOpen(true);
  }
  const runOpen = document.getElementById("run-settings-pop")?.hidden === false;
  const orbitOpen = document.getElementById("orbit-settings-pop")?.hidden === false;
  if (!runOpen && !orbitOpen) {
    runSettingsGear?.classList.remove("on");
    runSettingsGear?.setAttribute("aria-expanded", "false");
  }
  document.body.classList.toggle("mode-orbit", onOrbit);
  document.body.classList.toggle("mode-run", !onOrbit);

  if (runWithQueue) {
    runWithQueue.hidden = onSessions || onWorkbench || onOrbit;
    runWithQueue.classList.toggle("on", onPipeline || onBoard);
  }

  runPipeline.hidden = !onPipeline;
  runPipeline.classList.toggle("on", onPipeline);
  if (runBoard) {
    runBoard.hidden = !onBoard;
    runBoard.classList.toggle("on", onBoard);
  }
  runSessions.hidden = !onSessions;
  runSessions.classList.toggle("on", onSessions);
  if (runWorkbench) {
    runWorkbench.hidden = !onWorkbench;
    runWorkbench.classList.toggle("on", onWorkbench);
  }

  if (runActions) runActions.hidden = onOrbit;
  if (orbitActions) orbitActions.hidden = !onOrbit;
  if (!onOrbit) {
    btnMenu?.setAttribute("aria-expanded", "false");
    btnMenu?.classList.remove("on");
    btnSys?.setAttribute("aria-expanded", "false");
    btnSys?.classList.remove("on");
  }

  if (!onPipeline) {
    document.body.classList.remove("chat-layout-wide");
  }

  emitChrome();

  if (state.booting) {
    // Keep Orbit warm-up paused under the boot overlay regardless of target pane.
    setOrbitPaused(true);
    return;
  }

  setOrbitPaused(!onOrbit);
}

let leavingRunSettings = false;

async function navigate(next, { push = true } = {}) {
  const moveSettings = next.mode === "orbit" && state.mode === "run" && runSettingsPop?.hidden === false;
  if (leavingRunSettings) {
    if (!push) history.replaceState({ mode: state.mode, runPane: state.runPane }, "", pathFor());
    return;
  }
  if (moveSettings) {
    leavingRunSettings = true;
    let closed;
    try {
      closed = await window.JarvisRunSettings?.setOpen(false);
    } finally {
      leavingRunSettings = false;
    }
    if (closed === false) {
      if (!push) history.replaceState({ mode: state.mode, runPane: state.runPane }, "", pathFor());
      return;
    }
  }
  state.mode = next.mode;
  state.runPane = next.runPane ?? state.runPane;
  if (typeof next.openSystem === "boolean") state.openSystem = next.openSystem;
  applyChrome();
  if (moveSettings) void window.JarvisOrbitShellSettings?.setOpen(true);
  const url = pathFor();
  const here = `${location.pathname}${location.search}`;
  if (push && url !== here) {
    history.pushState({ mode: state.mode, runPane: state.runPane }, "", url);
  }
  if (push) maybeOpenSystem();
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitUntil(predicate, { timeoutMs = 20000, everyMs = 50 } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error("timeout"));
      setTimeout(tick, everyMs);
    };
    tick();
  });
}

/** Board card count for Cold Start — never calls /api/pipeline. */
function applyBoardSnapshot(detail) {
  if (!detail || detail.status === "loading") return null;
  if (detail.status === "error") {
    state.taskCount = null;
    state.tasksError = detail.error?.message || "Board source failed";
    return null;
  }
  const cards = detail.payload?.cards ?? [];
  state.taskCount = cards.length;
  state.tasksError = null;
  return cards.length;
}

async function loadTasks() {
  const existing = window.__SHELL_BOARD_SNAPSHOT__;
  const fromCache = applyBoardSnapshot(existing);
  if (existing && existing.status !== "loading") return fromCache;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (detail) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("jarvis:board-snapshot", onSnap);
      clearTimeout(timer);
      resolve(applyBoardSnapshot(detail));
    };
    const onSnap = (event) => {
      if (event.detail?.status === "loading") return;
      finish(event.detail);
    };
    window.addEventListener("jarvis:board-snapshot", onSnap);
    const timer = setTimeout(() => {
      finish({
        status: "error",
        error: { message: "board unavailable" },
      });
    }, 20000);
  });
}

function appendBootLine(lines, key, value, status) {
  const pad = ".".repeat(Math.max(2, 50 - value.length));
  const tone = status === "WARN" || status === "ARMED" ? "warn" : "ok";
  lines.push(
    `<span class="k">${key.padEnd(7)}</span>${value} <span class="pad">${pad}</span> <span class="${tone}">${status}</span>`,
  );
  bootLog.innerHTML = `${lines.join("\n")}\n<span class="cursor"></span>`;
}

async function runShellBoot() {
  if (!bootEl) {
    state.booting = false;
    document.body.classList.remove("shell-booting");
    applyChrome();
    return;
  }

  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const lines = [];
  let finished = false;
  let bootTimer = null;

  const tasksPromise = loadTasks();

  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(bootTimer);
    state.booting = false;
    bootEl.classList.add("done");
    let revealed = false;
    const reveal = () => {
      if (revealed) return;
      revealed = true;
      document.body.classList.remove("shell-booting");
      applyChrome();
    };
    bootEl.addEventListener("transitionend", reveal, { once: true });
    // Fallback if the opacity transition is skipped (reduced motion / already done).
    setTimeout(reveal, 1000);
  };

  bootEl.addEventListener("click", finish, { once: true });

  if (reduceMotion) {
    await Promise.all([
      tasksPromise,
      (async () => {
        await waitUntil(() => window.__SHELL_FEATURES__ != null, {
          timeoutMs: 5000,
        }).catch(() => {});
        if (!features()?.orbit) return;
        await waitUntil(() => state.orbitReady).catch(() => {});
      })(),
    ]);
    finish();
    return;
  }

  const steps = [
    async () => {
      bootStage.textContent = "SHELL";
      appendBootLine(lines, "SHELL", "run · orbit chrome", "OK");
      bootFill.style.width = "20%";
      bootNum.textContent = "20%";
      await wait(280);
    },
    async () => {
      bootStage.textContent = "ORBIT";
      await waitUntil(() => window.__SHELL_FEATURES__ != null, {
        timeoutMs: 5000,
      }).catch(() => {});
      if (!features()?.orbit) {
        appendBootLine(lines, "ORBIT", "map deferred", "WARN");
      } else {
        try {
          await waitUntil(() => state.orbitReady, { timeoutMs: 25000 });
          appendBootLine(lines, "ORBIT", "map · skills · usage", "OK");
        } catch {
          appendBootLine(lines, "ORBIT", "map deferred", "WARN");
        }
      }
      bootFill.style.width = "55%";
      bootNum.textContent = "55%";
      await wait(220);
    },
    async () => {
      bootStage.textContent = "TASKS";
      const count = await tasksPromise;
      if (count == null) {
        appendBootLine(lines, "TASKS", state.tasksError ?? "ledger unavailable", "WARN");
      } else {
        appendBootLine(
          lines,
          "TASKS",
          `${count} active in ledger`,
          count ? "OK" : "OK",
        );
      }
      bootFill.style.width = "85%";
      bootNum.textContent = "85%";
      await wait(240);
    },
    async () => {
      bootStage.textContent = "LINK";
      appendBootLine(lines, "LINK", "shell ready", "ONLINE");
      bootFill.style.width = "100%";
      bootNum.textContent = "100%";
      bootStage.textContent = "LINK ESTABLISHED";
      bootLog.innerHTML = lines.join("\n");
      await wait(420);
    },
  ];

  for (const step of steps) {
    if (finished) return;
    await step();
  }
  if (!finished) finish();
}

document.querySelector(".modes")?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-mode]");
  if (!btn) return;
  if (btn.dataset.mode === "orbit" && !features()?.orbit) return;
  navigate({ mode: btn.dataset.mode, runPane: state.runPane });
});

runActions?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-run]");
  if (!btn || state.mode !== "run") return;
  navigate({ mode: "run", runPane: btn.dataset.run });
});

btnMenu?.addEventListener("click", () => {
  if (btnMenu.disabled) return;
  postOrbit("menu");
});

btnSys?.addEventListener("click", () => {
  if (btnSys.disabled) return;
  postOrbit("system");
});

window.addEventListener("popstate", () => {
  void navigate(stateFromPath(), { push: false });
});

window.addEventListener("jarvis:run", (event) => {
  const runPane = event.detail?.runPane;
  if (!runPane) return;
  navigate({ mode: "run", runPane });
});

window.addEventListener("message", (event) => {
  if (event.origin !== location.origin) return;
  const data = event.data;
  if (!data || data.type !== "jarvis") return;
  if (data.action === "ready") {
    state.orbitReady = true;
    if (data.title) state.orbitTitle = data.title;
    if (!state.booting && state.mode === "orbit") applyChrome();
    else if (state.booting) setOrbitPaused(true);
    maybeOpenSystem();
  }
  if (data.action === "view" && data.title) {
    state.orbitTitle = data.title;
    if (!state.booting && state.mode === "orbit") {
      eyebrow.textContent = brandKicker();
      document.title = `JARVIS · ${brandKicker()}`;
    }
  }
  if (data.action === "menu" && typeof data.open === "boolean") {
    btnMenu.setAttribute("aria-expanded", String(data.open));
    btnMenu.classList.toggle("on", data.open);
  }
  if (data.action === "system" && typeof data.open === "boolean") {
    btnSys.setAttribute("aria-expanded", String(data.open));
    btnSys.classList.toggle("on", data.open);
  }
});

// Do not rewrite the URL until /shell-config.json features are known.
window.addEventListener(
  "jarvis:features",
  (event) => {
    const f = event.detail ?? window.__SHELL_FEATURES__;
    const openSystem = new URLSearchParams(location.search).get("system") === "1";
    const next = resolveShellRoute(location.pathname, f, state.runPane);
    if (!next) return;
    state.mode = next.mode;
    state.runPane = next.runPane;
    state.openSystem = openSystem && next.mode === "orbit";
    const url = next.runPane === "pipeline" && location.pathname === "/chat"
      ? `${location.pathname}${location.search}` : pathForRoute(next) ?? "/";
    history.replaceState(
      { mode: state.mode, runPane: state.runPane },
      "",
      url,
    );
    applyChrome();
  },
  { once: true },
);

applyChrome();
frame?.addEventListener("load", () => {
  if (state.booting || state.mode !== "orbit") setOrbitPaused(true);
});
runShellBoot();
// After boot ends, System may still be waiting on openSystem.
const bootWatch = setInterval(() => {
  if (!state.booting) {
    clearInterval(bootWatch);
    maybeOpenSystem();
  }
}, 200);
