/** LED board — Mine + Watch; cards from the board client (no URLs here). */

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
const WATCH_IDS = new Set(WATCH_COLUMNS.map((c) => c.id));

const boardEl = document.getElementById("board");
const cards = new Map(); // card.key -> record
let agents = [];
let boardVisible = false;
let rafId = 0;
let selectedCardKey = null;
let boardUi = { status: "loading", error: null };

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

function pauseAction(card) {
  return (card.actions ?? []).find((a) => a.id === "pause") ?? null;
}

/** Where a mine-phase card sits: confirmed Mine, read-only preview, or hidden. */
function mineLane(card) {
  if (!MINE_IDS.has(card.phase)) return null;
  if (card.assigned === true && card.retained !== true) return "mine";
  if (card.assigned === null || card.retained === true) return "preview";
  return null;
}

function cardToAgent(card) {
  const state = card.activity?.state || "idle";
  const sinceMs = Date.parse(card.activity?.since ?? card.updatedAt ?? 0);
  const session = (card.sessions ?? []).find((s) => !s.ended) ?? card.sessions?.[0];
  const kind = card.kind || providerKind(session?.provider);
  const lane = WATCH_IDS.has(card.phase) ? "watch" : mineLane(card);
  const preview = lane === "preview";
  // Preview is read-only: never surface write actions.
  const pause = preview ? null : pauseAction(card);
  const holdOff = pause
    ? Boolean(pause.holdNext) || pause.label === "Resume"
    : state === "hold";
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
    holdNext: holdOff,
    phase: card.phase,
    assigned: card.assigned === true ? true : card.assigned === false ? false : null,
    retained: card.retained === true,
    lane,
    preview,
    project: card.project || "—",
    repo: card.repository || card.project || "—",
    subtask: cardLabel(card),
    issueUrl: typeof card.jira_url === "string" ? card.jira_url : null,
    pr: prBadge(card.pr),
    actions: preview ? [] : card.actions ?? [],
    pause,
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

  if (rec.unverifiedEl) {
    const show = Boolean(a.preview);
    rec.unverifiedEl.hidden = !show;
    if (show) {
      rec.unverifiedEl.textContent = "przypisanie niesprawdzone";
    }
  }
  rec.wrap.classList.toggle("preview", Boolean(a.preview));
  rec.wrap.classList.toggle("retained", Boolean(a.retained));

  const btn = rec.pauseBtn;
  if (!btn) return;
  const pause = a.pause;
  if (!pause) {
    btn.hidden = true;
    btn.disabled = true;
    rec.wrap.classList.toggle("paused", false);
  } else {
    btn.hidden = false;
    btn.disabled = !pause.enabled;
    const paused = Boolean(a.holdNext);
    btn.classList.toggle("on", !paused);
    btn.classList.toggle("off", paused);
    btn.setAttribute("aria-checked", String(!paused));
    btn.title = pause.enabled
      ? paused
        ? "Resume automatic Jarvis actions"
        : "Pause further agent launches on this task"
      : pause.reason || "Action unavailable";
    rec.wrap.classList.toggle("paused", paused);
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
    <header class="card-meta-head">
      <span class="card-project"></span>
      <span class="card-repo"></span>
    </header>
    <a class="card-subtask"></a>
    <p class="card-unverified" hidden></p>
    <div class="card-stage">
      <canvas class="agent-canvas" width="200" height="190"></canvas>
    </div>
    <div class="card-foot">
      <canvas class="agent-status" width="144" height="21"></canvas>
      <a class="card-badge" hidden></a>
    </div>`;

  const openCard = () => {
    window.dispatchEvent(
      new CustomEvent("jarvis:select-card", {
        detail: { cardKey: agent.key, openPipeline: true },
      }),
    );
  };
  el.addEventListener("click", (event) => {
    if (event.target.closest("a, button, label")) return;
    openCard();
  });
  el.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openCard();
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
    const current = cards.get(key)?.agent;
    if (!current?.pause) return;
    window.dispatchEvent(
      new CustomEvent("jarvis:card-action", {
        detail: {
          cardKey: key,
          actionId: "pause",
          holdNext: !current.holdNext,
        },
      }),
    );
  });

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
    unverifiedEl: el.querySelector(".card-unverified"),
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
  return byCol;
}

function renderBoardDom() {
  if (!boardEl) return;
  const mineByCol = laneByCol("mine", MINE_COLUMNS);
  const previewByCol = laneByCol("preview", MINE_COLUMNS);
  const watchByCol = laneByCol("watch", WATCH_COLUMNS);
  const hasPreview = agents.some((a) => a.lane === "preview");

  const frag = document.createDocumentFragment();
  const banner = statusBanner();
  if (banner) frag.appendChild(banner);

  frag.appendChild(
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
    frag.appendChild(previewSplit);
    frag.appendChild(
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
  frag.appendChild(split);

  frag.appendChild(
    buildLane({
      id: "watch",
      title: "WATCH",
      columns: WATCH_COLUMNS,
      byCol: watchByCol,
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
 * Update board from a normalized board client snapshot.
 * @param {{ status: string, error?: object|null, payload?: { cards?: Array }|null }} state
 * @param {string|null} selected opaque card.key
 */
export function updateBoard(state, selected) {
  selectedCardKey = selected ?? null;
  boardUi = {
    status: state?.status || "loading",
    error: state?.error ?? null,
  };
  const rawCards = Array.isArray(state?.payload?.cards) ? state.payload.cards : [];
  const next = rawCards
    .filter((c) => {
      if (WATCH_IDS.has(c.phase)) return true;
      return mineLane(c) != null;
    })
    .map(cardToAgent);
  const dump = JSON.stringify(
    [
      boardUi.status,
      boardUi.error?.message ?? "",
      next.map((a) => [
        a.key,
        a.column,
        a.lane,
        a.assigned,
        a.retained,
        a.state,
        a.kind,
        a.holdNext,
        a.project,
        a.repo,
        a.subtask,
        a.issueUrl,
        a.pr?.label,
        a.pr?.url,
        a.pause?.enabled,
        a.pause?.reason,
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

window.addEventListener("jarvis:chrome", (event) => {
  const detail = event.detail ?? {};
  setVisible(detail.mode === "run" && detail.runPane === "board" && !detail.booting);
});

if (location.pathname.startsWith("/board")) {
  setVisible(true);
}
