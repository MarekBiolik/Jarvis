import { escapeHtml, renderMarkdown } from "./lib/chat-markdown.js";

const HUD_TONE = {
  hold: "#00B4FF",
  waiting: "#F5C518",
  working: "#FF6A12",
  error: "#FF4D4D",
  idle: "#59CEF8",
  paused: "#00B4FF",
  connecting: "#F5C518",
  disconnected: "#FF4D4D",
  readonly: "#B0B0B0",
  no_session: "#7E7E7E",
  unavailable: "#FF4D4D",
  loading: "#7E7E7E",
};

/** @type {{ draft: string, stickToBottom: boolean, showDebug: boolean, decisionError: object|null, focusDecisionId: string|null, decisionDrafts: Record<string, Record<string, string>> }} */
const ui = {
  draft: "",
  stickToBottom: true,
  showDebug: false,
  decisionError: null,
  focusDecisionId: null,
  focusComposer: false,
  /** Field values keyed by requestId — survives decision card re-renders. */
  decisionDrafts: {},
};

function statusLabel(model) {
  if (model.status === "loading") return "loading";
  if (model.status === "connecting") return "connecting";
  if (model.status === "disconnected") return "disconnected";
  if (model.status === "error") return "error";
  if (model.status === "unavailable") return "unavailable";
  if (model.status === "readonly") return "readonly";
  if (model.status === "no_session") return "no session";
  const sessionStatus = model.session?.status;
  if (sessionStatus) return sessionStatus;
  return "ready";
}

function fieldControl(f, draft = {}) {
  const id = escapeHtml(f.id);
  const type = String(f.type || "text");
  const value = draft[f.id] !== undefined ? draft[f.id] : f.value ?? "";
  if (type === "boolean") {
    return `<label class="chat-decide-field"><input type="checkbox" name="${id}" ${value ? "checked" : ""}> ${escapeHtml(f.label ?? f.id)}</label>`;
  }
  if (type === "number") {
    return `<label class="chat-decide-field">${escapeHtml(f.label ?? f.id)}<input type="number" name="${id}" value="${escapeHtml(value)}"></label>`;
  }
  if (type === "choice") {
    const opts = (f.options ?? [])
      .map(
        (o) =>
          `<option value="${escapeHtml(o.id ?? o)}" ${String(value) === String(o.id ?? o) ? "selected" : ""}>${escapeHtml(o.label ?? o)}</option>`,
      )
      .join("");
    return `<label class="chat-decide-field">${escapeHtml(f.label ?? f.id)}<select name="${id}">${opts}</select></label>`;
  }
  if (type === "multi") {
    const opts = (f.options ?? [])
      .map((o) => {
        const oid = o.id ?? o;
        const selected = Array.isArray(value) && value.map(String).includes(String(oid));
        return `<label class="chat-decide-multi"><input type="checkbox" name="${id}" value="${escapeHtml(oid)}" ${selected ? "checked" : ""}> ${escapeHtml(o.label ?? o)}</label>`;
      })
      .join("");
    return `<fieldset class="chat-decide-field"><legend>${escapeHtml(f.label ?? f.id)}</legend>${opts}</fieldset>`;
  }
  return `<label class="chat-decide-field">${escapeHtml(f.label ?? f.id)}<input type="text" name="${id}" value="${escapeHtml(value)}"></label>`;
}

function messageHtml(msg) {
  if (msg.role === "tool") {
    const name = escapeHtml(msg.tool?.name ?? "tool");
    const state = escapeHtml(msg.tool?.status ?? "running");
    return `<div class="bubble tool" data-msg="${escapeHtml(msg.id)}"><p class="kicker">Tool · ${name}</p><p>${state}</p><div class="md">${renderMarkdown(msg.text)}</div></div>`;
  }
  const roleClass = msg.role === "user" ? "you" : msg.role === "system" ? "system" : "agent";
  return `<div class="bubble ${roleClass}" data-msg="${escapeHtml(msg.id)}"><div class="md">${renderMarkdown(msg.text)}</div></div>`;
}

function streamingHtml(streaming) {
  if (!streaming?.text) return "";
  return `<div class="bubble agent streaming" data-msg="${escapeHtml(streaming.id)}"><div class="md">${renderMarkdown(streaming.text)}</div></div>`;
}

