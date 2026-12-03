/** LED board — Mine + Watch; cards from Observer-shaped /api/subtasks. */

const MINE_COLUMNS = [
  { id: "open", title: "OPEN", hint: "plan · clarify", tint: "#59CEF8" },
  { id: "implement", title: "IMPLEMENT", hint: "code · draft PR", tint: "#3b82f6" },
  { id: "verification", title: "VERIFY", hint: "self-review · CI", tint: "#14b8a6" },
  { id: "pr-maintain", title: "MAINTAIN", hint: "comments · approvals", tint: "#f59e0b" },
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
const cards = new Map(); // card.key -> record
let agents = [];
let boardVisible = false;
let rafId = 0;
let selectedTaskKey = null;

function providerKind(provider) {
  const p = String(provider ?? "").toLowerCase();
  if (p.includes("copilot")) return "copilot";
  if (p.includes("grok")) return "grok";
  if (p.includes("claude") || p.includes("anthropic")) return "claude";
  return "other";
}

function prBadge(prUrl) {
  if (typeof prUrl !== "string" || !/^https?:\/\//i.test(prUrl)) return null;
  try {
    const url = new URL(prUrl);
    const number =
      url.pathname.match(/\/pull-requests\/(\d+)(?:\/|$)/)?.[1] ??
      url.pathname.match(/\/pull\/(\d+)(?:\/|$)/)?.[1];
    return { label: number ? `#${number}` : "PR", url: url.href };
  } catch {
    return null;
  }
}

function cardLabel(card) {
  const hideDefault =
    card.subtask === "default" && Number(card.task_subtask_count) === 1;
  return hideDefault ? String(card.task) : `${card.task}: ${card.subtask}`;
}

function cardToAgent(card) {
  const state = card.activity?.state || "idle";
  const sinceMs = Date.parse(card.activity?.since ?? card.updatedAt ?? 0);
  const session = (card.sessions ?? []).find((s) => !s.ended) ?? card.sessions?.[0];
  const kind = card.kind || providerKind(session?.provider);
  const holdOff = card.auto_dispatch?.enabled === false || state === "hold";
  return {
    key: card.key,
    task: card.task,
    name: card.task,
    id: card.key,
    kind,
    state,
    detail: String(card.title ?? "").slice(0, 40),
    since: Number.isFinite(sinceMs) ? sinceMs / 1000 : Date.now() / 1000,
    column: card.phase,
    column_tint: COLUMN_TINT[card.phase] ?? null,
    holdNext: holdOff,
    phase: card.phase,
    project: card.project || "—",
    repo: card.repository || card.project || "—",
    subtask: cardLabel(card),
    issueUrl: typeof card.jira_url === "string" ? card.jira_url : null,
    pr: prBadge(card.pr),
    auto_dispatch: card.auto_dispatch ?? { enabled: !holdOff, available: true },
    demo: Boolean(card.demo),
  };
}

function syncCardChrome(rec) {
  const a = rec.agent;
  if (rec.projectEl) rec.projectEl.textContent = a.project || "—";
  if (rec.repoEl) rec.repoEl.textContent = a.repo || "—";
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
  if (rec.badgeEl) {
    const pr = a.pr;
    rec.badgeEl.hidden = !pr;
    if (pr) {
      rec.badgeEl.textContent = pr.label;
      rec.badgeEl.title = pr.url ? `Open PR ${pr.label}` : pr.label;
      if (pr.url) {
        rec.badgeEl.href = pr.url;
        rec.badgeEl.target = "_blank";
        rec.badgeEl.rel = "noopener noreferrer";
      } else {
        rec.badgeEl.removeAttribute("href");
        rec.badgeEl.removeAttribute("target");
      }
    }
  }

  const btn = rec.pauseBtn;
  if (!btn) return;
  const paused = Boolean(a.holdNext);
  const merged = a.phase === "merged" || a.demo;
  btn.hidden = merged;
  // Green/on = running allowed; red/off = hold.
  btn.classList.toggle("on", !paused);
  btn.classList.toggle("off", paused);
  btn.setAttribute("aria-checked", String(!paused));
  btn.title = paused
    ? "Resume automatic Jarvis actions"
    : "Pause further agent launches on this task";
  rec.wrap.classList.toggle("paused", paused && !merged);
  rec.wrap.classList.toggle("on", a.task === selectedTaskKey);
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
    <header class="card-meta-head">
      <span class="card-project"></span>
      <span class="card-repo"></span>
    </header>
    <a class="card-subtask"></a>
    <div class="card-stage">
      <canvas class="agent-canvas" width="200" height="190"></canvas>
    </div>
    <div class="card-foot">
      <canvas class="agent-status" width="144" height="21"></canvas>
      <a class="card-badge" hidden></a>
    </div>`;

  const openTask = () => {
    if (agent.demo) return;
    window.dispatchEvent(
      new CustomEvent("jarvis:select-task", {
        detail: { key: agent.task, openPipeline: true },
      }),
    );
  };
  el.addEventListener("click", (event) => {
    if (event.target.closest("a, button, label")) return;
    openTask();
  });
  el.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openTask();
    }
  });

  const pauseBtn = document.createElement("button");
  pauseBtn.type = "button";
  pauseBtn.className = "card-pause off";
  pauseBtn.setAttribute("role", "switch");
  pauseBtn.setAttribute("aria-label", "Pause further work");
  pauseBtn.innerHTML = `<span class="card-pause-track" aria-hidden="true"><span class="card-pause-knob"></span></span>`;
  pauseBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (agent.demo) return;
    const current = cards.get(key)?.agent;
    window.dispatchEvent(
      new CustomEvent("jarvis:hold-task", {
        detail: { key: agent.task, holdNext: !current?.holdNext },
      }),
    );
  });

  if (agent.demo) {
    wrap.classList.add("demo");
    el.setAttribute("aria-label", `${agent.task} (demo)`);
    el.title = "Demo card";
  }

  el.querySelector(".card-stage").appendChild(pauseBtn);
  wrap.appendChild(el);
  rec = {
    wrap,
    el,
    pauseBtn,
    canvas: el.querySelector(".agent-canvas"),
    statusCanvas: el.querySelector(".agent-status"),
    projectEl: el.querySelector(".card-project"),
    repoEl: el.querySelector(".card-repo"),
    subtaskEl: el.querySelector(".card-subtask"),
    badgeEl: el.querySelector(".card-badge"),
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
    for (const a of list) stack.appendChild(ensureCard(a).wrap);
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

function watchDemoCards() {
  const now = new Date().toISOString();
  return [
    {
      key: "OPS-12:default",
      task: "OPS-12",
      title: "Explore water intake API",
      subtask: "default",
      phase: "analysis",
      project: "ops",
      repository: "ops",
      jira_url: null,
      pr: null,
      activity: { state: "idle", since: now },
      hold: null,
      sessions: [],
      kind: "copilot",
      auto_dispatch: { enabled: true, available: false },
      task_subtask_count: 1,
      demo: true,
    },
    {
      key: "PROJ-44:default",
      task: "PROJ-44",
      title: "Spike offline sync notes",
      subtask: "default",
      phase: "analysis",
      project: "proj",
      repository: "proj",
      jira_url: null,
      pr: null,
      activity: { state: "waiting", since: now },
      hold: null,
      sessions: [],
      kind: "claude",
      auto_dispatch: { enabled: true, available: false },
      task_subtask_count: 1,
      demo: true,
    },
    {
      key: "OPS-9:default",
      task: "OPS-9",
      title: "Auth middleware review",
      subtask: "default",
      phase: "review",
      project: "ops",
      repository: "ops",
      jira_url: null,
      pr: "https://example.com/pull/9",
      activity: { state: "working", since: now },
      hold: null,
      sessions: [],
      kind: "copilot",
      auto_dispatch: { enabled: true, available: false },
      task_subtask_count: 1,
      demo: true,
    },
    {
      key: "PROJ-18:default",
      task: "PROJ-18",
      title: "Second pass on PDF",
      subtask: "default",
      phase: "review",
      project: "proj",
      repository: "proj",
      jira_url: null,
      pr: null,
      activity: { state: "waiting", since: now },
      hold: null,
      sessions: [],
      kind: "grok",
      auto_dispatch: { enabled: true, available: false },
      task_subtask_count: 1,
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
 * Update board from Observer-shaped /api/subtasks payload.
 * @param {{ cards?: Array, columns?: Array }} payload
 * @param {string|null} selected issue key (task), not card key
 * @param {{ analysis?: Array, review?: Array }} [watch]
 */
export function updateBoard(payload, selected, watch = {}) {
  selectedTaskKey = selected ?? null;
  const rawCards = Array.isArray(payload?.cards) ? payload.cards : [];
  const mine = rawCards
    .filter((c) => MINE_IDS.has(c.phase))
    .map(cardToAgent);
  const analysis = (watch.analysis ?? []).map(cardToAgent);
  const review = (watch.review ?? []).map(cardToAgent);
  const watchAgents =
    analysis.length || review.length
      ? [...analysis, ...review]
      : watchDemoCards().map(cardToAgent);
  const next = [...mine, ...watchAgents];
  const dump = JSON.stringify(
    next.map((a) => [
      a.key,
      a.column,
      a.state,
      a.kind,
      a.holdNext,
      a.project,
      a.repo,
      a.subtask,
      a.issueUrl,
      a.pr?.label,
      a.pr?.url,
    ]),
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

window.addEventListener("jarvis:chrome", (event) => {
  const detail = event.detail ?? {};
  setVisible(detail.mode === "run" && detail.runPane === "board" && !detail.booting);
});

if (location.pathname.startsWith("/board")) {
  setVisible(true);
}
