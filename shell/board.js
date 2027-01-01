/** LED board — Mine + Watch; cards from the board client (no URLs here). */

import {
  PHASE_TINT,
  boardActionSubmitBody,
  canAutoSubmitBoardAction,
  compareByAgentState,
  fieldIsActive,
  isWatchPhase,
  makeRequestId,
  sameOriginChatPath,
  visibleCardActions,
} from "./lib/board-contract.js";

export { boardActionSubmitBody, canAutoSubmitBoardAction };

const MINE_COLUMNS = [
  { id: "open", title: "OPEN", hint: "plan · clarify" },
  { id: "implement", title: "IMPLEMENT", hint: "code · draft PR" },
  { id: "verification", title: "VERIFY", hint: "self-review · CI" },
  { id: "pr-maintain", title: "MAINTAIN", hint: "comments · approvals" },
  { id: "merged", title: "MERGED", hint: "shipped" },
];

const WATCH_COLUMNS = [
  { id: "analysis", title: "ANALYSIS", hint: "not assigned · early look" },
  { id: "review", title: "REVIEW", hint: "reviewing for someone" },
];

const COLUMN_TINT = PHASE_TINT;
const MINE_IDS = new Set(MINE_COLUMNS.map((c) => c.id));
const WATCH_IDS = new Set(WATCH_COLUMNS.map((c) => c.id));

const boardEl = document.getElementById("board");
const cards = new Map(); // card.key -> record
let agents = [];
let notices = [];
let boardActions = [];
let reconciliation = { items: [], recent: [], tasks: [], error: null };
let reconcileMenuOpen = false;
let boardVisible = false;
let rafId = 0;
let selectedCardKey = null;
let boardUi = { status: "loading", error: null, stale: false };
let writesBlocked = false;
/** @type {Set<string>} */
const pendingActionKeys = new Set();
const busyControls = new WeakSet();

function providerKind(provider) {
  const p = String(provider ?? "").toLowerCase();
  if (p.includes("copilot")) return "copilot";
  if (p.includes("grok")) return "grok";
  if (p.includes("claude") || p.includes("anthropic")) return "claude";
  return "other";
}