function decisionCard(decision, { disabled = false } = {}) {
  const err =
    ui.decisionError?.requestId === decision.requestId
      ? `<p class="chat-decide-error" role="alert">${escapeHtml(ui.decisionError.message)}</p>`
      : "";
  const dis = disabled ? "disabled" : "";
  const base = `data-request-id="${escapeHtml(decision.requestId)}" data-session-id="${escapeHtml(decision.sessionId ?? "")}"`;
  if (decision.kind === "tool_consent") {
    return `<div class="chat-decide-card" ${base} data-kind="tool_consent" tabindex="-1">
      <p class="kicker">Tool consent</p>
      <p>${escapeHtml(decision.title)}</p>
      <div class="md">${renderMarkdown(decision.body)}</div>
      ${err}
      <div class="actions">
        <button class="primary" type="button" data-decide-accept ${dis}>Allow</button>
        <button type="button" data-decide-reject ${dis}>Deny</button>
      </div>
    </div>`;
  }
  if (decision.kind === "agent_question") {
    const draft = ui.decisionDrafts[decision.requestId] ?? {};
    const options = (decision.options ?? [])
      .map(
        (opt) =>
          `<button type="button" data-decide-choice="${escapeHtml(opt.id ?? opt)}" ${dis}>${escapeHtml(opt.label ?? opt)}</button>`,
      )
      .join("");
    const textField = decision.allowText
      ? `<label class="chat-decide-field">Answer<textarea name="answer" rows="2" ${dis}>${escapeHtml(draft.answer ?? "")}</textarea></label>
         <div class="actions"><button class="primary" type="button" data-decide-text ${dis}>Send answer</button></div>`
      : "";
    return `<div class="chat-decide-card" ${base} data-kind="agent_question" tabindex="-1">
      <p class="kicker">Agent question</p>
      <p>${escapeHtml(decision.title)}</p>
      <div class="md">${renderMarkdown(decision.body)}</div>
      <div class="actions">${options}</div>
      ${textField}
      ${err}
    </div>`;
  }
  if (decision.kind === "form") {
    const draft = ui.decisionDrafts[decision.requestId] ?? {};
    const fields = (decision.fields ?? []).map((f) => fieldControl(f, draft)).join("");
    return `<div class="chat-decide-card" ${base} data-kind="form" tabindex="-1">
      <p class="kicker">Form</p>
      <p>${escapeHtml(decision.title)}</p>
      <fieldset ${dis ? "disabled" : ""}>${fields}</fieldset>
      ${err}
      <div class="actions">
        <button class="primary" type="button" data-decide-form ${dis}>Submit</button>
        <button type="button" data-decide-reject ${dis}>Cancel</button>
      </div>
    </div>`;
  }
  if (decision.kind === "plan") {
    const draft = ui.decisionDrafts[decision.requestId] ?? {};
    const actions = (decision.planActions ?? [])
      .map(
        (a) =>
          `<button type="button" class="primary" data-decide-plan-action="${escapeHtml(a.id ?? a)}" ${dis}>${escapeHtml(a.label ?? a)}</button>`,
      )
      .join("");
    const feedback = decision.allowFeedback
      ? `<label class="chat-decide-field">Feedback<textarea name="feedback" rows="2" ${dis}>${escapeHtml(draft.feedback ?? "")}</textarea></label>`
      : "";
    return `<div class="chat-decide-card" ${base} data-kind="plan" tabindex="-1">
      <p class="kicker">Plan</p>
      <p>${escapeHtml(decision.title)}</p>
      <div class="md">${renderMarkdown(decision.body)}</div>
      ${feedback}
      ${err}
      <div class="actions">
        ${actions || `<button class="primary" type="button" data-decide-accept ${dis}>Approve plan</button>`}
        <button type="button" data-decide-reject ${dis}>Reject</button>
      </div>
    </div>`;
  }
  return `<div class="chat-decide-card" ${base} data-kind="workflow_approval" tabindex="-1">
    <p class="kicker">${escapeHtml(decision.title)}</p>
    <div class="md">${renderMarkdown(decision.body)}</div>
    ${err}
    <div class="actions">
      <button class="primary" type="button" data-decide-accept ${dis}>Accept</button>
      <button type="button" data-decide-reject ${dis}>Reject</button>
    </div>
  </div>`;
}

