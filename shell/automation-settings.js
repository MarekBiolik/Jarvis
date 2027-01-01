import { apiJson } from "./lib/http.js";

/** Settings · Automation — C hero for Auto Sesja; Task/PR keep soft rows. Draft until panel close. */
const MANUAL_ROWS = [
  { id: "intake", label: "New Task" },
  { id: "pr", label: "Pull Request" },
];

const ICON_POWER = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v10"/><path d="M6.5 5.5a8 8 0 1 0 11 0"/></svg>`;
const ICON_RUN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l12-7z" fill="currentColor" stroke="none"/></svg>`;
const ICON_WAIT = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-8-8"/></svg>`;
const ICON_STARTED = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4 10-10"/></svg>`;
const ICON_FAILED = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>`;
const ICON_CHEV_UP = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14l6-6 6 6"/></svg>`;
const ICON_CHEV_DOWN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10l6 6 6-6"/></svg>`;

/** @type {null | { baseline: object, draft: object, root: HTMLElement, readOnly: boolean }} */
let session = null;
let loading = null;
let revision = 0;

function cloneServices(state) {
  return {
    dispatch: {
      available: state.dispatch?.available === true,
      paused: state.dispatch?.paused !== false,
      dailyCap: Number.isSafeInteger(state.dispatch?.dailyCap) ? state.dispatch.dailyCap : null,
      dailyCount: Number.isSafeInteger(state.dispatch?.dailyCount) ? state.dispatch.dailyCount : null,
      error: state.dispatch?.error ?? null,
    },
    intake: {
      available: state.intake?.available === true,
      paused: state.intake?.paused !== false,
      error: state.intake?.error ?? null,
    },
    pr: {
      available: state.pr?.available === true,
      paused: state.pr?.paused !== false,
      error: state.pr?.error ?? null,
    },
  };
}

function settingsPopScrollRoot(from) {
  return from?.closest?.(".run-settings-pop") || null;
}

function restorePopScroll(pop, scrollTop) {
  if (!pop) return;
  const apply = () => {
    pop.scrollTop = scrollTop;
  };
  apply();
  requestAnimationFrame(() => {
    apply();
    requestAnimationFrame(apply);
  });
}

function enabledOf(service) {
  return service?.available === true && service.paused === false;
}

function setPowerUi(power, { on, available, readOnly, label }) {
  if (!power) return;
  power.classList.toggle("on", on);
  power.setAttribute("aria-pressed", String(on));
  power.title = on ? "Turn off (schedule paused)" : "Turn on (schedule active)";
  power.setAttribute("aria-label", on ? `Turn off ${label}` : `Turn on ${label}`);
  power.disabled = readOnly || !available;
  power.dataset.enabled = on ? "1" : "0";
}

function applyServiceError(article, service) {
  const err = article.querySelector("[data-service-error]");
  if (service?.error) {
    if (err) err.textContent = service.error;
    else {
      const copy = article.querySelector(".automation-copy") || article;
      const next = document.createElement("p");
      next.className = "automation-error";
      next.dataset.serviceError = "";
      next.textContent = service.error;
      copy.append(next);
    }
  } else if (err) {
    err.remove();
  }
}

function applyRowUi(root, draft, readOnly) {
  const dispatch = draft.dispatch;
  const hero = root.querySelector('[data-automation-row="dispatch"]');
  if (hero) {
    const on = enabledOf(dispatch);
    hero.classList.toggle("is-on", on);
    applyServiceError(hero, dispatch);
    setPowerUi(hero.querySelector(".automation-power"), {
      on,
      available: dispatch.available === true,
      readOnly,
      label: "Auto Sesja",
    });
    const cap = hero.querySelector("[name=dailyCap]");
    const used = hero.querySelector("[data-usage-count]");
    const steppers = hero.querySelectorAll("[data-cap-step]");
    if (cap && cap !== document.activeElement) {
      const value = Number.isFinite(dispatch.dailyCap) ? String(dispatch.dailyCap) : "";
      if (cap.value !== value) cap.value = value;
    }
    const capDisabled = readOnly || !dispatch.available || dispatch.dailyCap == null;
    if (cap) cap.disabled = capDisabled;
    for (const btn of steppers) btn.disabled = capDisabled;
    if (used) {
      used.textContent = dispatch.dailyCount == null ? "—" : String(dispatch.dailyCount);
    }
  }

  for (const row of MANUAL_ROWS) {
    const service = draft[row.id];
    const available = service?.available === true;
    const on = enabledOf(service);
    const article = root.querySelector(`[data-automation-row="${row.id}"]`);
    if (!article) continue;
    article.classList.toggle("is-on", on);
    applyServiceError(article, service);
    setPowerUi(article.querySelector(".automation-power"), {
      on,
      available,
      readOnly,
      label: row.label,
    });
    const run = article.querySelector(".automation-run");
    if (run) {
      run.disabled = readOnly || !available;
      run.setAttribute("aria-disabled", String(run.disabled || !!run.dataset.scanState));
    }
  }
}

function postAutomation(body, signal) {
  return apiJson("/api/automation", {
    method: "POST",
    body,
    writeIntent: window.__SHELL_CONFIG__?.writeIntent,
    signal,
  });
}