function prBadge(prUrl, prState) {
  if (typeof prUrl !== "string" || !/^https?:\/\//i.test(prUrl)) return null;
  try {
    const url = new URL(prUrl);
    const number =
      url.pathname.match(/\/pull-requests\/(\d+)(?:\/|$)/)?.[1] ??
      url.pathname.match(/\/pull\/(\d+)(?:\/|$)/)?.[1];
    const label = number ? `#${number}` : "PR";
    return {
      label,
      state: prState != null ? String(prState) : null,
      url: url.href,
    };
  } catch {
    return null;
  }
}

function prStatusVisual(prState, gate) {
  const state = String(prState || "").toUpperCase();
  if (state === "MERGED") return "merged";
  if (state === "CLOSED" || state === "DECLINED") return "fail";
  if (!gate) {
    if (state === "OPEN") return "pass";
    return "unknown";
  }
  // Stale / unknown must never look current and passing.
  if (gate.stale || gate.status === "unknown") return "unknown";
  if (gate.status === "pass") return "pass";
  if (gate.status === "fail") return "fail";
  return "unknown";
}

/** Lucide/Cursor-style git-merge (stroke) — reads cleanly at chip size. */
const PR_MERGED_ICON = `<svg class="card-pr-merge-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/></svg>`;

function prGateIcon(gate, prState) {
  const visual = prStatusVisual(prState, gate);
  const reasons = (gate?.reasons ?? []).map((r) => String(r).trim()).filter(Boolean);
  const readyLabel =
    gate?.kind === "checks" ? "PR checks passed"
      : gate?.kind === "merge" ? "Ready to merge" : "Ready for review";
  const glyph =
    visual === "pass" ? "✓" : visual === "fail" ? "✗" : visual === "merged" ? "" : "·";

  let detail;
  if (visual === "merged") {
    detail = prState ? String(prState) : "Merged";
  } else if (visual === "pass") {
    detail = readyLabel;
  } else if (visual === "fail") {
    detail = reasons.length
      ? reasons.map((r) => `• ${r}`).join("\n")
      : String(prState || "Not ready");
  } else if (gate?.stale) {
    detail = reasons.length
      ? ["Stale checks", ...reasons.map((r) => `• ${r}`)].join("\n")
      : "Stale checks";
  } else {
    detail = reasons.length
      ? reasons.map((r) => `• ${r}`).join("\n")
      : "Checks unknown";
  }
  return {
    label: glyph,
    html: visual === "merged" ? PR_MERGED_ICON : null,
    visual,
    detail,
    kind: gate?.kind || "ready",
  };
}

function cardLabel(card) {
  const hideDefault =
    card.subtask === "default" && Number(card.task_subtask_count) === 1;
  return hideDefault ? String(card.task) : `${card.task}: ${card.subtask}`;
}

/** Where a mine-phase card sits: Mine, preview, or hidden. */
function mineLane(card, previewInMine = false) {
  if (!MINE_IDS.has(card.phase)) return null;
  if (card.assigned === true && card.retained !== true) return "mine";
  if (card.assigned === null || card.retained === true) return previewInMine ? "mine" : "preview";
  return null;
}

function firstToggle(actions) {
  return (actions ?? []).find((a) => a.kind === "toggle") ?? null;
}

function waitingReason(card) {
  if (card.hold) {
    return (
      (typeof card.hold === "object" && card.hold.reason) ||
      card.activity?.reason ||
      "HOLD"
    );
  }
  const state = card.activity?.state;
  if (state === "waiting" || state === "error" || state === "hold") {
    return card.activity?.reason || state;
  }
  return card.activity?.reason || null;
}

function cardToAgent(card, { readOnly = false, stale = false, previewInMine = false } = {}) {
  const state = card.activity?.state || "idle";
  const sinceMs = Date.parse(card.activity?.since ?? card.updatedAt ?? 0);
  const session =
    (card.sessions ?? []).find((s) => !s.ended) ?? card.sessions?.[0];
  const kind = card.kind || providerKind(session?.provider);
  const lane = WATCH_IDS.has(card.phase) ? "watch" : mineLane(card, previewInMine);
  const preview = lane === "preview";
  const actions = visibleCardActions(card, { readOnly, stale, previewInMine });
  const toggle = firstToggle(actions);
  // Exact host-declared toggle state — never HOLD text, Resume label, or activity.
  const switchOn = toggle ? toggle.state !== false : true;
  const column = card.phase;
  return {
    key: card.key,
    task: card.task,
    name: card.task,
    id: card.key,
    kind,
    state,
    detail: String(card.title ?? "").slice(0, 40),
    since: Number.isFinite(sinceMs) ? sinceMs / 1000 : Date.now() / 1000,
    column,
    column_tint: COLUMN_TINT[column] ?? null,
    holdNext: toggle ? !switchOn : false,
    switchOn,
    phase: card.phase,
    assigned:
      card.assigned === true ? true : card.assigned === false ? false : null,
    retained: card.retained === true,
    lane,
    preview,
    watch: isWatchPhase(card.phase),
    project: card.project || "—",
    repo: card.repository || card.project || "—",
    subtask: cardLabel(card),
    issueUrl: typeof card.jira_url === "string" ? card.jira_url : null,
    pr: prBadge(card.pr, card.prState),
    prGate: card.prGate,
    chatUrl: card.chatUrl,
    sessionHealth: card.sessionHealth,
    recoveryAttention: card.recoveryAttention,
    reason: waitingReason(card),
    actions,
    toggle,
    demo: Boolean(card.demo),
  };
}

function actionPendingKey(scope, id) {
  return `${scope}:${id}`;
}

function setBusy(el, busy) {
  if (!el) return;
  if (busy) {
    busyControls.add(el);
    el.disabled = true;
    el.setAttribute("aria-busy", "true");
  } else {
    busyControls.delete(el);
    el.removeAttribute("aria-busy");
    if (!el.dataset.forceDisabled) el.disabled = false;
  }
}

function showBoardDialog({
  title,
  message,
  details,
  fields,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  onConfirm,
  initialErrors,
  column = null,
}) {
  return new Promise((resolve) => {
    const existing = document.getElementById("board-action-dialog");
    existing?.remove();

    const backdrop = document.createElement("div");
    backdrop.id = "board-action-dialog";
    backdrop.className = "board-dialog-backdrop";
    backdrop.setAttribute("role", "presentation");

    const dialog = document.createElement("div");
    dialog.className = "board-dialog";
    if (column) dialog.dataset.column = column;
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "board-dialog-title");

    const h = document.createElement("h2");
    h.id = "board-dialog-title";
    h.textContent = title || "Confirm";
    dialog.appendChild(h);

    if (message) {
      const p = document.createElement("p");
      p.className = "board-dialog-message";
      p.textContent = message;
      dialog.appendChild(p);
    }
    if (details) {
      const pre = document.createElement("pre");
      pre.className = "board-dialog-details";
      pre.textContent = details;
      dialog.appendChild(pre);
    }

    const fieldValues = {};
    const fieldErrors = document.createElement("p");
    fieldErrors.className = "board-dialog-error";
    fieldErrors.hidden = true;
    if (initialErrors) {
      fieldErrors.hidden = false;
      fieldErrors.textContent =
        typeof initialErrors === "string"
          ? initialErrors
          : Object.values(initialErrors).join("; ");
    }

    let requestId = null;
    let lastFieldsSig = null;
    /** @type {Map<string, HTMLElement>} */
    const fieldRows = new Map();
    /** @type {Map<string, HTMLElement>} */
    const fieldInputs = new Map();

    const bumpRequestId = () => {
      const active = {};
      for (const field of fields || []) {
        if (!fieldIsActive(field, fieldValues)) continue;
        active[field.name] = fieldValues[field.name] ?? "";
      }
      const sig = JSON.stringify(active);
      if (requestId == null || sig !== lastFieldsSig) {
        requestId = makeRequestId();
        lastFieldsSig = sig;
      }
      return requestId;
    };

    const syncFieldVisibility = () => {
      for (const field of fields || []) {
        const row = fieldRows.get(field.name);
        if (!row) continue;
        const active = fieldIsActive(field, fieldValues);
        row.hidden = !active;
        const input = fieldInputs.get(field.name);
        if (input) input.disabled = !active;
      }
    };

    const markEdited = (name, value) => {
      fieldValues[name] = value;
      fieldErrors.hidden = true;
      lastFieldsSig = null;
      syncFieldVisibility();
    };

    if (Array.isArray(fields) && fields.length) {
      const form = document.createElement("form");
      form.className = "board-dialog-form";
      form.addEventListener("submit", (e) => e.preventDefault());

      const whenDrivers = new Set();
      for (const field of fields) {
        if (!field.when) continue;
        for (const key of Object.keys(field.when)) whenDrivers.add(key);
      }

      for (const field of fields) {
        const label = document.createElement("label");
        label.className = "board-dialog-field";
        label.dataset.field = field.name;
        const caption = document.createElement("span");
        caption.textContent = field.label || field.name;
        label.appendChild(caption);

        let input;
        const useSegments =
          field.type === "select" &&
          whenDrivers.has(field.name) &&
          (field.options?.length ?? 0) > 0 &&
          (field.options?.length ?? 0) <= 4;

        if (useSegments) {
          const switcher = document.createElement("div");
          switcher.className = "board-dialog-kind";
          switcher.setAttribute("role", "group");
          switcher.setAttribute("aria-label", field.label || field.name);
          const initial =
            field.value != null &&
            field.options.some((o) => o.id === String(field.value))
              ? String(field.value)
              : field.options[0].id;
          fieldValues[field.name] = initial;
          for (const opt of field.options) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "board-dialog-kind-btn";
            btn.dataset.value = opt.id;
            btn.textContent = opt.label;
            btn.setAttribute("aria-pressed", String(opt.id === initial));
            btn.addEventListener("click", () => {
              for (const peer of switcher.querySelectorAll("[data-value]")) {
                peer.setAttribute(
                  "aria-pressed",
                  String(peer.dataset.value === opt.id),
                );
              }
              markEdited(field.name, opt.id);
            });
            switcher.appendChild(btn);
          }
          label.appendChild(switcher);
          fieldRows.set(field.name, label);
          form.appendChild(label);
          continue;
        }

        if (field.type === "select") {
          input = document.createElement("select");
          input.name = field.name;
          for (const opt of field.options ?? []) {
            const o = document.createElement("option");
            o.value = opt.id;
            o.textContent = opt.label;
            input.appendChild(o);
          }
        } else if (field.type === "textarea") {
          input = document.createElement("textarea");
          input.name = field.name;
          input.rows = 4;
        } else {
          input = document.createElement("input");
          input.type = "text";
          input.name = field.name;
        }
        if (field.required) input.required = true;
        if (field.value != null) input.value = field.value;
        else if (field.type === "select" && field.options?.[0]) {
          input.value = field.options[0].id;
        }
        input.addEventListener("input", () => markEdited(field.name, input.value));
        input.addEventListener("change", () => markEdited(field.name, input.value));
        fieldValues[field.name] = input.value ?? "";
        label.appendChild(input);
        fieldRows.set(field.name, label);
        fieldInputs.set(field.name, input);
        form.appendChild(label);
      }
      syncFieldVisibility();
      dialog.appendChild(form);
      dialog.appendChild(fieldErrors);
    }

    const actions = document.createElement("div");
    actions.className = "board-dialog-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "board-dialog-cancel";
    cancel.textContent = cancelLabel;
    const ok = document.createElement("button");
    ok.type = "button";
    ok.className = "board-dialog-confirm";
    ok.textContent = confirmLabel;

    const finish = (value) => {
      backdrop.remove();
      resolve(value);
    };

    const activePayload = () => {
      const payload = {};
      for (const field of fields || []) {
        if (!fieldIsActive(field, fieldValues)) continue;
        payload[field.name] = fieldValues[field.name] ?? "";
      }
      return payload;
    };

    cancel.addEventListener("click", () => finish(null));
    ok.addEventListener("click", async () => {
      if (Array.isArray(fields) && fields.length) {
        for (const field of fields) {
          if (!fieldIsActive(field, fieldValues)) continue;
          if (field.required && !String(fieldValues[field.name] ?? "").trim()) {
            fieldErrors.hidden = false;
            fieldErrors.textContent = `${field.label || field.name} is required`;
            fieldInputs.get(field.name)?.focus();
            return;
          }
        }
      }
      if (typeof onConfirm === "function") {
        ok.disabled = true;
        cancel.disabled = true;
        try {
          const payload =
            Array.isArray(fields) && fields.length ? activePayload() : true;
          const result = await onConfirm(payload, {
            requestId: bumpRequestId(),
            keepRequestId: () => requestId,
          });
          if (result?.ok) {
            finish(result);
            return;
          }
          const err = result?.error;
          fieldErrors.hidden = false;
          if (err?.fields && typeof err.fields === "object") {
            fieldErrors.textContent = Object.values(err.fields).join("; ");
          } else {
            fieldErrors.textContent = err?.message || "Action failed";
          }
        } finally {
          ok.disabled = false;
          cancel.disabled = false;
        }
        return;
      }
      if (Array.isArray(fields) && fields.length) {
        finish({ fields: activePayload(), requestId: bumpRequestId() });
        return;
      }
      finish(true);
    });

    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) finish(null);
    });

    actions.append(cancel, ok);
    dialog.appendChild(actions);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    const first =
      dialog.querySelector(
        ".board-dialog-field:not([hidden]) input:not([disabled]), .board-dialog-field:not([hidden]) textarea:not([disabled]), .board-dialog-kind-btn[aria-pressed='true'], button",
      ) || ok;
    first.focus();
  });
}

