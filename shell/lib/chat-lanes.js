import { escapeHtml, renderMarkdown } from "./chat-markdown.js";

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

function sessionButtons(model) {
  const active = model.session?.id;
  return (model.hostSessions ?? [])
    .map((s) => {
      const sid = typeof s === "string" ? s : s?.id;
      if (!sid) return "";
      const on = sid === active ? "on" : "";
      return `<button type="button" class="${on}" data-chat-session="${escapeHtml(sid)}">${escapeHtml(sid)}</button>`;
    })
    .join("");
}

export function lanesHeader(ctx) {
  const sessions = `<div class="msg-sessions">${sessionButtons(ctx.model)}</div>`;
  const create = ctx.model.capabilities?.createSession
    ? `<label>New session tier <select data-chat-create-tier>
         <option value="standard">Standard</option><option value="high">High</option>
       </select></label><button type="button" data-chat-create>Create session</button>`
    : "";
  const resume = ctx.model.capabilities?.resumeSession
    ? `<button type="button" data-chat-resume>Resume session</button>`
    : "";
  const debug = `<button type="button" data-toggle-debug class="msg-debug ${ctx.debugOn ? "on" : ""}">Debug</button>`;
  const tier = ctx.model.session?.backend === "sdk" && ctx.model.tier
    ? `<label>Fusion tier <select data-chat-tier ${ctx.model.status === "ready" ? "" : "disabled"}>
         <option value="standard" ${(ctx.model.tier.pending ?? ctx.model.tier.activating ?? ctx.model.tier.effective) === "standard" ? "selected" : ""}>Standard</option>
         <option value="high" ${(ctx.model.tier.pending ?? ctx.model.tier.activating ?? ctx.model.tier.effective) === "high" ? "selected" : ""}>High</option>
       </select></label>${ctx.model.tier.error ? `<p role="alert">${escapeHtml(ctx.model.tier.error)}</p>` : ""}`
    : "";
  return `<header class="chat-head msg-head msg-head-lanes">
    <div>
      <h2>${escapeHtml(ctx.taskLabel)}</h2>
      <p class="msg-sub">${escapeHtml(ctx.title)}</p>
    </div>
    <div class="msg-side">
      <span class="msg-phase" style="color:${ctx.tone}">${escapeHtml(ctx.state)} · ${escapeHtml(ctx.phase)}</span>
      ${sessions}
      ${tier}${create}${resume}
      ${debug}
    </div>
    ${ctx.deferred || ""}${ctx.conn || ""}
  </header>`;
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