export function loadAutomationSettings(root) {
  if (!root) return;
  if (loading) return loading;
  loading = refreshAutomation(root).finally(() => {
    loading = null;
  });
  return loading;
}

async function refreshAutomation(root) {
  const started = revision;
  if (!session && !root.childElementCount) {
    root.innerHTML = `<div class="automation-placeholder" role="status">Loading automation settings…</div>`;
  }
  try {
    const state = await apiJson("/api/automation");
    if (started !== revision) return;
    if (!session) {
      render(root, state);
    } else {
      const { baseline, draft, readOnly } = session;
      for (const [id, values] of Object.entries(cloneServices(state))) {
        for (const [field, value] of Object.entries(values)) {
          if (draft[id][field] !== baseline[id][field]) continue;
          if (field === "dailyCap" && document.activeElement?.name === "dailyCap") continue;
          baseline[id][field] = draft[id][field] = value;
        }
      }
      applyRowUi(root, draft, readOnly);
    }
    root.querySelector("[data-automation-load-error]")?.remove();
  } catch (error) {
    if (started !== revision) return;
    root.querySelector(".automation-placeholder")?.remove();
    root.querySelector("[data-automation-load-error]")?.remove();
    const notice = document.createElement("div");
    notice.dataset.automationLoadError = "";
    const message = document.createElement("span");
    message.setAttribute("role", "alert");
    message.textContent = `${session ? "Could not refresh automation settings" : "Automation settings unavailable"}: ${error.message} `;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "orbit-settings-primary";
    retry.textContent = "Retry";
    retry.addEventListener("click", () => loadAutomationSettings(root));
    notice.append(message, retry);
    root.append(notice);
  }
}

export function hasAutomationChanges() {
  if (!session || session.readOnly) return false;
  const { baseline, draft } = session;
  return draft.dispatch.dailyCap !== baseline.dispatch.dailyCap ||
    Object.keys(draft).some((id) => draft[id].paused !== baseline[id].paused);
}

/** Persist draft toggles/cap when the settings panel closes. Manual ▶ runs stay immediate. */
export async function flushAutomationSettings() {
  if (!hasAutomationChanges()) return true;
  const { baseline, draft, root } = session;
  const status = root.querySelector("[data-automation-status]");
  revision += 1;

  const ops = ["dispatch", ...MANUAL_ROWS.map((r) => r.id)];
  try {
    if (draft.dispatch.dailyCap !== baseline.dispatch.dailyCap) {
      if (!Number.isSafeInteger(draft.dispatch.dailyCap) || draft.dispatch.dailyCap < 1) {
        throw new Error("Enter a positive integer for the daily limit.");
      }
      await postAutomation({ operation: "dailyCap", value: draft.dispatch.dailyCap });
      baseline.dispatch.dailyCap = draft.dispatch.dailyCap;
    }

    for (const id of ops) {
      if (draft[id].paused === baseline[id].paused) continue;
      if (!draft[id].available) throw new Error(`${id} automation is unavailable.`);
      const nextOn = !draft[id].paused;
      await postAutomation({ operation: id, enabled: nextOn });
      baseline[id].paused = !nextOn;
      draft[id].paused = !nextOn;
    }
    if (status) {
      status.hidden = true;
      status.textContent = "";
    }
    return true;
  } catch (error) {
    if (status) {
      status.hidden = false;
      status.textContent = `Not saved: ${error.message}`;
    }
    return false;
  } finally {
    revision += 1;
  }
}