export function presentBoardConfirm(message) {
  return showBoardDialog({
    title: "Confirm",
    message,
    confirmLabel: "Confirm",
    cancelLabel: "Cancel",
  }).then((v) => Boolean(v));
}

export function presentBoardPreview(preview) {
  return showBoardDialog({
    title: "Preview",
    message: preview?.summary || "Confirm this action?",
    details: preview?.details || null,
    confirmLabel: "Execute",
    cancelLabel: "Cancel",
  }).then((v) => Boolean(v));
}

export function presentBoardForm(action, { onConfirm, initialErrors } = {}) {
  return showBoardDialog({
    title: action.label || action.id,
    message: action.reason || null,
    fields: action.fields || [],
    confirmLabel: action.label || "Submit",
    cancelLabel: "Cancel",
    onConfirm,
    initialErrors,
    column: action.column || null,
  });
}

function boardActionForColumn(columnId) {
  if (writesBlocked) return null;
  return (
    boardActions.find(
      (a) => a.column === columnId && a.enabled !== false,
    ) || null
  );
}

function emitBoardFormAction(action, control, { autoSubmit = false } = {}) {
  const pendingKey = actionPendingKey("board", action.id);
  if (pendingActionKeys.has(pendingKey) || writesBlocked) return;
  window.dispatchEvent(
    new CustomEvent("jarvis:board-form-action", {
      detail: { actionId: action.id, action, control, autoSubmit },
    }),
  );
}

function actionWithFieldValues(action, values) {
  if (!values || !Object.keys(values).length) return action;
  return {
    ...action,
    fields: (action.fields || []).map((field) =>
      values[field.name] != null
        ? { ...field, value: String(values[field.name]) }
        : field,
    ),
  };
}

