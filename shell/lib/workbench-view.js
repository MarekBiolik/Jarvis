/**
 * Read-only Workbench presentation: Unknown vs empty, warnings, orphans, recorded sessions.
 */

const UNKNOWN = "Unknown";
const TINTS = ["#59cef8", "#34d048", "#e0a050"];
const DIRTY_KEYS = ["staged", "unstaged", "untracked", "conflicted"];

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function isWorkbenchPayload(data) {
  if (!data || typeof data !== "object") return false;
  if (!Array.isArray(data.projects)) return false;
  if (data.warnings != null && !Array.isArray(data.warnings)) return false;
  return true;
}

export function isEmptyWorkbench(payload) {
  if (!payload || !Array.isArray(payload.projects) || payload.projects.length) return false;
  if (payload.orphans == null || typeof payload.orphans !== "object") return false;
  if (!Array.isArray(payload.orphans.worktrees) || payload.orphans.worktrees.length) return false;
  if (!Array.isArray(payload.orphans.labs) || payload.orphans.labs.length) return false;
  if (!Array.isArray(payload.unattributedLabs) || payload.unattributedLabs.length) return false;
  return true;
}

export function scalar(value) {
  if (value == null || value === "") return UNKNOWN;
  return String(value);
}

export function formatBlocked(blocked) {
  if (blocked == null) return UNKNOWN;
  return blocked ? "blocked" : "clear";
}

export function probeFailed(checkout) {
  const status = checkout?.registryStatus;
  return status == null || ["error", "failed", "unknown"].includes(String(status));
}

export function gitOf(checkout) {
  if (probeFailed(checkout) || checkout?.git == null) return null;
  return checkout.git;
}

export function existsLabel(checkout) {
  if (probeFailed(checkout) || checkout?.exists == null) return UNKNOWN;
  return checkout.exists ? "Present" : "Absent";
}

