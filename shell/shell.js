/** One chrome shell: Run (pipeline/board/sessions) ↔ Orbit (embedded map). */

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

function pathFor(next = state) {
  if (next.mode === "orbit") return "/orbit/";
  if (next.runPane === "sessions") return "/sessions";
  if (next.runPane === "board") return "/board";
  return "/";
}

function features() {
  return window.__SHELL_FEATURES__ ?? {
    board: true,
    chat: true,
    sessions: false,
    settings: false,
    orbit: false,
  };
}

function stateFromPath(pathname = location.pathname, search = location.search) {
  const params = new URLSearchParams(search);
  const openSystem = params.get("system") === "1";
  const f = features();
  if ((pathname === "/orbit" || pathname.startsWith("/orbit/")) && f.orbit) {
    return { mode: "orbit", runPane: state.runPane, openSystem };
  }
  if (pathname.startsWith("/sessions") && f.sessions) {
    return { mode: "run", runPane: "sessions", openSystem: false };
  }
  if (pathname.startsWith("/board") && f.board) {
    return { mode: "run", runPane: "board", openSystem: false };
  }
  if (f.chat) return { mode: "run", runPane: "pipeline", openSystem: false };
  if (f.board) return { mode: "run", runPane: "board", openSystem: false };
  return { mode: "run", runPane: "pipeline", openSystem: false };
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
  const onPipeline = !onOrbit && state.runPane === "pipeline";
  const onBoard = !onOrbit && state.runPane === "board";

  eyebrow.textContent = onOrbit ? state.orbitTitle : "Run";
  document.title = onOrbit ? `JARVIS · ${state.orbitTitle}` : "JARVIS · Run";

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
  if (onOrbit) window.JarvisRunSettings?.setOpen(false);
  else window.JarvisOrbitShellSettings?.setOpen(false);
  const runOpen = document.getElementById("run-settings-pop")?.hidden === false;
  const orbitOpen = document.getElementById("orbit-settings-pop")?.hidden === false;
  if (!runOpen && !orbitOpen) {
    runSettingsGear?.classList.remove("on");
    runSettingsGear?.setAttribute("aria-expanded", "false");
  }
  document.body.classList.toggle("mode-orbit", onOrbit);
  document.body.classList.toggle("mode-run", !onOrbit);

  if (runWithQueue) {
    runWithQueue.hidden = onSessions || onOrbit;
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

  if (runActions) runActions.hidden = onOrbit;
  if (orbitActions) orbitActions.hidden = !onOrbit;
  if (!onOrbit) {
    btnMenu?.setAttribute("aria-expanded", "false");
    btnMenu?.classList.remove("on");
    btnSys?.setAttribute("aria-expanded", "false");
    btnSys?.classList.remove("on");
  }

  emitChrome();

  if (state.booting) {
    // Keep Orbit warm-up paused under the boot overlay regardless of target pane.
    setOrbitPaused(true);
    return;
  }

  setOrbitPaused(!onOrbit);
}

function navigate(next, { push = true } = {}) {
  state.mode = next.mode;
  state.runPane = next.runPane ?? state.runPane;
  if (typeof next.openSystem === "boolean") state.openSystem = next.openSystem;
  applyChrome();
  const url = pathFor();
  if (push && url !== location.pathname) {
    history.pushState({ mode: state.mode, runPane: state.runPane }, "", url);
  } else if (!push) {
    history.replaceState({ mode: state.mode, runPane: state.runPane }, "", url);
  }
  maybeOpenSystem();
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

async function loadTasks() {
  try {
    const res = await fetch("/api/pipeline");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? res.statusText);
    const count = ["open", "implement", "verify", "maintain", "merged"]
      .flatMap((phase) => data.columns?.[phase] ?? [])
      .length;
    state.taskCount = count;
    state.tasksError = null;
    return count;
  } catch (err) {
    state.taskCount = null;
    state.tasksError = err?.message || String(err);
    return null;
  }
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
      waitUntil(() => state.orbitReady).catch(() => {}),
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
      try {
        await waitUntil(() => state.orbitReady, { timeoutMs: 25000 });
        appendBootLine(lines, "ORBIT", "map · skills · usage", "OK");
      } catch {
        appendBootLine(lines, "ORBIT", "map deferred", "WARN");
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
  const next = stateFromPath();
  state.mode = next.mode;
  state.runPane = next.runPane;
  applyChrome();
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
      eyebrow.textContent = data.title;
      document.title = `JARVIS · ${data.title}`;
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

Object.assign(state, stateFromPath());
history.replaceState({ mode: state.mode, runPane: state.runPane }, "", pathFor());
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