function intakePrefill(action, raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  const phase = action.column;
  const isUrl = /^https?:\/\//i.test(text);
  if (isUrl) return { kind: "url", url: text };
  if (phase === "analysis" && /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(text)) {
    return { kind: "jira", jira: text.toUpperCase() };
  }
  if (phase === "review") {
    const m = text.match(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)[#\s]+(\d+)$/);
    if (m) return { kind: "pr", repo: m[1], pr: m[2] };
    if (/^\d+$/.test(text)) return { kind: "pr", pr: text };
  }
  return { kind: "url", url: text };
}

function buildWatchAddControl(action, { empty }) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = empty ? "watch-add-zone" : "watch-add-chip";
  btn.dataset.boardAction = action.id;
  btn.tabIndex = 0;
  const phase = action.column || "";
  if (empty) {
    btn.innerHTML = `<span class="watch-add-title">+ Add ${phase}</span><span class="watch-add-hint">click, drop or paste</span>`;
  } else {
    btn.textContent = `+ Another ${phase}`;
  }
  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    emitBoardFormAction(action, btn);
  });

  const openFromText = (raw, event) => {
    const values = intakePrefill(action, raw);
    if (!values) return false;
    event?.preventDefault?.();
    event?.stopPropagation?.();
    const next = actionWithFieldValues(action, values);
    emitBoardFormAction(next, btn, {
      autoSubmit: canAutoSubmitBoardAction(next),
    });
    return true;
  };

  btn.addEventListener("dragenter", (event) => {
    event.preventDefault();
    btn.classList.add("drag");
  });
  btn.addEventListener("dragover", (event) => {
    event.preventDefault();
    btn.classList.add("drag");
  });
  btn.addEventListener("dragleave", (event) => {
    if (btn.contains(event.relatedTarget)) return;
    btn.classList.remove("drag");
  });
  btn.addEventListener("drop", (event) => {
    btn.classList.remove("drag");
    const uri =
      event.dataTransfer?.getData("text/uri-list") ||
      event.dataTransfer?.getData("text/plain") ||
      "";
    if (!openFromText(uri, event)) {
      event.preventDefault();
      emitBoardFormAction(action, btn);
    }
  });
  // Buttons often don't receive `paste`; handle Ctrl/Cmd+V explicitly too.
  btn.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text/plain") || "";
    openFromText(text, event);
  });
  btn.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    if (String(event.key || "").toLowerCase() !== "v") return;
    if (!navigator.clipboard?.readText) return;
    event.preventDefault();
    event.stopPropagation();
    navigator.clipboard
      .readText()
      .then((text) => {
        if (!openFromText(text, event)) emitBoardFormAction(action, btn);
      })
      .catch(() => {
        emitBoardFormAction(action, btn);
      });
  });
  return btn;
}

function emitCardAction(cardKey, action, control) {
  const pendingKey = actionPendingKey(cardKey, action.id);
  if (pendingActionKeys.has(pendingKey) || writesBlocked) return;
  window.dispatchEvent(
    new CustomEvent("jarvis:card-action", {
      detail: {
        cardKey,
        actionId: action.id,
        action,
        control,
      },
    }),
  );
}

function isWatchRemoveAction(act) {
  if (!act || act.kind === "toggle") return false;
  const id = String(act.id || "").toLowerCase();
  const label = String(act.label || "").toLowerCase();
  return id.includes("remove") || label === "remove";
}

function syncCardChrome(rec) {
  const a = rec.agent;
  if (rec.projectEl) rec.projectEl.textContent = a.project || "—";
  if (rec.repoEl) rec.repoEl.textContent = a.repo || "—";
  if (rec.attentionEl) {
    const reasons = (a.recoveryAttention ?? []).map((item) => item.reason);
    rec.attentionEl.hidden = !reasons.length;
    rec.attentionEl.title = reasons.join("\n");
    rec.attentionEl.setAttribute("aria-label", `Conversation needs attention: ${reasons.join("; ")}`);
  }
  if (rec.subtaskEl) {
    const label = a.subtask || a.task;
    rec.subtaskEl.textContent = label;
    rec.subtaskEl.title = label;
    if (a.issueUrl) {
      rec.subtaskEl.href = a.issueUrl;
      rec.subtaskEl.target = "_blank";
      rec.subtaskEl.rel = "noopener noreferrer";
    } else {
      rec.subtaskEl.removeAttribute("href");
      rec.subtaskEl.removeAttribute("target");
    }
  }

  // Reason / health / retained / unverified copy stays off the card chrome
  // so every card keeps the same height (robot + outline carry state).
  if (rec.reasonEl) {
    rec.reasonEl.hidden = true;
    rec.reasonEl.textContent = "";
  }
  if (rec.healthEl) {
    rec.healthEl.hidden = true;
    rec.healthEl.textContent = "";
    delete rec.healthEl.dataset.health;
  }

  if (rec.gateBtn || rec.badgeLink) {
    const pr = a.pr;
    const gate = pr ? prGateIcon(a.prGate, pr.state) : null;
    if (rec.badgeLink) {
      rec.badgeLink.hidden = !pr;
      if (pr) {
        rec.badgeLink.textContent = pr.label;
        const tip = [pr.label, pr.state].filter(Boolean).join(" · ");
        rec.badgeLink.title = pr.url ? `Open PR ${tip}` : tip;
        if (pr.url) {
          rec.badgeLink.href = pr.url;
          rec.badgeLink.target = "_blank";
          rec.badgeLink.rel = "noopener noreferrer";
        } else {
          rec.badgeLink.removeAttribute("href");
          rec.badgeLink.removeAttribute("target");
        }
      }
    }
    if (rec.gateBtn) {
      if (pr && gate) {
        rec.gateBtn.hidden = false;
        if (gate.html) rec.gateBtn.innerHTML = gate.html;
        else rec.gateBtn.textContent = gate.label;
        rec.gateBtn.dataset.status = gate.visual;
        rec.gateBtn.dataset.kind = gate.kind;
        rec.gateBtn.title = gate.detail;
        rec.gateBtn.setAttribute("aria-label", gate.detail);
        rec.gateBtn.classList.toggle("pass", gate.visual === "pass");
        rec.gateBtn.classList.toggle("fail", gate.visual === "fail");
        rec.gateBtn.classList.toggle("merged", gate.visual === "merged");
        rec.gateBtn.classList.toggle("unknown", gate.visual === "unknown");
      } else {
        rec.gateBtn.hidden = true;
      }
    }
  }

  if (rec.unverifiedEl) {
    rec.unverifiedEl.hidden = true;
    rec.unverifiedEl.textContent = "";
  }
  rec.wrap.classList.toggle("preview", Boolean(a.preview));
  rec.wrap.classList.toggle("retained", Boolean(a.retained));

  const toggle = a.toggle;
  const btn = rec.toggleBtn;
  if (btn) {
    const pending = pendingActionKeys.has(actionPendingKey(a.key, toggle?.id));
    if (!toggle || writesBlocked) {
      btn.hidden = true;
      btn.disabled = true;
      btn.dataset.forceDisabled = "1";
      rec.wrap.classList.toggle("paused", false);
      btn.classList.remove("on", "off", "unavailable", "pending");
    } else {
      btn.hidden = false;
      delete btn.dataset.forceDisabled;
      const unavailable = !toggle.enabled;
      const on = a.switchOn !== false;
      btn.disabled = unavailable || pending || busyControls.has(btn);
      btn.classList.toggle("on", on && !unavailable);
      btn.classList.toggle("off", !on && !unavailable);
      btn.classList.toggle("unavailable", unavailable);
      btn.classList.toggle("pending", pending);
      btn.setAttribute("aria-checked", String(on));
      btn.setAttribute("aria-busy", pending ? "true" : "false");
      const label = unavailable
        ? toggle.reason || "Unavailable"
        : pending
          ? "Pending"
          : on
            ? toggle.label || "On"
            : toggle.label || "Off";
      btn.setAttribute("aria-label", label);
      btn.title = label;
      rec.wrap.classList.toggle("paused", !on);
    }
  }

  if (rec.actionsEl) {
    rec.actionsEl.replaceChildren();
    // No foot action buttons — Watch remove is the hover × on the card.
  }

  if (rec.removeBtn) {
    const removeAct = (a.actions ?? []).find(isWatchRemoveAction) ?? null;
    const pending = removeAct
      ? pendingActionKeys.has(actionPendingKey(a.key, removeAct.id))
      : false;
    const show = Boolean(a.watch && removeAct && !writesBlocked);
    rec.removeBtn.hidden = !show;
    if (show) {
      rec.removeBtn.disabled = !removeAct.enabled || pending;
      rec.removeBtn.title = pending
        ? "Pending"
        : removeAct.enabled
          ? removeAct.label || "Remove"
          : removeAct.reason || "Action unavailable";
      rec.removeBtn.setAttribute(
        "aria-label",
        removeAct.label || "Remove from Watch",
      );
      if (pending) rec.removeBtn.setAttribute("aria-busy", "true");
      else rec.removeBtn.removeAttribute("aria-busy");
      rec.removeBtn.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        emitCardAction(a.key, removeAct, rec.removeBtn);
      };
    } else {
      rec.removeBtn.onclick = null;
    }
  }

  const chatEnabled = window.__SHELL_FEATURES__?.chat !== false;
  const handoff = sameOriginChatPath(a.chatUrl);
  const canOpen = Boolean(handoff) || chatEnabled;
  rec.el.classList.toggle("card-inert", !canOpen);
  if (canOpen) {
    rec.el.setAttribute("role", "button");
    rec.el.tabIndex = 0;
    rec.el.setAttribute(
      "aria-label",
      handoff
        ? `Open conversation for ${a.task}`
        : `Open ${a.task} in chat`,
    );
  } else {
    rec.el.removeAttribute("role");
    rec.el.tabIndex = -1;
    rec.el.setAttribute("aria-label", a.task);
  }

  rec.wrap.classList.toggle("on", a.key === selectedCardKey);
}