export function pathBasename(pathValue) {
  if (pathValue == null || pathValue === "") return null;
  const normalized = String(pathValue).replace(/\\/g, "/").replace(/\/+$/, "");
  if (!normalized) return null;
  const parts = normalized.split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

export function formatPr(pr) {
  if (pr == null) return { kind: "unknown", text: UNKNOWN };
  if (typeof pr === "string") {
    if (/^https?:\/\//i.test(pr)) return { kind: "link", text: pr, href: pr };
    return { kind: "text", text: pr };
  }
  const number = pr.number != null ? `#${pr.number}` : null;
  const title = pr.title || pr.label || null;
  const text = number || title;
  const href = typeof pr.url === "string" && /^https?:\/\//i.test(pr.url) ? pr.url : null;
  if (!text && !href) return { kind: "unknown", text: UNKNOWN };
  if (href) return { kind: "link", text: text || href, href };
  return { kind: "text", text: text || UNKNOWN };
}

/** Live branch label: named branch, detached HEAD, or Unknown. */
export function liveBranchLabel(git) {
  if (git == null) return { kind: "unknown", text: UNKNOWN };
  if (git.branch == null || git.branch === "") return { kind: "detached", text: "detached HEAD" };
  return { kind: "branch", text: String(git.branch) };
}

/**
 * Compact Git status. Never reports clean/synchronized when any dirty or ahead/behind value is unknown.
 * Ahead/behind are last locally known upstream state.
 */
export function formatGitStatus(git) {
  if (git == null) {
    return { kind: "unknown", text: "Git state unknown", parts: [] };
  }
  const dirty = git.dirty;
  if (dirty == null) {
    return { kind: "unknown", text: "Git state unknown", parts: [] };
  }

  const parts = [];
  let dirtyUnknown = false;
  let allDirtyZero = true;
  for (const key of DIRTY_KEYS) {
    const value = dirty[key];
    if (value == null) {
      dirtyUnknown = true;
      continue;
    }
    if (value !== 0) {
      allDirtyZero = false;
      parts.push(`${key} ${value}`);
    }
  }

  const ahead = git.ahead;
  const behind = git.behind;
  const aheadBehindKnown = ahead != null && behind != null;
  if (aheadBehindKnown) {
    if (ahead !== 0) parts.push(`ahead ${ahead}`);
    if (behind !== 0) parts.push(`behind ${behind}`);
  }

  if (dirtyUnknown || !aheadBehindKnown) {
    const detail = parts.length ? parts.join(" · ") : null;
    return {
      kind: "unknown",
      text: detail ? `Git partially unknown · ${detail}` : "Git state unknown",
      parts,
      note: "Ahead/behind reflect the last locally known upstream state, not a fetch.",
    };
  }

  if (allDirtyZero && ahead === 0 && behind === 0) {
    return {
      kind: "clean",
      text: "clean, synchronized",
      parts: [],
      note: "Ahead/behind reflect the last locally known upstream state, not a fetch.",
    };
  }

  return {
    kind: "dirty",
    text: parts.join(" · ") || "changed",
    parts,
    note: "Ahead/behind reflect the last locally known upstream state, not a fetch.",
  };
}

export function sortSessions(sessions) {
  if (!Array.isArray(sessions)) return [];
  return [...sessions].sort((a, b) => {
    const ta = Date.parse(a?.lastModifiedAt ?? "");
    const tb = Date.parse(b?.lastModifiedAt ?? "");
    const aOk = Number.isFinite(ta);
    const bOk = Number.isFinite(tb);
    if (!aOk && !bOk) return 0;
    if (!aOk) return 1;
    if (!bOk) return -1;
    return tb - ta;
  });
}

export function formatSessionWhen(value) {
  if (value == null || value === "") return UNKNOWN;
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return UNKNOWN;
  return date.toLocaleString();
}

function indexLabsById(payload) {
  const map = new Map();
  for (const project of payload?.projects ?? []) {
    for (const task of project.tasks ?? []) {
      for (const sub of task.subtasks ?? []) {
        for (const lab of sub.labs ?? []) {
          if (lab?.id) map.set(lab.id, { taskKey: task.key, subtask: sub.title || sub.id || "Subtask", lab });
        }
      }
      for (const lab of task.labs ?? []) {
        if (lab?.id && !map.has(lab.id)) {
          map.set(lab.id, { taskKey: task.key, subtask: null, lab });
        }
      }
    }
  }
  return map;
}

function unkHtml() {
  return `<span class="wb-unk">${UNKNOWN}</span>`;
}

function knownHtml(value) {
  return value == null || value === "" ? unkHtml() : escapeHtml(String(value));
}

function dashHtml() {
  return `<span class="wb-quiet">—</span>`;
}

function pillHtml(status) {
  if (status == null || status === "") return unkHtml();
  const key = String(status).toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return `<span class="wb-pill ${escapeHtml(key)}">${escapeHtml(status)}</span>`;
}

function blockedHtml(blocked) {
  const label = formatBlocked(blocked);
  if (label === UNKNOWN) return unkHtml();
  if (label === "blocked") return `<span class="wb-pill blocked">blocked</span>`;
  return `<span class="wb-quiet">clear</span>`;
}

function prHtml(pr) {
  const formatted = formatPr(pr);
  if (formatted.kind === "unknown") return unkHtml();
  if (formatted.kind === "link") {
    return `<a href="${escapeHtml(formatted.href)}" rel="noopener noreferrer" target="_blank">${escapeHtml(formatted.text)}</a>`;
  }
  return escapeHtml(formatted.text);
}

function pathHtml(pathValue) {
  const base = pathBasename(pathValue);
  if (base == null) return unkHtml();
  const full = String(pathValue);
  return `<span class="wb-path">
    <span class="wb-path-base">${escapeHtml(base)}</span>
    <details class="wb-path-full">
      <summary>Full path</summary>
      <code>${escapeHtml(full)}</code>
    </details>
    <button type="button" class="wb-btn wb-copy" data-wb-copy data-path="${escapeHtml(full)}">Copy</button>
  </span>`;
}

function liveBranchHtml(checkout) {
  const git = gitOf(checkout);
  if (git == null) return { html: unkHtml(), label: null, kind: "unknown" };
  const live = liveBranchLabel(git);
  return { html: escapeHtml(live.text), label: live.text, kind: live.kind };
}

function branchMismatchHtml(checkout, live) {
  const recorded = checkout.recordedBranch;
  if (recorded == null || recorded === "") return "";
  if (live.kind === "unknown") return "";
  const liveText = live.kind === "detached" ? "detached HEAD" : live.label;
  if (liveText === recorded) return "";
  return `<p class="wb-inline-warn" role="status">Branch mismatch: live ${escapeHtml(liveText)} · recorded ${escapeHtml(recorded)}</p>`;
}

function gitStatusHtml(git) {
  const status = formatGitStatus(git);
  const note = status.note
    ? `<span class="wb-caveat">${escapeHtml(status.note)}</span>`
    : "";
  if (status.kind === "clean") {
    return `<span class="wb-git-status">${escapeHtml(status.text)}</span> ${note}`;
  }
  if (status.kind === "unknown") {
    return `<span class="wb-git-status wb-unk">${escapeHtml(status.text)}</span> ${note}`;
  }
  return `<span class="wb-git-status">${escapeHtml(status.text)}</span> ${note}`;
}

function gitExtrasHtml(git) {
  return `<details class="wb-git-extra">
    <summary>Upstream and commit</summary>
    <div class="wb-facts">
      <div><dt>Upstream</dt><dd>${git?.upstream == null || git.upstream === "" ? unkHtml() : escapeHtml(git.upstream)}</dd></div>
      <div><dt>Head</dt><dd>${git?.head == null || git.head === "" ? unkHtml() : escapeHtml(git.head)}</dd></div>
    </div>
  </details>`;
}

function gitBranchHtml(checkout) {
  const live = liveBranchHtml(checkout);
  const git = gitOf(checkout);
  if (git == null) return live.html;
  const status = formatGitStatus(git);
  const short = status.kind === "clean"
    ? "clean"
    : status.kind === "unknown"
      ? UNKNOWN
      : status.parts.slice(0, 2).join(" · ") || status.text;
  return `${live.html} <span class="wb-quiet">${escapeHtml(short)}</span>`;
}

function branchCell(checkouts) {
  if (checkouts == null) return unkHtml();
  if (!checkouts.length) return dashHtml();
  const first = checkouts.find((checkout) => gitOf(checkout) != null) ?? checkouts[0];
  const more = checkouts.length > 1 ? ` <span class="wb-quiet">· ${checkouts.length}</span>` : "";
  const fail = checkouts.some((checkout) => gitOf(checkout) == null) ? ` ${unkHtml()}` : "";
  return `<span class="wb-clip">${gitBranchHtml(first)}${more}${fail}</span>`;
}

function labCell(labs) {
  if (labs == null) return unkHtml();
  if (!labs.length) return dashHtml();
  const name = labs[0].project || labs[0].id;
  const state = labs[0].state == null ? unkHtml() : escapeHtml(labs[0].state);
  const more = labs.length > 1 ? ` <span class="wb-quiet">· ${labs.length}</span>` : "";
  return `<span class="wb-clip">${knownHtml(name)} <span class="wb-quiet">${state}</span>${more}</span>`;
}

function sessionCell(sessions) {
  if (sessions == null) return unkHtml();
  if (!sessions.length) return dashHtml();
  return sessions.length === 1 ? "1 session" : `${sessions.length} sessions`;
}

function boolLabel(value) {
  if (value == null) return UNKNOWN;
  return value ? "yes" : "no";
}

function ownerHtml(lab) {
  if (lab.ownerStatus === "not-applicable") {
    return `<span class="wb-quiet">not-applicable</span>`;
  }
  if (lab.owner == null && lab.ownerStatus == null) return unkHtml();
  return `${knownHtml(lab.owner)} · ${knownHtml(lab.ownerStatus)}`;
}

function linkHtml(link) {
  const label = link?.label == null || link.label === "" ? UNKNOWN : String(link.label);
  const url = link?.url;
  if (typeof url === "string" && /^https?:\/\//i.test(url)) {
    return `<a href="${escapeHtml(url)}" rel="noopener noreferrer" target="_blank">${escapeHtml(label)}</a>`;
  }
  return `${escapeHtml(label)} · ${url == null || url === "" ? UNKNOWN : escapeHtml(url)}`;
}

function checkoutDetail(checkout) {
  const git = gitOf(checkout);
  const live = liveBranchHtml(checkout);
  const missing = !probeFailed(checkout) && checkout.exists === false;
  const warnings = [];
  if (missing) {
    warnings.push(`<p class="wb-inline-warn" role="status">Checkout is missing.</p>`);
  }
  const mismatch = branchMismatchHtml(checkout, live);
  if (mismatch) warnings.push(mismatch);

  return `<div class="wb-checkout">
    ${warnings.join("")}
    <div class="wb-facts">
      <div><dt>Path</dt><dd>${pathHtml(checkout.path)}</dd></div>
      <div><dt>Live branch</dt><dd>${live.html}</dd></div>
      <div><dt>Git</dt><dd>${gitStatusHtml(git)}</dd></div>
    </div>
    ${gitExtrasHtml(git)}
  </div>`;
}

function serviceDetail(service) {
  const ports = service.ports == null
    ? unkHtml()
    : service.ports.length
      ? service.ports.map((port) => {
        const host = port.hostIp == null && port.hostPort == null
          ? UNKNOWN
          : `${port.hostIp == null ? UNKNOWN : port.hostIp}:${port.hostPort == null ? UNKNOWN : port.hostPort}`;
        return `${port.container == null ? UNKNOWN : port.container} → ${host}`;
      }).map((line) => escapeHtml(line)).join(", ")
      : dashHtml();
  return `<li><strong>${knownHtml(service.name || service.id)}</strong>
    · state ${knownHtml(service.state)}
    · health ${service.health == null ? unkHtml() : escapeHtml(service.health)}
    · started ${knownHtml(service.startedAt)}
    · finished ${knownHtml(service.finishedAt)}
    · ports ${ports}</li>`;
}

function labDetail(lab) {
  const services = lab.services == null
    ? unkHtml()
    : lab.services.length
      ? `<ul class="wb-services">${lab.services.map(serviceDetail).join("")}</ul>`
      : `<p class="wb-quiet">No services</p>`;
  const links = lab.links == null
    ? unkHtml()
    : lab.links.length
      ? `<p class="wb-links">${lab.links.map(linkHtml).join(" · ")}</p>`
      : `<p class="wb-quiet">No links</p>`;
  const roots = lab.roots == null
    ? unkHtml()
    : lab.roots.length
      ? escapeHtml(lab.roots.join(", "))
      : dashHtml();
  return `<article class="wb-lab">
    <h4>${knownHtml(lab.project || lab.id)}</h4>
    <div class="wb-facts">
      <div><dt>Id</dt><dd>${knownHtml(lab.id)}</dd></div>
      <div><dt>Kind</dt><dd>${knownHtml(lab.kind)}</dd></div>
      <div><dt>Roots</dt><dd>${roots}</dd></div>
      <div><dt>Owner</dt><dd>${ownerHtml(lab)}</dd></div>
      <div><dt>Attribution</dt><dd>${knownHtml(lab.attribution)}</dd></div>
      <div><dt>State</dt><dd>${knownHtml(lab.state)}</dd></div>
    </div>
    ${services}
    ${links}
  </article>`;
}

function labsBlock(labs) {
  if (labs == null) {
    return `<p class="wb-unk" role="status">Docker data unavailable</p>`;
  }
  if (!labs.length) return `<p class="wb-quiet">No labs</p>`;
  return labs.map(labDetail).join("");
}

function chatJumpHtml(session, cardKey, chatEnabled) {
  if (!chatEnabled || !cardKey || !session?.sessionId) return "";
  return `<button type="button" class="chat-jump" data-session-chat="${escapeHtml(session.sessionId)}" data-card-key="${escapeHtml(cardKey)}" aria-label="Open in Chat">Chat</button>`;
}

function sessionRow(session, cardKey, chatEnabled) {
  return `<li class="wb-session-row">
    <div class="wb-session-main">
      <strong>${knownHtml(session.status)}</strong>
      · ${escapeHtml(formatSessionWhen(session.lastModifiedAt))}
      · current ${escapeHtml(boolLabel(session.current))}
      · retired ${escapeHtml(boolLabel(session.retired))}
      · reason ${knownHtml(session.reason)}
      · session ${knownHtml(session.sessionId)}
    </div>
    ${chatJumpHtml(session, cardKey, chatEnabled)}
  </li>`;
}

function sessionsBlock(sessions, cardKey, chatEnabled) {
  if (sessions == null) {
    return `<details class="wb-sessions-block"><summary><span class="wb-unk">${UNKNOWN}</span> sessions</summary><p class="wb-unk">${UNKNOWN}</p></details>`;
  }
  const count = sessions.length === 1 ? "1 session" : `${sessions.length} sessions`;
  if (!sessions.length) {
    return `<details class="wb-sessions-block"><summary>${escapeHtml(count)}</summary><p class="wb-quiet">None</p></details>`;
  }
  const rows = sortSessions(sessions).map((session) => sessionRow(session, cardKey, chatEnabled)).join("");
  return `<details class="wb-sessions-block"><summary>${escapeHtml(count)}</summary><ul class="wb-sessions">${rows}</ul></details>`;
}

function subtaskRow(sub, chatEnabled) {
  const flag = sub.cancelled === true ? ` <span class="wb-quiet">cancelled</span>` : "";
  return `<div class="wb-childline">
    <span></span>
    <span class="wb-clip wb-name"><span class="wb-kind">sub</span>${escapeHtml(sub.title || sub.id || "Subtask")}${flag}</span>
    <span>${knownHtml(sub.phase)}</span>
    <span>${blockedHtml(sub.blocked)}</span>
    <span class="wb-clip">${prHtml(sub.pr)}</span>
    <span>${branchCell(sub.checkouts)}</span>
    <span>${labCell(sub.labs)}</span>
    <span class="wb-clip">${sessionCell(sub.sessions)}</span>
  </div>
  <div class="wb-detail">
    ${sub.checkouts == null ? `<p class="wb-unk">Checkouts ${UNKNOWN}</p>` : sub.checkouts.map(checkoutDetail).join("")}
    ${labsBlock(sub.labs)}
    ${sessionsBlock(sub.sessions, sub.cardKey, chatEnabled)}
  </div>`;
}

function metaLine(kind, parts) {
  return `<div class="wb-metaline"><span class="wb-kind">${escapeHtml(kind)}</span>${parts.map((part) => `<span>${part}</span>`).join("")}</div>`;
}

function checkedLabel(value) {
  if (value == null) return unkHtml();
  return value ? "checked out" : "not checked out";
}

function taskExtras(task) {
  const rows = [];
  if (task.unassignedCheckouts == null) rows.push(metaLine("unassigned", [unkHtml()]));
  else {
    for (const checkout of task.unassignedCheckouts) {
      const base = pathBasename(checkout.path);
      rows.push(metaLine("unassigned", [
        knownHtml(checkout.repository),
        gitBranchHtml(checkout),
        base == null ? unkHtml() : escapeHtml(base),
      ]));
      rows.push(`<div class="wb-detail">${checkoutDetail(checkout)}</div>`);
    }
  }
  if (task.labs == null) rows.push(metaLine("shared lab", [`<span class="wb-unk">Docker data unavailable</span>`]));
  else if (!task.labs.length) rows.push(metaLine("shared lab", [`<span class="wb-quiet">No labs</span>`]));
  else {
    for (const lab of task.labs) {
      rows.push(metaLine("shared lab", [knownHtml(lab.project || lab.id), knownHtml(lab.state)]));
      rows.push(`<div class="wb-detail">${labDetail(lab)}</div>`);
    }
  }
  if (task.scratchBranches == null) rows.push(metaLine("scratch", [unkHtml()]));
  else {
    for (const branch of task.scratchBranches) {
      rows.push(metaLine("scratch", [
        knownHtml(branch.repository),
        knownHtml(branch.branch),
        checkedLabel(branch.checkedOut),
        `head ${knownHtml(branch.head)}`,
      ]));
    }
  }
  return rows.join("");
}

function subHead() {
  return `<div class="wb-sheet-head"><span></span><span>Subtask</span><span>Phase</span><span>Blocked</span><span>PR</span><span>Branch</span><span>Labs</span><span>Recorded</span></div>`;
}

function taskBlock(task, chatEnabled) {
  const count = task.subtasks == null
    ? unkHtml()
    : task.subtasks.length === 1
      ? "1 subtask"
      : `${task.subtasks.length} subtasks`;
  const body = task.subtasks == null
    ? `${subHead()}<div class="wb-childline"><span></span><span class="wb-name">${unkHtml()}</span><span></span><span></span><span></span><span></span><span></span><span></span></div>`
    : task.subtasks.length
      ? `${subHead()}${task.subtasks.map((sub) => subtaskRow(sub, chatEnabled)).join("")}`
      : `<p class="wb-metaline wb-quiet">No subtasks</p>`;
  return `<details class="wb-task">
    <summary class="wb-taskline">
      <span class="wb-chev" aria-hidden="true"></span>
      <span class="wb-key">${escapeHtml(task.key)}</span>
      <span class="wb-title">${knownHtml(task.title)}</span>
      <span class="wb-grow"></span>
      ${pillHtml(task.status)}
      <span class="wb-count">${typeof count === "string" ? escapeHtml(count) : count}</span>
    </summary>
    ${body}
    ${taskExtras(task)}
  </details>`;
}

function projectName(project) {
  return project.id == null ? unkHtml() : escapeHtml(project.id);
}

function projectCards(projects, picked) {
  return projects.map((project, index) => {
    const id = `p${index}`;
    const tint = TINTS[index % TINTS.length];
    const count = project.tasks == null ? "unknown" : `${project.tasks.length} tasks`;
    const on = picked === id ? "on" : "";
    return `<button type="button" class="wb-proj ${on}" style="--wb-tint:${tint}" data-wb-pick="${id}">
      <span class="wb-pname">${projectName(project)}</span>
      <small>${escapeHtml(count)}</small>
    </button>`;
  }).join("");
}

function warningsHtml(warnings) {
  if (!Array.isArray(warnings) || !warnings.length) return "";
  return warnings.map((warning) =>
    `<div class="wb-warn" role="status"><strong>${escapeHtml(warning.source || "warning")}</strong><span>${escapeHtml(warning.message || UNKNOWN)}</span></div>`,
  ).join("");
}

function orphanLabHtml(lab, knownLabs) {
  const hit = lab?.id ? knownLabs.get(lab.id) : null;
  if (hit) {
    const where = hit.subtask
      ? `${escapeHtml(hit.taskKey)} · ${escapeHtml(hit.subtask)}`
      : escapeHtml(hit.taskKey);
    return `<div class="wb-obs"><span class="wb-kind">same lab</span><span>${knownHtml(lab.id)}</span><span>Already on ${where}</span></div>`;
  }
  return labDetail(lab);
}

function outsidePane(kind, payload) {
  if (kind === "orphans") {
    const trees = payload.orphans?.worktrees;
    const labs = payload.orphans?.labs;
    const knownLabs = indexLabsById(payload);
    const treeHtml = trees == null
      ? `<p class="wb-unk">${UNKNOWN}</p>`
      : trees.length
        ? trees.map((tree) =>
          `<div class="wb-obs"><span class="wb-kind">worktree</span><span>${knownHtml(tree.repository)}</span><span>${pathBasename(tree.path) == null ? unkHtml() : escapeHtml(pathBasename(tree.path))}</span><span>${knownHtml(tree.branch)}</span><span>${knownHtml(tree.head)}</span></div>`,
        ).join("")
        : `<p class="wb-quiet">None</p>`;
    const labHtml = labs == null
      ? `<p class="wb-unk">${UNKNOWN}</p>`
      : labs.length
        ? labs.map((lab) => orphanLabHtml(lab, knownLabs)).join("")
        : `<p class="wb-quiet">None</p>`;
    return `<h2>Orphan candidates</h2>
      <p class="wb-caveat">Observations only. Not projects.</p>
      <h3 class="wb-subhead">Worktrees</h3>${treeHtml}
      <h3 class="wb-subhead">Labs</h3>${labHtml}`;
  }
  const labs = payload.unattributedLabs;
  const labHtml = labs == null
    ? `<p class="wb-unk">${UNKNOWN}</p>`
    : labs.length
      ? labs.map(labDetail).join("")
      : `<p class="wb-quiet">None</p>`;
  return `<h2>Unattributed groups</h2>
    <p class="wb-caveat">Container groups with no project. Separate from orphan candidates.</p>
    ${labHtml}`;
}

function taskTable(project, chatEnabled) {
  const tasks = project.tasks;
  if (tasks == null) return unkHtml();
  if (!tasks.length) return `<p class="wb-quiet">No tasks</p>`;
  return tasks.map((task) => taskBlock(task, chatEnabled)).join("");
}

function railHtml(projects, { railOpen, picked }) {
  return `<aside class="wb-rail ${railOpen ? "" : "shut"}">
    <button type="button" class="wb-rail-toggle" data-wb-rail aria-expanded="${railOpen}" aria-label="${railOpen ? "Collapse projects" : "Expand projects"}">${railOpen ? "‹" : "›"}</button>
    <div class="wb-rail-body">
      <div class="wb-rail-projects">${projectCards(projects, picked)}</div>
      <div class="wb-rail-outside">
        <p class="wb-rail-kicker">Not projects</p>
        <button type="button" class="wb-outside ${picked === "orphans" ? "on" : ""}" data-wb-pick="orphans">Orphan candidates</button>
        <button type="button" class="wb-outside ${picked === "unattributed" ? "on" : ""}" data-wb-pick="unattributed">Unattributed groups</button>
      </div>
    </div>
  </aside>`;
}

/**
 * @param {object} payload
 * @param {{ railOpen?: boolean, picked?: string, chatEnabled?: boolean }} [ui]
 */
export function renderWorkbench(payload, ui = {}) {
  const railOpen = ui.railOpen !== false;
  const chatEnabled = ui.chatEnabled === true;
  const projects = Array.isArray(payload?.projects) ? payload.projects : [];
  const picked = ui.picked || (projects.length ? "p0" : "orphans");
  const toolbar = `<div class="wb-toolbar">
    <p class="wb-when">Snapshot ${escapeHtml(payload?.generatedAt ?? UNKNOWN)}</p>
    <button type="button" class="wb-btn" data-wb-refresh>Refresh</button>
  </div>`;

  if (isEmptyWorkbench(payload)) {
    return `${toolbar}${warningsHtml(payload.warnings)}<p class="wb-empty" role="status">No workbench data.</p>`;
  }

  let pane;
  if (picked === "orphans" || picked === "unattributed") {
    pane = outsidePane(picked, payload);
  } else {
    const index = Number(String(picked).replace(/^p/, ""));
    const project = projects[Number.isFinite(index) ? index : 0] ?? projects[0];
    if (!project) {
      pane = `<p class="wb-quiet">No projects</p>`;
    } else {
      const tint = TINTS[(Number.isFinite(index) ? index : 0) % TINTS.length];
      pane = `<h2 class="wb-project-title" style="color:${tint}">${projectName(project)}</h2>${taskTable(project, chatEnabled)}`;
    }
  }

  return `${toolbar}${warningsHtml(payload.warnings)}
    <p class="wb-lead">A task row is the task. Phase, blocked, PR, branch, labs, and recorded sessions are on the subtask.</p>
    <div class="wb-split ${railOpen ? "" : "shut"}">${railHtml(projects, { railOpen, picked })}<div class="wb-pane">${pane}</div></div>`;
}
