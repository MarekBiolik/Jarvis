/** LED phase board — AgentRobot.paintCard cards keyed by Jarvis phases. */

const PHASES = [
  { id: "open", title: "OPEN", hint: "analysis · plan", tint: "#59CEF8" },
  { id: "implement", title: "IMPLEMENT", hint: "code · draft PR", tint: "#3b82f6" },
  { id: "verify", title: "VERIFY", hint: "self-review · CI", tint: "#14b8a6" },
  { id: "maintain", title: "MAINTAIN", hint: "comments · approvals", tint: "#f59e0b" },
  { id: "merged", title: "MERGED", hint: "shipped", tint: "#34d048" },
];

const COLUMN_TINT = Object.fromEntries(PHASES.map((c) => [c.id, c.tint]));

const boardEl = document.getElementById("board");
const cards = new Map(); // key -> { el, canvas, agent, column }
let agents = [];
let boardVisible = false;
let rafId = 0;
let selectedKey = null;

function hudToRobotState(hud, phase) {
  if (phase === "merged") return "idle";
  if (hud === "waiting") return "waiting";
  if (hud === "working") return "working";
  if (hud === "error") return "error";
  return "idle";
}

function providerKind(provider) {
  const p = String(provider ?? "").toLowerCase();
  if (p.includes("copilot")) return "copilot";
  if (p.includes("grok")) return "grok";
  if (p.includes("claude") || p.includes("anthropic")) return "claude";
  return "other";
}

function taskToAgent(task, hud) {
  const sinceMs = Date.parse(task.updatedAt ?? 0);
  return {
    task: task.key,
    name: task.key,
    id: task.key,
    kind: providerKind(
      task.session?.provider ?? task.runs?.[task.runs.length - 1]?.provider,
    ),
    state: hudToRobotState(hud, task.phase),
    detail: String(task.title ?? "").slice(0, 40),
    since: Number.isFinite(sinceMs) ? sinceMs / 1000 : Date.now() / 1000,
    column: task.phase,
    column_tint: COLUMN_TINT[task.phase] ?? null,
  };
}

function ensureCard(agent) {
  const key = agent.task;
  let rec = cards.get(key);
  if (rec) {
    rec.agent = agent;
    rec.column = agent.column;
    rec.el.classList.toggle("on", key === selectedKey);
    return rec;
  }
  const el = document.createElement("button");
  el.type = "button";
  el.className = "card";
  el.dataset.task = key;
  el.setAttribute("aria-label", `Open ${key} in chat`);
  el.innerHTML = `<canvas width="172" height="320"></canvas>`;
  el.classList.toggle("on", key === selectedKey);
  el.addEventListener("click", () => {
    window.dispatchEvent(
      new CustomEvent("jarvis:select-task", {
        detail: { key, openPipeline: true },
      }),
    );
  });
  rec = { el, canvas: el.querySelector("canvas"), agent, column: agent.column };
  cards.set(key, rec);
  return rec;
}

function renderBoardDom() {
  if (!boardEl) return;
  const byCol = Object.fromEntries(PHASES.map((c) => [c.id, []]));
  for (const a of agents) {
    if (!byCol[a.column]) byCol[a.column] = [];
    byCol[a.column].push(a);
  }

  const frag = document.createDocumentFragment();
  for (const col of PHASES) {
    const list = byCol[col.id] || [];
    const colEl = document.createElement("section");
    colEl.className = "column";
    colEl.dataset.column = col.id;

    const head = document.createElement("div");
    head.className = "column-head";
    head.innerHTML = `<p class="title"></p><p class="hint"></p><p class="count"></p>`;
    head.querySelector(".title").textContent = col.title;
    head.querySelector(".hint").textContent = col.hint;
    head.querySelector(".count").textContent =
      list.length === 1 ? "1 task" : `${list.length} tasks`;

    const stack = document.createElement("div");
    stack.className = "cards";
    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "empty-col";
      empty.textContent = "No tasks";
      stack.appendChild(empty);
    } else {
      for (const a of list) stack.appendChild(ensureCard(a).el);
    }
    colEl.appendChild(head);
    colEl.appendChild(stack);
    frag.appendChild(colEl);
  }
  boardEl.replaceChildren(frag);

  const keep = new Set(agents.map((a) => a.task));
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
  const paint = globalThis.AgentRobot?.paintCard;
  if (paint) {
    for (const rec of cards.values()) {
      paint(rec.canvas, rec.agent, t);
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
 * Update board from pipeline task list.
 * @param {Array} list tasks with phase
 * @param {(task) => string} hudStateFn
 * @param {string|null} selected
 */
export function updateBoard(list, hudStateFn, selected) {
  selectedKey = selected ?? null;
  const next = (list ?? []).map((task) => taskToAgent(task, hudStateFn(task)));
  const dump = JSON.stringify(
    next.map((a) => [a.task, a.column, a.state, a.detail, a.kind, a.since]),
  );
  const prev = boardEl?.dataset.sig;
  if (dump !== prev) {
    if (boardEl) boardEl.dataset.sig = dump;
    agents = next;
    renderBoardDom();
  } else {
    for (const a of next) {
      const rec = cards.get(a.task);
      if (rec) {
        rec.agent = a;
        rec.el.classList.toggle("on", a.task === selectedKey);
      }
    }
  }
  if (boardVisible) startLoop();
}

window.addEventListener("jarvis:chrome", (event) => {
  const detail = event.detail ?? {};
  setVisible(detail.mode === "run" && detail.runPane === "board" && !detail.booting);
});

if (location.pathname.startsWith("/board")) {
  setVisible(true);
}