function ensureCard(agent) {
  const key = agent.key;
  let rec = cards.get(key);
  if (rec) {
    rec.agent = agent;
    rec.column = agent.column;
    syncCardChrome(rec);
    return rec;
  }

  const wrap = document.createElement("div");
  wrap.className = "card-wrap";
  wrap.dataset.card = key;
  wrap.dataset.task = agent.task;

  const el = document.createElement("article");
  el.className = "card";
  el.tabIndex = 0;
  el.setAttribute("role", "button");
  el.setAttribute("aria-label", `Open ${agent.task} in chat`);
  el.innerHTML = `
    <button type="button" class="card-watch-remove" hidden aria-label="Remove from Watch">×</button>
    <header class="card-meta-head">
      <span class="card-project"></span>
      <span class="card-repo"></span>
      <span class="card-attention" role="img" hidden>⚠︎</span>
    </header>
    <a class="card-subtask"></a>
    <p class="card-unverified" hidden></p>
    <p class="card-reason" hidden></p>
    <p class="card-health" hidden></p>
    <div class="card-stage">
      <canvas class="agent-canvas" width="200" height="190"></canvas>
    </div>
    <div class="card-foot">
      <div class="card-status-row">
        <div class="card-pr-gate-slot">
          <button type="button" class="card-pr-gate" hidden></button>
        </div>
        <canvas class="agent-status" width="144" height="21"></canvas>
        <div class="card-pr-num-slot">
          <a class="card-badge-link" hidden></a>
        </div>
      </div>
      <div class="card-actions"></div>
    </div>`;

  const openCard = () => {
    const current = cards.get(key)?.agent;
    if (!current) return;
    const handoff = sameOriginChatPath(current.chatUrl);
    const chatEnabled = window.__SHELL_FEATURES__?.chat !== false;
    if (!handoff && !chatEnabled) return;
    window.dispatchEvent(
      new CustomEvent("jarvis:select-card", {
        detail: {
          cardKey: current.key,
          openPipeline: true,
          chatUrl: handoff,
        },
      }),
    );
  };
  el.addEventListener("click", (event) => {
    if (event.target.closest("a, button, label, .card-pr-gate")) return;
    openCard();
  });
  el.addEventListener("keydown", (event) => {
    if (event.target !== el) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openCard();
    }
  });

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "card-pause off";
  toggleBtn.setAttribute("role", "switch");
  toggleBtn.setAttribute("aria-label", "Toggle");
  toggleBtn.innerHTML = `<span class="card-pause-track" aria-hidden="true"><span class="card-pause-knob"></span></span>`;
  toggleBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const current = cards.get(key)?.agent;
    if (!current?.toggle) return;
    emitCardAction(key, current.toggle, toggleBtn);
  });
  toggleBtn.addEventListener("keydown", (event) => {
    event.stopPropagation();
  });

  const badgeLink = el.querySelector(".card-badge-link");
  const gateBtn = el.querySelector(".card-pr-gate");
  gateBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const detail = gateBtn.getAttribute("aria-label") || gateBtn.title;
    if (detail) window.alert(detail);
  });
  gateBtn.addEventListener("keydown", (event) => {
    event.stopPropagation();
  });
  badgeLink.addEventListener("click", (event) => {
    event.stopPropagation();
  });
  badgeLink.addEventListener("keydown", (event) => {
    event.stopPropagation();
  });

  const removeBtn = el.querySelector(".card-watch-remove");
  removeBtn.addEventListener("keydown", (event) => {
    event.stopPropagation();
  });

  el.querySelector(".card-stage").appendChild(toggleBtn);
  wrap.appendChild(el);
  rec = {
    wrap,
    el,
    toggleBtn,
    removeBtn,
    actionsEl: el.querySelector(".card-actions"),
    canvas: el.querySelector(".agent-canvas"),
    statusCanvas: el.querySelector(".agent-status"),
    projectEl: el.querySelector(".card-project"),
    repoEl: el.querySelector(".card-repo"),
    attentionEl: el.querySelector(".card-attention"),
    subtaskEl: el.querySelector(".card-subtask"),
    unverifiedEl: el.querySelector(".card-unverified"),
    reasonEl: el.querySelector(".card-reason"),
    healthEl: el.querySelector(".card-health"),
    badgeLink,
    gateBtn,
    agent,
    column: agent.column,
  };
  cards.set(key, rec);
  syncCardChrome(rec);
  return rec;
}