async function runScan(run, row, announcement, errorMessage) {
  if (run.dataset.scanState) return;
  const setState = (state, icon) => {
    run.dataset.scanState = state;
    run.innerHTML = icon;
    run.setAttribute("aria-busy", String(state === "waiting"));
    run.setAttribute("aria-disabled", String(!!state || run.disabled));
  };
  setState("waiting", ICON_WAIT);
  announcement.textContent = `Waiting for ${row.label} scan to start.`;
  errorMessage.hidden = true;
  const signal = AbortSignal.timeout(30000);
  const tracked = window.__SHELL_FEATURES__?.automationScanStart;
  try {
    const response = await postAutomation(
      { operation: row.id, run: true, ...(tracked ? { trackStart: true } : {}) }, signal);
    if (!tracked) {
      announcement.textContent = `${row.label} scan requested; start is not reported by this host.`;
      return;
    }
    if (typeof response.scanId !== "string" || !response.scanId) throw new Error("Missing scan ID.");
    while (true) {
      const { state } = await apiJson(`/api/automation?scan=${encodeURIComponent(response.scanId)}`, { signal });
      if (state === "started") break;
      if (state !== "queued") throw new Error("Unexpected scan status.");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    setState("started", ICON_STARTED);
    announcement.textContent = `${row.label} scan started.`;
  } catch (error) {
    setState("failed", ICON_FAILED);
    announcement.textContent = `${row.label} scan start could not be confirmed.`;
    errorMessage.textContent = signal.aborted
      ? "Scan start timed out. Check the board before retrying."
      : `Scan start not confirmed: ${error.message}`;
    errorMessage.hidden = false;
  } finally {
    if (run.dataset.scanState !== "waiting") {
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
    setState("", ICON_RUN);
  }
}

function makePower(rowId, draft, readOnly, root, status) {
  const power = document.createElement("button");
  power.type = "button";
  power.className = "orbit-settings-icon automation-power";
  power.dataset.automation = rowId;
  power.innerHTML = ICON_POWER;
  power.addEventListener("click", () => {
    const on = power.dataset.enabled === "1";
    draft[rowId].paused = on;
    status.hidden = true;
    status.textContent = "";
    applyRowUi(root, draft, readOnly);
  });
  return power;
}

function render(root, state) {
  const readOnly = window.__SHELL_CONFIG__?.readOnly === true;
  const pop = settingsPopScrollRoot(root);
  const scrollTop = pop?.scrollTop ?? 0;
  if (root.contains(document.activeElement)) {
    document.activeElement.blur();
  }

  const baseline = cloneServices(state);
  const draft = cloneServices(state);
  session = { baseline, draft, root, readOnly };

  root.innerHTML = `
    <section class="automation-settings" aria-labelledby="automation-title">
      <h3 id="automation-title">Automation</h3>
      <div class="automation-rows"></div>
      <p class="settings-status" data-automation-status role="status" hidden></p>
    </section>`;

  const status = root.querySelector("[data-automation-status]");
  const list = root.querySelector(".automation-rows");

  // Auto Sesja — budget hero (variant C), old power button.
  const hero = document.createElement("article");
  hero.className = "automation-hero settings-row";
  hero.dataset.automationRow = "dispatch";

  const heroLabel = document.createElement("div");
  heroLabel.className = "automation-hero-label";
  heroLabel.textContent = "Auto Sesja";

  const power = makePower("dispatch", draft, readOnly, root, status);
  power.classList.add("automation-hero-power");

  const big = document.createElement("div");
  big.className = "automation-hero-big";

  const cap = document.createElement("input");
  cap.name = "dailyCap";
  cap.type = "number";
  cap.min = "1";
  cap.step = "1";
  cap.required = true;
  cap.inputMode = "numeric";
  cap.setAttribute("aria-label", "Daily agent launch limit");
  cap.addEventListener("input", () => {
    draft.dispatch.dailyCap = cap.valueAsNumber;
    status.hidden = true;
    status.textContent = "";
  });

  const steppers = document.createElement("div");
  steppers.className = "automation-cap-steppers";
  steppers.setAttribute("role", "group");
  steppers.setAttribute("aria-label", "Adjust daily limit");

  const bump = (delta) => {
    const cur = Number.isSafeInteger(draft.dispatch.dailyCap) ? draft.dispatch.dailyCap : 1;
    draft.dispatch.dailyCap = Math.max(1, cur + delta);
    cap.value = String(draft.dispatch.dailyCap);
    status.hidden = true;
    status.textContent = "";
  };

  const up = document.createElement("button");
  up.type = "button";
  up.className = "automation-cap-step";
  up.dataset.capStep = "1";
  up.setAttribute("aria-label", "Increase daily limit");
  up.innerHTML = ICON_CHEV_UP;
  up.addEventListener("click", () => bump(1));

  const down = document.createElement("button");
  down.type = "button";
  down.className = "automation-cap-step";
  down.dataset.capStep = "-1";
  down.setAttribute("aria-label", "Decrease daily limit");
  down.innerHTML = ICON_CHEV_DOWN;
  down.addEventListener("click", () => bump(-1));

  steppers.append(up, down);

  const of = document.createElement("span");
  of.className = "automation-hero-of";
  of.innerHTML = `/ day · <span data-usage-count></span> used`;

  big.append(cap, steppers, of);
  hero.append(heroLabel, power, big);
  list.append(hero);

  for (const row of MANUAL_ROWS) {
    const article = document.createElement("article");
    article.className = "automation-row settings-row";
    article.dataset.automationRow = row.id;

    const copy = document.createElement("div");
    copy.className = "automation-copy";
    const title = document.createElement("strong");
    title.textContent = row.label;
    copy.append(title);
    const announcement = document.createElement("span");
    announcement.className = "visually-hidden";
    announcement.setAttribute("role", "status");
    const errorMessage = document.createElement("p");
    errorMessage.className = "automation-error";
    errorMessage.dataset.scanError = "";
    errorMessage.hidden = true;
    copy.append(announcement, errorMessage);

    const ops = document.createElement("div");
    ops.className = "automation-ops";

    const run = document.createElement("button");
    run.type = "button";
    run.className = "orbit-settings-icon automation-run";
    run.dataset.automation = row.id;
    run.title = "Run once now (manual)";
    run.setAttribute("aria-label", `Run ${row.label} once now`);
    run.innerHTML = ICON_RUN;
    run.addEventListener("click", () => runScan(run, row, announcement, errorMessage));
    ops.append(run, makePower(row.id, draft, readOnly, root, status));

    article.append(copy, ops);
    list.append(article);
  }

  applyRowUi(root, draft, readOnly);
  restorePopScroll(pop, scrollTop);
}