function simulationBlock(model) {
  if (!ui.showDebug || !model.capabilities?.simulation || !model.simulation) return "";
  const taskKey = model.simulation.taskKey;
  const prs = model.simulation.prs ?? [];
  const prButtons = prs
    .map(
      (pr) => `
      <div class="sim-pr">
        <p class="mono">PR ${escapeHtml(pr.id)} · ${escapeHtml(pr.repoId)} · CI ${escapeHtml(pr.ci)}${pr.draft ? " · draft" : ""}${pr.approved ? " · approved" : ""}</p>
        <div class="actions">
          <button type="button" data-sim="mock-ci" data-id="${escapeHtml(pr.id)}" data-ci="green">CI green</button>
          <button type="button" data-sim="mock-ci" data-id="${escapeHtml(pr.id)}" data-ci="red">CI red</button>
          <button type="button" data-sim="mock-ci" data-id="${escapeHtml(pr.id)}" data-ci="pending">CI pending</button>
          <button type="button" data-sim="mock-comment" data-id="${escapeHtml(pr.id)}">Comment</button>
          <button type="button" data-sim="mock-behind" data-id="${escapeHtml(pr.id)}">Behind</button>
          <button type="button" data-sim="mock-approved" data-id="${escapeHtml(pr.id)}">Approved</button>
        </div>
      </div>`,
    )
    .join("");
  return `
    <div class="sim">
      <p class="kicker">Debug · Simulation</p>
      ${prButtons || `<p class="sub">No PRs yet — CI controls appear after implement.</p>`}
      <div class="actions">
        <button type="button" data-sim="mock-jira" data-key="${escapeHtml(taskKey)}">Tracker reply</button>
        <button type="button" data-sim="tick">Tick now</button>
      </div>
    </div>`;
}

/** Pure: keep typed draft across re-renders. */
export function mergeComposerDraft(previousDraft, textareaValue) {
  if (textareaValue == null) return previousDraft;
  return String(textareaValue);
}

/** Pure: stay pinned to bottom only when the reader is already near it. */
export function computeStickToBottom(distanceFromBottom, threshold = 48) {
  return Number(distanceFromBottom) < threshold;
}

function captureDraft() {
  const area = document.querySelector("#view-chat textarea[name='text']");
  if (area) ui.draft = mergeComposerDraft(ui.draft, area.value);
}

function captureDecisionDrafts() {
  const root = document.getElementById("view-chat");
  if (!root) return;
  for (const card of root.querySelectorAll(".chat-decide-card")) {
    const requestId = card.dataset.requestId;
    if (!requestId) continue;
    const draft = { ...(ui.decisionDrafts[requestId] ?? {}) };
    for (const input of card.querySelectorAll("input[name], select[name], textarea[name]")) {
      if (input.type === "checkbox") {
        if (input.value && input.value !== "on") {
          if (!Array.isArray(draft[input.name])) draft[input.name] = [];
          // Rebuild multi on each capture from checked boxes only when finishing card.
        } else {
          draft[input.name] = Boolean(input.checked);
        }
      } else {
        draft[input.name] = input.value;
      }
    }
    // Multi-checkbox groups: collect checked values.
    const multiNames = new Set();
    for (const input of card.querySelectorAll('input[type="checkbox"][name]')) {
      if (input.value && input.value !== "on") multiNames.add(input.name);
    }
    for (const name of multiNames) {
      draft[name] = [...card.querySelectorAll(`input[type="checkbox"][name="${CSS.escape(name)}"]:checked`)].map(
        (el) => el.value,
      );
    }
    ui.decisionDrafts[requestId] = draft;
  }
}

function captureScroll() {
  const box = document.querySelector("#view-chat .thread");
  if (!box) return;
  const dist = box.scrollHeight - box.scrollTop - box.clientHeight;
  ui.stickToBottom = computeStickToBottom(dist);
}

/**
 * Render the shared chat view from a chat-client model.
 * Preserves composer draft and avoids forced scroll when reading older messages.
 */