function buildColumn(col, list) {
  const colEl = document.createElement("section");
  colEl.className = "column";
  colEl.dataset.column = col.id;

  const head = document.createElement("div");
  head.className = "column-head";
  head.innerHTML = `<p class="title"></p><p class="hint"></p><p class="count"></p>`;
  const tint = PHASE_TINT[col.id] ?? "";
  head.querySelector(".title").textContent = col.title;
  if (tint) head.querySelector(".title").style.color = tint;
  head.querySelector(".hint").textContent = col.hint;
  head.querySelector(".count").textContent =
    list.length === 1 ? "1 task" : `${list.length} tasks`;
  if (tint) {
    head.querySelector(".count").style.color = tint;
    head.style.borderBottomColor = tint;
  }

  const stack = document.createElement("div");
  stack.className = "column-stack";
  const watchAdd = WATCH_IDS.has(col.id) ? boardActionForColumn(col.id) : null;
  if (!list.length) {
    if (watchAdd) {
      stack.appendChild(buildWatchAddControl(watchAdd, { empty: true }));
    } else {
      const empty = document.createElement("p");
      empty.className = "empty-col";
      empty.textContent = "No tasks";
      stack.appendChild(empty);
    }
  } else {
    for (const a of list) stack.appendChild(ensureCard(a).wrap);
    if (watchAdd) {
      stack.appendChild(buildWatchAddControl(watchAdd, { empty: false }));
    }
  }
  colEl.appendChild(head);
  colEl.appendChild(stack);
  return colEl;
}

const RECONCILE_ACTION = "reconcile";
const RECONCILE_STATE_LABEL = {
  decision: "Waiting for decision",
  data: "Waiting for data",
  error: "Reconciliation error",
  running: "Checking consistency",
};
const RECONCILE_OUTCOME_LABEL = {
  "in-sync": "In sync",
  applied: "Applied",
};

function reconcileAction() {
  if (writesBlocked) return null;
  return (
    boardActions.find((a) => a.id === RECONCILE_ACTION && a.enabled !== false) ||
    null
  );
}

function openReconcileChat(item) {
  const chatUrl = sameOriginChatPath(item.chatUrl);
  window.dispatchEvent(
    new CustomEvent("jarvis:select-card", {
      detail: { cardKey: item.key, openPipeline: true, chatUrl },
    }),
  );
}

function reconcileButton(label, className, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.textContent = label;
  btn.addEventListener("click", onClick);
  return btn;
}

function reconcileRecheck(item) {
  const action = reconcileAction();
  if (!action || !(action.fields || []).length) return null;
  const btn = reconcileButton("Check again", "board-reconcile-btn", () =>
    emitBoardFormAction(actionWithFieldValues(action, { task: item.task }), btn, {
      autoSubmit: true,
    }),
  );
  btn.disabled = pendingActionKeys.has(actionPendingKey("board", action.id));
  return btn;
}

function reconcileRow(item, { finished = false } = {}) {
  const row = document.createElement(finished ? "li" : "div");
  row.className = "board-reconcile-item";
  const status = finished ? "done" : item.state;
  row.dataset.status = status;
  const task = document.createElement("span");
  task.className = "board-reconcile-task";
  task.textContent = item.task;
  const badge = document.createElement("span");
  badge.className = "board-reconcile-status";
  badge.dataset.status = status;
  badge.textContent = finished
    ? RECONCILE_OUTCOME_LABEL[item.outcome] || "Finished"
    : RECONCILE_STATE_LABEL[item.state];
  const reason = document.createElement("span");
  reason.className = "board-reconcile-reason";
  reason.textContent = item.reason || "";
  reason.title = item.reason || "";
  const tools = document.createElement("span");
  tools.className = "board-reconcile-tools";
  const chatEnabled = window.__SHELL_FEATURES__?.chat !== false;
  if (chatEnabled || item.chatUrl) {
    const primary = !finished && item.state === "decision";
    tools.appendChild(
      reconcileButton(
        primary ? "Open question" : "Open chat",
        primary ? "board-reconcile-btn is-primary" : "board-reconcile-btn",
        () => openReconcileChat(item),
      ),
    );
  }
  // A live question must be answered in chat; a finished turn can be replaced by a fresh check.
  const settledDecision = item.state === "decision" && !item.question;
  if (finished || settledDecision || item.state === "data" || item.state === "error") {
    const recheck = reconcileRecheck(item);
    if (recheck) tools.appendChild(recheck);
  }
  row.append(task, badge, reason, tools);
  return row;
}

