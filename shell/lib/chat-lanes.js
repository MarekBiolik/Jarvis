import { escapeHtml, renderMarkdown } from "./chat-markdown.js";
import { otherHostSessions } from "./chat-ui.js";

function who(role) {
  if (role === "user") return "You";
  if (role === "tool") return "Tool";
  if (role === "system") return "System";
  return "Agent";
}

function md(text) {
  return `<div class="md">${renderMarkdown(text ?? "")}</div>`;
}

function toolFold(msg) {
  const name = escapeHtml(msg.tool?.name ?? "tool");
  const state = escapeHtml(msg.tool?.status ?? "running");
  const label = `${msg.agentId ? `${escapeHtml(msg.agentId)} · ` : ""}${name} · ${state}`;
  const body = String(msg.text ?? "").trim();
  // Completed tools with no result/error text have nothing to inspect — omit them.
  if (!body && msg.tool?.status !== "running") return "";
  if (!body) {
    return `<div class="msg-fold msg-fold-static">${label}</div>`;
  }
  return `<details class="msg-fold">
    <summary>${label}</summary>
    ${md(msg.text)}
  </details>`;
}

function questionBubble(msg) {
  const agent = msg.agentId ? ` · ${escapeHtml(msg.agentId)}` : "";
  const state = escapeHtml(msg.tool.status);
  return `<div class="msg-bubble agent" data-msg="${escapeHtml(msg.id)}">
    <span class="msg-who">Agent${agent} · Question · ${state}</span>
    <div class="msg-balloon">${md(msg.tool.question)}</div>
  </div>${msg.text ? `<div class="msg-strip">${toolFold(msg)}</div>` : ""}`;
}

const HISTORY_ICON = `<svg class="msg-history-icon" viewBox="0 0 24 24" aria-hidden="true">
  <path fill="currentColor" d="M12.5 8v5.25l3.5 2.1-.75 1.23L11 14V8h1.5z"/>
  <path fill="currentColor" d="M12.5 3.5a8.5 8.5 0 1 1-7.87 5.2l1.38.5A7 7 0 1 0 12.5 5V3.5z"/>
  <path fill="currentColor" d="M7.2 3.8 4.5 6.5 7.2 9.2V7.1h2.4V5.9H7.2V3.8z"/>
</svg>`;

function sessionHistory(model, { menuOpen = false } = {}) {
  const others = otherHostSessions(model.hostSessions, model.session?.id);
  if (!others.length) return "";
  const open = menuOpen ? " open" : "";
  const expanded = menuOpen ? "true" : "false";
  const items = others
    .map(
      (sid) =>
        `<button type="button" role="menuitem" data-chat-session="${escapeHtml(sid)}">${escapeHtml(sid)}</button>`,
    )
    .join("");
  return `<div class="msg-history${open}" id="chat-history">
    <button type="button" class="msg-history-toggle" data-chat-history-toggle
      aria-expanded="${expanded}" aria-haspopup="menu"
      title="Earlier sessions" aria-label="Earlier sessions (${others.length})">
      ${HISTORY_ICON}
      <span class="msg-history-badge">${others.length}</span>
    </button>
    <div class="msg-history-menu" role="menu" ${menuOpen ? "" : "hidden"}>
      ${items}
    </div>
  </div>`;
}

export function lanesHeader(ctx) {
  const history = sessionHistory(ctx.model, { menuOpen: Boolean(ctx.historyOpen) });
  const resume = ctx.model.capabilities?.resumeSession
    ? `<button type="button" data-chat-resume>Resume session</button>`
    : "";
  return `<header class="chat-head msg-head msg-head-lanes">
    <div>
      <h2>${escapeHtml(ctx.taskLabel)}</h2>
      <p class="msg-sub">${escapeHtml(ctx.title)}</p>
    </div>
    <div class="msg-side">
      <span class="msg-phase" style="color:${ctx.tone}">${escapeHtml(ctx.state)} · ${escapeHtml(ctx.phase)}</span>
      <div class="msg-side-tools">${history}${resume}</div>
    </div>
    ${ctx.deferred || ""}${ctx.conn || ""}
  </header>`;
}

function statusWorktree(model) {
  const label = model.target?.worktree || model.target?.repository;
  if (!label) return "";
  return `<span class="chat-composer-tab worktree" title="${escapeHtml(label)}">${escapeHtml(label)}</span>`;
}

function statusAgent(model) {
  const label =
    model.target?.agent ||
    (model.session?.backend === "sdk" ? "Copilot" : model.session ? "Agent" : "");
  if (!label) return "";
  return `<span class="chat-composer-tab agent" title="${escapeHtml(label)}">${escapeHtml(label)}</span>`;
}

/** Tabs stuck on top of the composer shell (worktree + selected agent). */
export function composerTabs(model) {
  const tabs = `${statusWorktree(model)}${statusAgent(model)}`;
  return tabs ? `<div class="chat-composer-tabs">${tabs}</div>` : "";
}

/** Fusion tier meta inside the composer shell. */
export function composerTier(model) {
  if (!(model.session?.backend === "sdk" && model.tier)) return "";
  const current = model.tier.pending ?? model.tier.activating ?? model.tier.effective ?? "standard";
  const disabled = model.status === "ready" ? "" : "disabled";
  return `<div class="chat-composer-meta">
    <label class="chat-composer-tier">
      <span class="chat-composer-tier-prefix">Copilot Fusion</span>
      <span class="chat-composer-tier-sep" aria-hidden="true">|</span>
      <select data-chat-tier ${disabled}>
        <option value="standard" ${current === "standard" ? "selected" : ""}>Standard</option>
        <option value="high" ${current === "high" ? "selected" : ""}>High</option>
      </select>
    </label>
    ${model.tier.error ? `<p class="chat-composer-tier-error" role="alert">${escapeHtml(model.tier.error)}</p>` : ""}
  </div>`;
}

/** New session control — lives under Send, outside the shell. */
export function composerNew(model) {
  return model.capabilities?.createSession
    ? `<button type="button" class="chat-composer-new" data-chat-create>New</button>`
    : "";
}

function lanesBubble(msg, follow) {
  const kind = msg.role === "user" ? "you" : msg.role === "system" ? "system" : "agent";
  return `<div class="msg-bubble ${kind}${follow ? " follow" : ""}${msg.streaming ? " streaming" : ""}" data-msg="${escapeHtml(msg.id)}">
    <span class="msg-who">${escapeHtml(msg.agentId ? `${who(msg.role)} · ${msg.agentId}` : who(msg.role))}</span>
    <div class="msg-balloon">${md(msg.text)}</div>
  </div>`;
}

export function lanesThread(messages, streaming) {
  const list = streaming?.text && !messages.some((message) => message.id === streaming.id)
    ? [...messages, { ...streaming, role: "agent", streaming: true }]
    : messages;
  if (!list.length) return "";
  let prev = "";
  return `<div class="msg-lanes">${list
    .map((msg) => {
      if (msg.role === "tool") {
        prev = "tool";
        if (msg.tool?.name === "ask_user" && msg.tool.question?.trim()) {
          return questionBubble(msg);
        }
        const fold = toolFold(msg);
        if (!fold) return "";
        return `<div class="msg-strip" data-msg="${escapeHtml(msg.id)}">${fold}</div>`;
      }
      const follow = prev === msg.role;
      prev = msg.role;
      return lanesBubble(msg, follow);
    })
    .join("")}</div>`;
}