export function renderChat(model) {
  captureDraft();
  captureDecisionDrafts();
  captureScroll();
  const root = document.getElementById("view-chat");
  if (!root) return;
  // Drop drafts for decisions that are gone.
  const liveIds = new Set((model.decisions ?? []).map((d) => d.requestId));
  for (const id of Object.keys(ui.decisionDrafts)) {
    if (!liveIds.has(id)) delete ui.decisionDrafts[id];
  }

  const state = statusLabel(model);
  const tone = HUD_TONE[model.status] ?? HUD_TONE[state] ?? HUD_TONE.hold;
  const taskLabel = model.target?.task || "—";
  const title = model.target?.title || (model.status === "no_session" ? "No session for this card" : "Chat");
  const phase = model.target?.phase || model.session?.status || "—";
  const agentLine = model.session?.agentId
    ? `<p class="mono">Session ${escapeHtml(model.session.agentId)} · ${escapeHtml(model.session.status ?? "")}</p>`
    : "";
  const deferred = model.session?.deferred
    ? `<p class="mono">Deferred: ${escapeHtml(model.session.deferred.reason ?? "")}</p>`
    : "";
  const conn =
    model.status === "disconnected" || model.status === "error"
      ? `<div class="chat-banner" role="status">
           <span>${escapeHtml(model.error?.message || state)}</span>
           <button type="button" data-chat-reconnect>Reconnect</button>
         </div>`
      : model.status === "connecting" || model.status === "loading"
        ? `<div class="chat-banner" role="status">${escapeHtml(state)}…</div>`
        : "";

  const older = model.olderCursor
    ? `<div class="chat-older"><button type="button" data-chat-older>Load older messages</button></div>`
    : "";

  const messages = (model.messages ?? []).map(messageHtml).join("") + streamingHtml(model.streaming);
  const threadBody =
    messages ||
    `<p class="chat-empty">${
      model.status === "no_session"
        ? "This card has no chat session yet."
        : "Message the session or wait for a tick artifact."
    }</p>`;

  const readOnly = model.status === "readonly" || model.session?.readOnly;
  // Block composer/decisions until the session is writable (SDK: after ready).
  const writeBlocked = new Set([
    "loading",
    "connecting",
    "disconnected",
    "error",
    "unavailable",
    "no_session",
  ]);
  const canSend =
    Boolean(model.session) && !readOnly && !writeBlocked.has(model.status);
  const canDecide = canSend;
  const decisions = (model.decisions ?? [])
    .map((d) => decisionCard(d, { disabled: !canDecide }))
    .join("");
  const activeSessionId = model.session?.id;
  const sessionSwitch = (model.hostSessions ?? [])
    .map((s) => {
      const sid = typeof s === "string" ? s : s?.id;
      if (!sid) return "";
      const on = sid === activeSessionId ? "on" : "";
      return `<button type="button" class="${on}" data-chat-session="${escapeHtml(sid)}">${escapeHtml(sid)}</button>`;
    })
    .join("");
  const sessionActions = `
    <div class="chat-session-actions actions">
      ${sessionSwitch}
      ${
        model.capabilities?.createSession
          ? `<button type="button" data-chat-create>Create session</button>`
          : ""
      }
      ${
        model.capabilities?.resumeSession
          ? `<button type="button" data-chat-resume>Resume session</button>`
          : ""
      }
    </div>`;

  const responding = model.streaming
    ? `<p class="chat-live" aria-live="polite">Agent is responding…</p>`
    : "";

  root.innerHTML = `
    <div class="chat">
      <section class="chat-panel">
        <header class="chat-head">
          <p class="kicker" style="color:${tone}">${escapeHtml(state)}${state === "waiting" ? " · ?" : ""} · ${escapeHtml(phase)}</p>
          <h2>${escapeHtml(taskLabel)}</h2>
          <p>${escapeHtml(title)}</p>
          ${agentLine}
          ${deferred}
          ${conn}
          <div class="chat-tools actions">
            <button type="button" data-toggle-debug class="${ui.showDebug ? "on" : ""}">Debug</button>
          </div>
          ${sessionActions}
        </header>
        <div class="thread" tabindex="0">${older}<div class="thread-messages">${threadBody}</div></div>
        ${responding}
        ${decisions ? `<div class="chat-decide">${decisions}</div>` : ""}
        <form class="chat-form" data-chat-form>
          <textarea name="text" rows="2" placeholder="Message the session…" ${canSend ? "" : "disabled"}>${escapeHtml(ui.draft)}</textarea>
          <button type="submit" ${canSend ? "" : "disabled"}>Send</button>
        </form>
        ${simulationBlock(model)}
      </section>
    </div>`;

  const box = root.querySelector(".thread");
  if (box && ui.stickToBottom) box.scrollTop = box.scrollHeight;

  if (ui.focusDecisionId) {
    const card = root.querySelector(
      `.chat-decide-card[data-request-id="${CSS.escape(ui.focusDecisionId)}"]`,
    );
    card?.focus();
    ui.focusDecisionId = null;
  } else if (ui.focusComposer) {
    root.querySelector("textarea[name='text']")?.focus();
    ui.focusComposer = false;
  }
}

export function getChatUiState() {
  return ui;
}

export function setChatDraft(value) {
  ui.draft = value;
}

export function setDecisionError(error) {
  ui.decisionError = error;
  if (error?.requestId) ui.focusDecisionId = error.requestId;
}

export function clearDecisionError() {
  ui.decisionError = null;
}