function buildReconcileMenu() {
  const action = reconcileAction();
  const { items, recent, error } = reconciliation;
  if (!action && !items.length && !recent.length && !error) return null;
  const menu = document.createElement("details");
  menu.className = "board-reconcile-menu";
  menu.open = reconcileMenuOpen;
  menu.addEventListener("toggle", () => {
    reconcileMenuOpen = menu.open;
  });
  const summary = document.createElement("summary");
  summary.className = "board-reconcile-summary";
  summary.textContent = "Reconciliation";
  const waiting = items.filter((i) => i.state === "decision").length;
  const failed = items.filter((i) => i.state === "error").length;
  if (waiting || failed) {
    const counter = document.createElement("span");
    counter.className = "board-reconcile-counter";
    counter.dataset.status = waiting ? "decision" : "error";
    counter.textContent = String(waiting || failed);
    counter.setAttribute(
      "aria-label",
      waiting ? `${waiting} waiting for decision` : `${failed} with reconciliation error`,
    );
    summary.appendChild(counter);
  }
  const pop = document.createElement("div");
  pop.className = "board-reconcile-popover";
  if (action) {
    const start = reconcileButton(
      action.label || "Check consistency",
      "board-reconcile-btn is-primary",
      () => {
        menu.open = false;
        reconcileMenuOpen = false;
        emitBoardFormAction(action, start);
      },
    );
    start.disabled = pendingActionKeys.has(actionPendingKey("board", action.id));
    const hint = document.createElement("p");
    hint.className = "board-reconcile-hint";
    hint.textContent =
      "Compares Jira, Brain, and PRs with the board. Asks before changing anything.";
    pop.append(start, hint);
  }
  if (error) {
    const err = document.createElement("p");
    err.className = "board-reconcile-error";
    err.setAttribute("role", "alert");
    err.textContent = error;
    pop.appendChild(err);
  }
  const heading = document.createElement("p");
  heading.className = "board-reconcile-heading";
  heading.textContent = "Recent checks";
  pop.appendChild(heading);
  if (recent.length) {
    const list = document.createElement("ul");
    list.className = "board-reconcile-list";
    for (const item of recent) list.appendChild(reconcileRow(item, { finished: true }));
    pop.appendChild(list);
  } else {
    const empty = document.createElement("p");
    empty.className = "board-reconcile-empty";
    empty.textContent = "No finished checks";
    pop.appendChild(empty);
  }
  menu.append(summary, pop);
  return menu;
}

function buildReconcileStrip() {
  if (!reconciliation.items.length) return null;
  const strip = document.createElement("section");
  strip.className = "board-reconcile-strip";
  strip.setAttribute("aria-label", "Task reconciliation");
  for (const item of reconciliation.items) strip.appendChild(reconcileRow(item));
  return strip;
}

function buildLane({ id, title, columns, byCol }) {
  const lane = document.createElement("section");
  lane.className = `board-lane board-lane-${id}`;
  lane.dataset.lane = id;

  const label = document.createElement("header");
  label.className = "board-lane-head";
  label.innerHTML = `<p class="board-lane-title"></p>`;
  label.querySelector(".board-lane-title").textContent = title;
  const strip = id === "mine" ? buildReconcileStrip() : null;
  if (id === "mine") {
    const menu = buildReconcileMenu();
    if (menu) label.appendChild(menu);
  }

  const grid = document.createElement("div");
  grid.className = "board-lane-columns";
  grid.style.setProperty("--lane-cols", String(columns.length));
  for (const col of columns) {
    grid.appendChild(buildColumn(col, byCol[col.id] || []));
  }

  lane.appendChild(label);
  if (strip) lane.appendChild(strip);
  lane.appendChild(grid);
  return lane;
}

function statusBanner() {
  const el = document.createElement("div");
  el.className = "board-status";
  el.setAttribute("role", "status");
  if (boardUi.status === "loading" && !agents.length) {
    el.textContent = "Loading board…";
    return el;
  }
  if (boardUi.status === "empty") {
    el.textContent = "No cards from the board source.";
    return el;
  }
  if (boardUi.stale) {
    el.classList.add("error", "stale");
    const msg = boardUi.error?.message || "Board refresh failed";
    el.innerHTML = "";
    const text = document.createElement("span");
    text.textContent = `Stale snapshot — ${msg}`;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "board-retry";
    retry.textContent = "Retry";
    retry.addEventListener("click", () => {
      window.dispatchEvent(new CustomEvent("jarvis:board-retry"));
    });
    el.append(text, retry);
    return el;
  }
  if (boardUi.status === "error") {
    el.classList.add("error");
    const msg = boardUi.error?.message || "Board unavailable";
    el.innerHTML = "";
    const text = document.createElement("span");
    text.textContent = msg;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "board-retry";
    retry.textContent = "Retry";
    retry.addEventListener("click", () => {
      window.dispatchEvent(new CustomEvent("jarvis:board-retry"));
    });
    el.append(text, retry);
    return el;
  }
  return null;
}

function laneByCol(laneId, columns) {
  const byCol = Object.fromEntries(columns.map((c) => [c.id, []]));
  for (const a of agents) {
    if (a.lane !== laneId) continue;
    if (!byCol[a.column]) byCol[a.column] = [];
    byCol[a.column].push(a);
  }
  for (const id of Object.keys(byCol)) {
    byCol[id].sort(compareByAgentState);
  }
  return byCol;
}

function renderBoardDom() {
  if (!boardEl) return;
  const scrollTop = boardEl.scrollTop;
  const scrollLeft = boardEl.scrollLeft;
  const mineByCol = laneByCol("mine", MINE_COLUMNS);
  const previewByCol = laneByCol("preview", MINE_COLUMNS);
  const watchByCol = laneByCol("watch", WATCH_COLUMNS);
  const hasPreview = agents.some((a) => a.lane === "preview");

  const frag = document.createDocumentFragment();
  const banner = statusBanner();
  if (banner) frag.appendChild(banner);
  // Host notices / boardActions stay in the payload for hosts that need them,
  // but the Run board chrome no longer renders those top bars (ops live in Settings).

  // Inner row grows with lane content so the mine↔watch split stretches the full
  // board height (not just the scrollport) while keeping the current min length.
  const body = document.createElement("div");
  body.className = "board-body";

  body.appendChild(
    buildLane({
      id: "mine",
      title: "MINE",
      columns: MINE_COLUMNS,
      byCol: mineByCol,
    }),
  );

  if (hasPreview) {
    const previewSplit = document.createElement("div");
    previewSplit.className = "board-split";
    previewSplit.setAttribute("aria-hidden", "true");
    body.appendChild(previewSplit);
    body.appendChild(
      buildLane({
        id: "preview",
        title: "PREVIEW",
        columns: MINE_COLUMNS,
        byCol: previewByCol,
      }),
    );
  }

  const split = document.createElement("div");
  split.className = "board-split";
  split.setAttribute("aria-hidden", "true");
  body.appendChild(split);

  body.appendChild(
    buildLane({
      id: "watch",
      title: "WATCH",
      columns: WATCH_COLUMNS,
      byCol: watchByCol,
    }),
  );

  frag.appendChild(body);
  boardEl.replaceChildren(frag);
  boardEl.scrollTop = scrollTop;
  boardEl.scrollLeft = scrollLeft;
  boardEl.classList.toggle("board-stale", boardUi.stale);
  boardEl.classList.toggle("board-readonly", writesBlocked && !boardUi.stale);

  const keep = new Set(agents.map((a) => a.key));
  for (const key of [...cards.keys()]) {
    if (!keep.has(key)) cards.delete(key);
  }
}

