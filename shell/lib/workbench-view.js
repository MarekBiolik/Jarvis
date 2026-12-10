/**
 * Read-only Workbench presentation: Unknown vs empty, warnings, orphans, recorded sessions.
 */

const UNKNOWN = "Unknown";
const TINTS = ["#59cef8", "#34d048", "#e0a050"];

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

function dirtyHtml(dirty) {
  if (dirty == null) return unkHtml();
  const parts = ["staged", "unstaged", "untracked", "conflicted"].map((key) => {
    const value = dirty[key];
    return `${key} ${value == null ? UNKNOWN : value}`;
  });
  return escapeHtml(parts.join(" · "));
}

function gitBranchHtml(checkout) {
  const git = gitOf(checkout);
  if (git?.branch) {
    const ahead = git.ahead == null ? UNKNOWN : `+${git.ahead}`;
    const behind = git.behind == null ? UNKNOWN : `−${git.behind}`;
    return `${escapeHtml(git.branch)} <span class="wb-quiet">${escapeHtml(ahead)} ${escapeHtml(behind)}</span>`;
  }
  if (!probeFailed(checkout) && checkout?.recordedBranch) {
    return escapeHtml(checkout.recordedBranch);
  }
  return unkHtml();
}

function branchCell(checkouts) {
  if (checkouts == null) return unkHtml();
  if (!checkouts.length) return dashHtml();
  const first = checkouts.find((checkout) => gitOf(checkout)?.branch) ?? checkouts[0];
  const more = checkouts.length > 1 ? ` <span class="wb-quiet">· ${checkouts.length}</span>` : "";
  const fail = checkouts.some(probeFailed) ? ` ${unkHtml()}` : "";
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
  const known = sessions.filter((session) => session.status != null);
  if (!known.length) return unkHtml();
  const more = sessions.length > 1 ? ` <span class="wb-quiet">· ${sessions.length}</span>` : "";
  const fail = known.length !== sessions.length ? ` ${unkHtml()}` : "";
  return `${escapeHtml(known[0].status)}${more}${fail}`;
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
  return `<div class="wb-facts">
    <div><dt>Path</dt><dd>${knownHtml(checkout.path)}</dd></div>
    <div><dt>Role</dt><dd>${knownHtml(checkout.role)}</dd></div>
    <div><dt>Recorded</dt><dd>${knownHtml(checkout.recordedBranch)}</dd></div>
    <div><dt>Live</dt><dd>${git?.branch == null ? unkHtml() : escapeHtml(git.branch)}</dd></div>
    <div><dt>Registry</dt><dd>${knownHtml(checkout.registryStatus)}</dd></div>
    <div><dt>Exists</dt><dd>${escapeHtml(existsLabel(checkout))}</dd></div>
    <div><dt>Head</dt><dd>${git?.head == null ? unkHtml() : escapeHtml(git.head)}</dd></div>
    <div><dt>Upstream</dt><dd>${git?.upstream == null ? unkHtml() : escapeHtml(git.upstream)}</dd></div>
    <div><dt>Ahead / behind</dt><dd>${git == null ? unkHtml() : `${git.ahead == null ? UNKNOWN : git.ahead} / ${git.behind == null ? UNKNOWN : git.behind}`}</dd></div>
    <div><dt>Dirty</dt><dd>${git == null ? unkHtml() : dirtyHtml(git.dirty)}</dd></div>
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

function sessionDetail(session) {
  return `<li>
    <strong>Recorded</strong> ${knownHtml(session.status)}
    · current ${escapeHtml(boolLabel(session.current))}
    · retired ${escapeHtml(boolLabel(session.retired))}
    · reason ${knownHtml(session.reason)}
    · runtime ${knownHtml(session.runtimeId)}
    · session ${knownHtml(session.sessionId)}
  </li>`;
}

function subtaskRow(sub) {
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
    ${sub.labs == null ? `<p class="wb-unk">Labs ${UNKNOWN}</p>` : sub.labs.map(labDetail).join("")}
    ${sub.sessions == null
      ? `<p class="wb-unk">Sessions ${UNKNOWN}</p>`
      : sub.sessions.length
        ? `<ul class="wb-sessions">${sub.sessions.map(sessionDetail).join("")}</ul><p class="wb-caveat">Recorded status is not proof that the runtime is live.</p>`
        : ""}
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
      rows.push(metaLine("unassigned", [knownHtml(checkout.repository), gitBranchHtml(checkout), knownHtml(checkout.path)]));
      rows.push(`<div class="wb-detail">${checkoutDetail(checkout)}</div>`);
    }
  }
  if (task.labs == null) rows.push(metaLine("shared lab", [unkHtml()]));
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

function taskBlock(task) {
  const count = task.subtasks == null
    ? unkHtml()
    : task.subtasks.length === 1
      ? "1 subtask"
      : `${task.subtasks.length} subtasks`;
  const body = task.subtasks == null
    ? `${subHead()}<div class="wb-childline"><span></span><span class="wb-name">${unkHtml()}</span><span></span><span></span><span></span><span></span><span></span><span></span></div>`
    : task.subtasks.length
      ? `${subHead()}${task.subtasks.map(subtaskRow).join("")}`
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

function outsidePane(kind, payload) {
  if (kind === "orphans") {
    const trees = payload.orphans?.worktrees;
    const labs = payload.orphans?.labs;
    const treeHtml = trees == null
      ? `<p class="wb-unk">${UNKNOWN}</p>`
      : trees.length
        ? trees.map((tree) =>
          `<div class="wb-obs"><span class="wb-kind">worktree</span><span>${knownHtml(tree.repository)}</span><span>${knownHtml(tree.path)}</span><span>${knownHtml(tree.branch)}</span><span>${knownHtml(tree.head)}</span></div>`,
        ).join("")
        : `<p class="wb-quiet">None</p>`;
    const labHtml = labs == null
      ? `<p class="wb-unk">${UNKNOWN}</p>`
      : labs.length
        ? labs.map(labDetail).join("")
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

function taskTable(project) {
  const tasks = project.tasks;
  if (tasks == null) return unkHtml();
  if (!tasks.length) return `<p class="wb-quiet">No tasks</p>`;
  return tasks.map(taskBlock).join("");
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
 * @param {{ railOpen?: boolean, picked?: string }} [ui]
 */
export function renderWorkbench(payload, ui = {}) {
  const railOpen = ui.railOpen !== false;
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
      pane = `<h2 class="wb-project-title" style="color:${tint}">${projectName(project)}</h2>${taskTable(project)}`;
    }
  }

  return `${toolbar}${warningsHtml(payload.warnings)}
    <p class="wb-lead">A task row is the task. Phase, blocked, PR, branch, labs, and recorded sessions are on the subtask.</p>
    <div class="wb-split ${railOpen ? "" : "shut"}">${railHtml(projects, { railOpen, picked })}<div class="wb-pane">${pane}</div></div>`;
}