export function bindChatView(root, handlers) {
  const el = root || document.getElementById("view-chat");
  if (!el || el.dataset.chatBound === "1") return;
  el.dataset.chatBound = "1";

  el.addEventListener("scroll", (event) => {
    if (event.target?.classList?.contains("thread")) captureScroll();
  }, true);

  el.addEventListener("input", (event) => {
    if (event.target?.name === "text") ui.draft = event.target.value;
    const card = event.target.closest?.(".chat-decide-card");
    if (card?.dataset.requestId && event.target.name) {
      captureDecisionDrafts();
    }
  });
  el.addEventListener("change", (event) => {
    if (event.target.closest?.(".chat-decide-card")) captureDecisionDrafts();
  });

  el.addEventListener("keydown", (event) => {
    const area = event.target.closest("textarea[name='text']");
    if (!area) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      area.form?.requestSubmit();
    }
  });

  el.addEventListener("submit", async (event) => {
    const form = event.target.closest("form[data-chat-form]");
    if (!form) return;
    event.preventDefault();
    const text = String(new FormData(form).get("text") || "").trim();
    if (!text) return;
    ui.draft = "";
    ui.focusComposer = true;
    await handlers.sendMessage?.(text);
  });

  el.addEventListener("click", async (event) => {
    if (event.target.closest("[data-toggle-debug]")) {
      ui.showDebug = !ui.showDebug;
      handlers.rerender?.();
      return;
    }
    if (event.target.closest("[data-chat-reconnect]")) {
      await handlers.reconnect?.();
      return;
    }
    if (event.target.closest("[data-chat-older]")) {
      ui.stickToBottom = false;
      await handlers.loadOlder?.();
      return;
    }
    if (event.target.closest("[data-chat-create]")) {
      await handlers.createSession?.();
      return;
    }
    if (event.target.closest("[data-chat-resume]")) {
      await handlers.resumeSession?.();
      return;
    }
    const sessionBtn = event.target.closest("[data-chat-session]");
    if (sessionBtn) {
      await handlers.selectSession?.(sessionBtn.dataset.chatSession);
      return;
    }

    const card = event.target.closest(".chat-decide-card");
    if (card) {
      const requestId = card.dataset.requestId;
      const sessionId = card.dataset.sessionId || null;
      if (event.target.closest("[data-decide-accept]")) {
        await handlers.respondDecision?.({ requestId, sessionId, accept: true });
        return;
      }
      if (event.target.closest("[data-decide-reject]")) {
        await handlers.respondDecision?.({ requestId, sessionId, accept: false });
        return;
      }
      const choiceBtn = event.target.closest("[data-decide-choice]");
      if (choiceBtn) {
        await handlers.respondDecision?.({
          requestId,
          sessionId,
          accept: true,
          choice: choiceBtn.dataset.decideChoice,
        });
        return;
      }
      if (event.target.closest("[data-decide-text]")) {
        const text = card.querySelector("textarea[name='answer']")?.value?.trim() || "";
        await handlers.respondDecision?.({ requestId, sessionId, accept: true, text });
        return;
      }
      if (event.target.closest("[data-decide-form]")) {
        const fields = {};
        for (const input of card.querySelectorAll("input[name], select[name]")) {
          if (input.type === "checkbox") {
            if (input.value && input.value !== "on") {
              if (!Array.isArray(fields[input.name])) fields[input.name] = fields[input.name] ? [fields[input.name]].flat() : [];
              if (input.checked) fields[input.name].push(input.value);
            } else {
              fields[input.name] = Boolean(input.checked);
            }
          } else if (input.type === "number") {
            fields[input.name] = input.value === "" ? null : Number(input.value);
          } else {
            fields[input.name] = input.value;
          }
        }
        await handlers.respondDecision?.({ requestId, sessionId, accept: true, fields });
        return;
      }
      const planAction = event.target.closest("[data-decide-plan-action]");
      if (planAction) {
        const feedback = card.querySelector("textarea[name='feedback']")?.value || null;
        await handlers.respondDecision?.({
          requestId,
          sessionId,
          accept: true,
          selectedAction: planAction.dataset.decidePlanAction,
          feedback,
        });
        return;
      }
    }

    const sim = event.target.closest("[data-sim]");
    if (sim) {
      const command = sim.dataset.sim;
      if (command === "mock-ci") {
        await handlers.simulation?.(command, { id: sim.dataset.id, ci: sim.dataset.ci });
      } else if (command === "mock-comment") {
        const body = window.prompt("Reviewer comment", "Please rename this");
        if (!body) return;
        await handlers.simulation?.(command, { id: sim.dataset.id, body });
      } else if (command === "mock-behind" || command === "mock-approved") {
        await handlers.simulation?.(command, { id: sim.dataset.id });
      } else if (command === "mock-jira") {
        const body = window.prompt("Tracker reply", "Use ISO-8601 for dates.");
        if (!body) return;
        await handlers.simulation?.(command, { key: sim.dataset.key, body });
      } else if (command === "tick") {
        await handlers.simulation?.(command);
      }
    }
  });
}