function paintFrame(now) {
  if (!boardVisible) {
    rafId = 0;
    return;
  }
  const t = now | 0;
  const robot = globalThis.AgentRobot;
  if (robot?.paintAgent) {
    for (const rec of cards.values()) {
      robot.paintAgent(rec.canvas, rec.agent, t);
      if (rec.statusCanvas) robot.paintStatus(rec.statusCanvas, rec.agent, t);
    }
  }
  rafId = requestAnimationFrame(paintFrame);
}

function startLoop() {
  if (rafId || !boardVisible) return;
  rafId = requestAnimationFrame(paintFrame);
}

function stopLoop() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
}

function setVisible(on) {
  boardVisible = !!on;
  if (boardVisible) startLoop();
  else stopLoop();
}

/**
 * Update board from a normalized board client snapshot.
 * @param {{ status: string, error?: object|null, payload?: { cards?: Array }|null }} state
 * @param {string|null} selected opaque card.key
 * @param {{ readOnly?: boolean, previewInMine?: boolean }} [opts]
 */
export function updateBoard(state, selected, opts = {}) {
  selectedCardKey = selected ?? null;
  const hasPayload = Boolean(state?.payload);
  const stale = state?.status === "error" && hasPayload;
  boardUi = {
    status: state?.status || "loading",
    error: state?.error ?? null,
    stale,
  };
  const readOnly = opts.readOnly === true;
  const previewInMine = opts.previewInMine === true;
  writesBlocked = readOnly || stale;

  // Keep notices/boardActions in signature for payload diffs; chrome no longer renders them.
  notices = Array.isArray(state?.payload?.notices) ? state.payload.notices : [];
  boardActions = Array.isArray(state?.payload?.boardActions)
    ? state.payload.boardActions
    : [];
  const rawReconciliation = state?.payload?.reconciliation;
  reconciliation = {
    items: Array.isArray(rawReconciliation?.items) ? rawReconciliation.items : [],
    recent: Array.isArray(rawReconciliation?.recent) ? rawReconciliation.recent : [],
    tasks: Array.isArray(rawReconciliation?.tasks) ? rawReconciliation.tasks : [],
    error: rawReconciliation?.error || null,
  };

  const rawCards = Array.isArray(state?.payload?.cards) ? state.payload.cards : [];
  const next = rawCards
    .filter((c) => {
      if (WATCH_IDS.has(c.phase)) return true;
      return mineLane(c, previewInMine) != null;
    })
    .map((c) => cardToAgent(c, { readOnly, stale, previewInMine }));
  const dump = JSON.stringify(
    [
      boardUi.status,
      boardUi.stale,
      boardUi.error?.message ?? "",
      writesBlocked,
      [...pendingActionKeys],
      notices.map((n) => [
        n.id,
        n.level,
        n.message,
        n.actions?.map((a) => [a.id, a.label, a.enabled, a.reason]),
      ]),
      boardActions.map((a) => [
        a.id,
        a.label,
        a.enabled,
        a.reason,
        a.column,
        a.requiresRequestId,
        a.fields?.map((f) => [f.name, f.type, f.value, f.when, f.required]),
      ]),
      reconciliation,
      next.map((a) => [
        a.key,
        a.column,
        a.lane,
        a.assigned,
        a.retained,
        a.state,
        a.reason,
        a.sessionHealth,
        a.recoveryAttention,
        a.kind,
        a.switchOn,
        a.project,
        a.repo,
        a.subtask,
        a.issueUrl,
        a.pr?.label,
        a.pr?.url,
        a.prGate,
        a.chatUrl,
        a.actions?.map((act) => [
          act.id,
          act.kind,
          act.enabled,
          act.state,
          act.flow,
          act.reason,
          act.requiresRequestId,
          act.fields?.map((f) => [f.name, f.type, f.value]),
        ]),
      ]),
    ],
  );
  const prev = boardEl?.dataset.sig;
  if (dump !== prev) {
    if (boardEl) boardEl.dataset.sig = dump;
    agents = next;
    renderBoardDom();
  } else {
    for (const a of next) {
      const rec = cards.get(a.key);
      if (rec) {
        rec.agent = a;
        syncCardChrome(rec);
      }
    }
  }
  if (boardVisible) startLoop();
}

export function markBoardControlBusy(control, busy, pendingKey = null) {
  if (pendingKey) {
    if (busy) pendingActionKeys.add(pendingKey);
    else pendingActionKeys.delete(pendingKey);
    // Repaint so rebuilt controls stay disabled while pending.
    if (boardEl) {
      delete boardEl.dataset.sig;
      renderBoardDom();
    }
  }
  setBusy(control, busy);
}

export function boardActionPendingKey(scope, id) {
  return actionPendingKey(scope, id);
}

export function boardWritesBlocked() {
  return writesBlocked;
}

window.addEventListener("jarvis:chrome", (event) => {
  const detail = event.detail ?? {};
  setVisible(detail.mode === "run" && detail.runPane === "board" && !detail.booting);
});

if (location.pathname.startsWith("/board")) {
  setVisible(true);
}
