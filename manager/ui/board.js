/** LED board — Mine phases + Watch (analysis / review) lanes. */

const MINE_COLUMNS = [
  { id: "open", title: "OPEN", hint: "plan · clarify", tint: "#59CEF8" },
  { id: "implement", title: "IMPLEMENT", hint: "code · draft PR", tint: "#3b82f6" },
  { id: "verify", title: "VERIFY", hint: "self-review · CI", tint: "#14b8a6" },
  { id: "maintain", title: "MAINTAIN", hint: "comments · approvals", tint: "#f59e0b" },
  { id: "merged", title: "MERGED", hint: "shipped", tint: "#34d048" },
];

const WATCH_COLUMNS = [
  { id: "analysis", title: "ANALYSIS", hint: "not assigned · early look", tint: "#a855f7" },
  { id: "review", title: "REVIEW", hint: "reviewing for someone", tint: "#f472b6" },
];

const ALL_COLUMNS = [...MINE_COLUMNS, ...WATCH_COLUMNS];
const COLUMN_TINT = Object.fromEntries(ALL_COLUMNS.map((c) => [c.id, c.tint]));
const MINE_IDS = new Set(MINE_COLUMNS.map((c) => c.id));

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

function taskToAgent(task, hud, columnOverride) {
  const sinceMs = Date.parse(task.updatedAt ?? 0);
  const column = columnOverride ?? task.phase;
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
    column,
    column_tint: COLUMN_TINT[column] ?? null,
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
    if (agent.demo) return;
    window.dispatchEvent(
      new CustomEvent("jarvis:select-task", {
        detail: { key, openPipeline: true },
      }),
    );
  });
  if (agent.demo) {
    el.classList.add("demo");
    el.setAttribute("aria-label", `${key} (demo)`);
    el.title = "Demo card";
  }
  rec = { el, canvas: el.querySelector("canvas"), agent, column: agent.column };
  cards.set(key, rec);
  return rec;
}

function buildColumn(col, list) {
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
  return colEl;
}

function buildLane({ id, title, columns, byCol }) {
  const lane = document.createElement("section");
  lane.className = `board-lane board-lane-${id}`;
  lane.dataset.lane = id;

  const label = document.createElement("header");
  label.className = "board-lane-head";
  label.innerHTML = `<p class="board-lane-title"></p>`;
  label.querySelector(".board-lane-title").textContent = title;

  const grid = document.createElement("div");
  grid.className = "board-lane-columns";
  grid.style.setProperty("--lane-cols", String(columns.length));
  for (const col of columns) {
    grid.appendChild(buildColumn(col, byCol[col.id] || []));
  }

  lane.appendChild(label);
  lane.appendChild(grid);
  return lane;
}

/** Demo cards so Watch lanes are visible before real watch data exists. */
function watchDemoAgents() {
  const now = Date.now() / 1000;
  return [
    {
      task: "OPS-12",
      name: "OPS-12",
      id: "watch-ops-12",
      kind: "copilot",
      state: "idle",
      detail: "Explore water intake API",
      since: now - 420,
      column: "analysis",
      column_tint: COLUMN_TINT.analysis,
      demo: true,
    },
    {
      task: "PROJ-44",
      name: "PROJ-44",
      id: "watch-proj-44",
      kind: "claude",
      state: "waiting",
      detail: "Spike offline sync notes",
      since: now - 90,
      column: "analysis",
      column_tint: COLUMN_TINT.analysis,
      demo: true,
    },
    {
      task: "OPS-9",
      name: "OPS-9",
      id: "watch-ops-9",
      kind: "copilot",
      state: "working",
      detail: "PR review · auth middleware",
      since: now - 180,
      column: "review",
      column_tint: COLUMN_TINT.review,
      demo: true,
    },
    {
      task: "PROJ-18",
      name: "PROJ-18",
      id: "watch-proj-18",
      kind: "grok",
      state: "waiting",
      detail: "Need second pass on PDF",
      since: now - 1200,
      column: "review",
      column_tint: COLUMN_TINT.review,
      demo: true,
    },
  ];
}

function renderBoardDom() {
  if (!boardEl) return;
  const byCol = Object.fromEntries(ALL_COLUMNS.map((c) => [c.id, []]));
  for (const a of agents) {
    if (!byCol[a.column]) byCol[a.column] = [];
    byCol[a.column].push(a);
  }

  const frag = document.createDocumentFragment();
  frag.appendChild(
    buildLane({
      id: "mine",
      title: "MINE",
      columns: MINE_COLUMNS,
      byCol,
    }),
  );

  const split = document.createElement("div");
  split.className = "board-split";
  split.setAttribute("aria-hidden", "true");
  frag.appendChild(split);

  frag.appendChild(
    buildLane({
      id: "watch",
      title: "WATCH",
      columns: WATCH_COLUMNS,
      byCol,
    }),
  );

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
 * Update board from pipeline + optional watch lists.
 * @param {Array} list assigned tasks (mine phases)
 * @param {(task) => string} hudStateFn
 * @param {string|null} selected
 * @param {{ analysis?: Array, review?: Array }} [watch]
 */
export function updateBoard(list, hudStateFn, selected, watch = {}) {
  selectedKey = selected ?? null;
  const mine = (list ?? [])
    .filter((task) => MINE_IDS.has(task.phase))
    .map((task) => taskToAgent(task, hudStateFn(task)));
  const analysis = (watch.analysis ?? []).map((task) =>
    taskToAgent(task, hudStateFn(task), "analysis"),
  );
  const review = (watch.review ?? []).map((task) =>
    taskToAgent(task, hudStateFn(task), "review"),
  );
  const watchAgents =
    analysis.length || review.length ? [...analysis, ...review] : watchDemoAgents();
  const next = [...mine, ...watchAgents];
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
