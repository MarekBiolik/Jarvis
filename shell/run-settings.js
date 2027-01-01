/** Settings form backed by GET/PUT /api/settings. */
import { apiJson } from "./lib/http.js";
import { orbitRefreshSrc, settingsPopForMode } from "./lib/settings-chrome.js";
import { slugifySourceId, uniqueSourceId } from "./lib/settings-sources.js";
import { flushAutomationSettings, hasAutomationChanges, loadAutomationSettings } from "./automation-settings.js";

const sourceLoads = new WeakMap();
let runClose = null;

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function canWriteSettings(config) {
  if (!config?.features?.settings) return false;
  if (!config.readOnly) return true;
  return config.allowSettingsWrite === true;
}

function currentMode() {
  return document.body.classList.contains("mode-orbit") ? "orbit" : "run";
}

function pops() {
  return {
    run: {
      key: "run",
      pop: document.getElementById("run-settings-pop"),
      root: document.getElementById("run-settings"),
      closeBtn: document.getElementById("run-settings-close"),
    },
    orbit: {
      key: "orbit",
      pop: document.getElementById("orbit-settings-pop"),
      root: document.getElementById("orbit-settings"),
      closeBtn: document.getElementById("orbit-settings-close"),
    },
  };
}

function gearEl() {
  return document.getElementById("run-settings-gear");
}

function syncGear(expanded) {
  const gear = gearEl();
  if (!gear) return;
  gear.classList.toggle("on", expanded);
  gear.setAttribute("aria-expanded", String(expanded));
}

const ICON_TRASH = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V5h6v2M8 7l1 12h6l1-12"/></svg>`;

/**
 * Source list rows show name + color only.
 * Path appears solely when adding a new source; id stays hidden (data attrs / PUT).
 */
function rowHtml(item, prefix, index, readOnly, { isNew = false } = {}) {
  const name = item.label || item.id || "";
  const color = item.color || "#59CEF8";
  const id = item.id ?? "";
  const path = item.path ?? "";
  const nameAttr = escapeHtml(name || "new source");

  if (readOnly) {
    return `<article class="orbit-settings-project settings-row" data-index="${index}" data-id="${escapeHtml(id)}" data-path="${escapeHtml(path)}" data-label="${escapeHtml(name)}" data-color="${escapeHtml(color)}">
      <div>
        <div class="orbit-settings-row">
          <span class="orbit-settings-swatch" style="background:${escapeHtml(color)}" aria-hidden="true"></span>
          <strong>${escapeHtml(name || id || prefix)}</strong>
        </div>
        <p class="field-error" data-field-error="${prefix}[${index}].path" hidden></p>
      </div>
    </article>`;
  }

  const pathField = isNew
    ? `<label>Path<input type="text" name="${prefix}-path" value="${escapeHtml(path)}" autocomplete="off"></label>`
    : `<input type="hidden" name="${prefix}-path" value="${escapeHtml(path)}">`;

  return `<article class="orbit-settings-project settings-row" data-index="${index}" data-id="${escapeHtml(id)}" data-new="${isNew ? "1" : "0"}">
    <div>
      <div class="orbit-settings-row orbit-settings-edit">
        <span class="orbit-settings-swatch" style="background:${escapeHtml(color)}" aria-hidden="true"></span>
        <label class="orbit-settings-name">
          <span class="visually-hidden">Name</span>
          <input type="text" name="${prefix}-label" value="${escapeHtml(name)}" placeholder="Name" autocomplete="off">
        </label>
        <label class="orbit-settings-color">
          <span class="visually-hidden">Color for ${nameAttr}</span>
          <input type="color" name="${prefix}-color" value="${escapeHtml(color)}" aria-label="Color for ${nameAttr}">
        </label>
      </div>
      <div class="orbit-settings-fields${isNew ? "" : " is-hidden-path"}">
        ${pathField}
        <input type="hidden" name="${prefix}-id" value="${escapeHtml(id)}">
      </div>
      <p class="field-error" data-field-error="${prefix}[${index}].path" hidden></p>
    </div>
    <div class="orbit-settings-actions">
      <button type="button" class="orbit-settings-icon" data-remove="${prefix}" data-index="${index}" title="Remove ${nameAttr}" aria-label="Remove ${nameAttr}">${ICON_TRASH}</button>
    </div>
  </article>`;
}

function refreshOrbitFrame() {
  const frame = document.getElementById("orbit-frame");
  if (!frame || frame.dataset.disabled === "1") {
    return { ok: true, skipped: true };
  }
  try {
    const next = orbitRefreshSrc(frame.getAttribute("src") || "/orbit/?embed=1");
    frame.setAttribute("src", next);
    return { ok: true, src: next };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function reindexFieldErrors(list, prefix) {
  [...list.querySelectorAll(".settings-row")].forEach((row, index) => {
    row.dataset.index = String(index);
    const err = row.querySelector("[data-field-error]");
    if (err) err.setAttribute("data-field-error", `${prefix}[${index}].path`);
    const remove = row.querySelector("[data-remove]");
    if (remove) remove.dataset.index = String(index);
  });
}

function loadAndRender(root, { cached = false } = {}) {
  if (!root || !window.__SHELL_FEATURES__?.settings) return;
  if (cached && sourceLoads.has(root)) return sourceLoads.get(root);
  const load = refreshSources(root, cached).finally(() => {
    if (sourceLoads.get(root) === load) sourceLoads.delete(root);
  });
  if (cached) sourceLoads.set(root, load);
  return load;
}

async function refreshSources(root, cached) {
  const initialRevision = root.__saveRevision;
  const current = () => !cached || (
    initialRevision === root.__saveRevision && !root.__hasSettingsChanges?.() &&
    !root.querySelector("[data-settings-form]")?.contains(document.activeElement)
  );
  if (cached && !root.childElementCount) {
    root.innerHTML = `<div class="settings-sources-placeholder" role="status">Loading settings…</div>`;
  }
  try {
    const data = await apiJson("/api/settings");
    if (!current()) return;
    root.querySelector("[data-source-load-error]")?.remove();
    if (!cached || root.__sourceData !== JSON.stringify(data)) renderSettingsForm(root, data, cached);
  } catch (err) {
    if (!current()) return;
    if (!cached) {
      root.innerHTML = `<p class="sub" role="alert">${escapeHtml(err.message)}</p>`;
      return;
    }
    root.querySelector(".settings-sources-placeholder")?.remove();
    root.querySelector("[data-source-load-error]")?.remove();
    const notice = document.createElement("div");
    notice.dataset.sourceLoadError = "";
    notice.innerHTML = `<span role="alert">${root.__sourceData ? "Could not refresh settings" : "Settings unavailable"}: ${escapeHtml(err.message)} </span><button type="button" class="orbit-settings-primary">Retry</button>`;
    notice.querySelector("button").addEventListener("click", () => loadAndRender(root, { cached }));
    root.append(notice);
  }
}

function renderSettingsForm(root, data, cached) {
  const config = window.__SHELL_CONFIG__;
  root.__sourceData = JSON.stringify(data);

  const write = canWriteSettings(config);
  const projectsReadOnly = data.projectsReadOnly === true || !write;
  const skills = data.skills ?? [];
  const projects = data.projects ?? [];
  root.innerHTML = `
    <form data-settings-form class="orbit-settings">
      <div class="orbit-settings-grid">
        <section class="orbit-settings-block">
          <h3>Skills</h3>
          <div class="orbit-settings-projects" data-list="skills">
            ${
              skills.length
                ? skills.map((s, i) => rowHtml(s, "skills", i, !write)).join("")
                : `<p class="orbit-settings-empty">No skills yet.</p>`
            }
          </div>
          ${
            write
              ? `<div class="orbit-settings-form-actions">
            <button type="button" class="orbit-settings-primary" data-add="skills">Add skill</button>
          </div>`
              : ""
          }
        </section>
        <section class="orbit-settings-block">
          <h3>Repositories</h3>
          <div class="orbit-settings-projects" data-list="projects">
            ${
              projects.length
                ? projects.map((p, i) => rowHtml(p, "projects", i, projectsReadOnly)).join("")
                : `<p class="orbit-settings-empty">No repositories yet.</p>`
            }
          </div>
          ${
            !projectsReadOnly
              ? `<div class="orbit-settings-form-actions">
            <button type="button" class="orbit-settings-primary" data-add="projects">Add repository</button>
          </div>`
              : `<p class="orbit-settings-empty">Repositories are read-only</p>`
          }
        </section>
      </div>
      <p class="settings-status" data-status role="status" hidden></p>
    </form>
  `;

  const form = root.querySelector("[data-settings-form]");
  form?.addEventListener("click", (event) => {
    const add = event.target.closest("[data-add]");
    if (add) {
      const list = root.querySelector(`[data-list="${add.dataset.add}"]`);
      list.querySelector(".orbit-settings-empty")?.remove();
      const index = list.querySelectorAll(".settings-row").length;
      list.insertAdjacentHTML(
        "beforeend",
        rowHtml({ id: "", label: "", path: "", color: "#59CEF8" }, add.dataset.add, index, false, { isNew: true }),
      );
      reindexFieldErrors(list, add.dataset.add);
      list.querySelector(`.settings-row:last-child input[name="${add.dataset.add}-label"]`)?.focus();
      return;
    }
    const remove = event.target.closest("[data-remove]");
    if (remove) {
      const list = remove.closest("[data-list]");
      remove.closest(".settings-row")?.remove();
      if (list && !list.querySelector(".settings-row")) {
        const emptyLabel = remove.dataset.remove === "projects" ? "repositories" : remove.dataset.remove;
        list.innerHTML = `<p class="orbit-settings-empty">No ${emptyLabel} yet.</p>`;
      } else if (list) {
        reindexFieldErrors(list, remove.dataset.remove);
      }
    }
  });

  form?.addEventListener("input", (event) => {
    const color = event.target.closest('input[type="color"]');
    if (color) {
      const card = color.closest(".settings-row");
      const swatch = card?.querySelector(".orbit-settings-swatch");
      if (swatch) swatch.style.background = color.value;
      const labelInput = card?.querySelector('input[name$="-label"]');
      const name = labelInput?.value?.trim() || "source";
      color.setAttribute("aria-label", `Color for ${name}`);
      const remove = card?.querySelector("[data-remove]");
      if (remove) {
        remove.title = `Remove ${name}`;
        remove.setAttribute("aria-label", `Remove ${name}`);
      }
      return;
    }
    const label = event.target.closest('input[name$="-label"]');
    if (label) {
      const card = label.closest(".settings-row");
      const name = label.value.trim() || "source";
      const colorInput = card?.querySelector('input[type="color"]');
      if (colorInput) colorInput.setAttribute("aria-label", `Color for ${name}`);
      const remove = card?.querySelector("[data-remove]");
      if (remove) {
        remove.title = `Remove ${name}`;
        remove.setAttribute("aria-label", `Remove ${name}`);
      }
    }
  });

  form?.addEventListener("submit", (event) => {
    event.preventDefault();
  });

  const serialize = () => collectSettingsForm(root, { projectsReadOnly, data });
  let baseline = cached ? JSON.stringify(serialize()) : null;
  let edited = false;
  if (cached && write) {
    form?.addEventListener("input", () => { edited = true; });
    form?.addEventListener("change", () => { edited = true; });
    form?.addEventListener("click", (event) => {
      if (event.target.closest("[data-add], [data-remove]")) edited = true;
    });
  }
  root.__hasSettingsChanges = () => write && edited && baseline !== JSON.stringify(serialize());
  root.__persistSettings = () => persistSettingsForm(root, {
    write, config, body: serialize(), cached,
    setData: (next) => {
      if (cached) {
        for (const kind of ["skills", "projects"]) {
          const rows = root.querySelectorAll(`[data-list="${kind}"] .settings-row`);
          for (let i = 0; i < rows.length; i += 1) {
            const id = next[kind]?.[i]?.id;
            if (id) rows[i].dataset.id = id;
          }
        }
      }
      data = next;
      root.__sourceData = JSON.stringify(next);
      if (cached) {
        baseline = JSON.stringify(serialize());
        edited = false;
      }
    },
  });
}

function collectSettingsForm(root, { projectsReadOnly, data }) {
  const usedIds = new Set();
  // Preserve existing ids (including read-only repositories) so graph node ids stay stable.
  for (const row of root.querySelectorAll(".settings-row")) {
    const existing = row.dataset.id || row.querySelector('input[name$="-id"]')?.value;
    if (existing) usedIds.add(existing);
  }
  if (projectsReadOnly) {
    for (const p of data.projects ?? []) if (p.id) usedIds.add(p.id);
  }

  const collect = (prefix) =>
    [...root.querySelectorAll(`[data-list="${prefix}"] .settings-row`)].map((row) => {
      const label = row.querySelector(`[name="${prefix}-label"]`)?.value ?? row.dataset.label ?? "";
      const path = row.querySelector(`[name="${prefix}-path"]`)?.value ?? row.dataset.path ?? "";
      const color = row.querySelector(`[name="${prefix}-color"]`)?.value ?? row.dataset.color ?? "#59CEF8";
      let id = row.querySelector(`[name="${prefix}-id"]`)?.value || row.dataset.id || "";
      if (!id) {
        const base = slugifySourceId(label);
        id = uniqueSourceId(base, usedIds);
        usedIds.add(id);
      }
      return { id, label, path, color };
    });

  return {
    skills: collect("skills"),
    projects: projectsReadOnly ? data.projects : collect("projects"),
  };
}

async function persistSettingsForm(root, { write, config, body, cached, setData }) {
  if (!write || !root?.querySelector("[data-settings-form]")) return true;
  const status = root.querySelector("[data-status]");
  root.querySelectorAll("[data-field-error]").forEach((el) => {
    el.hidden = true;
    el.textContent = "";
  });
  try {
    const next = await apiJson("/api/settings", {
      method: "PUT",
      body,
      writeIntent: config.writeIntent,
    });
    setData(next);
    const refreshed = refreshOrbitFrame();
    if (!refreshed.ok) {
      if (status) {
        status.hidden = false;
        status.textContent = `Orbit map refresh failed: ${refreshed.error}`;
      }
      return cached && !window.__SHELL_FEATURES__?.orbit;
    }
    if (status) {
      status.hidden = true;
      status.textContent = "";
    }
    return true;
  } catch (err) {
    const fields = err.body?.error?.fields ?? {};
    for (const [key, message] of Object.entries(fields)) {
      const el = root.querySelector(`[data-field-error="${CSS.escape(key)}"]`);
      if (el) {
        el.hidden = false;
        el.textContent = String(message);
      }
    }
    if (status) {
      status.hidden = false;
      status.textContent = err.message || "Save failed";
    }
    return false;
  }
}

function closeRun(target, restoreFocus) {
  if (runClose) return runClose;
  const hide = () => {
    target.pop.inert = true;
    target.pop.hidden = true;
    syncGear(false);
    if (restoreFocus) gearEl()?.focus();
    return true;
  };
  const automationDirty = hasAutomationChanges();
  const sourcesDirty = target.root?.__hasSettingsChanges?.();
  if (!automationDirty && !sourcesDirty) return hide();
  target.pop.setAttribute("aria-busy", "true");
  const contents = [target.closeBtn, ...target.pop.querySelectorAll(":scope > div:not(.run-settings-head)")]
    .filter(Boolean);
  for (const child of contents) child.inert = true;
  if (target.root) target.root.__saveRevision = (target.root.__saveRevision ?? 0) + 1;
  runClose = (async () => {
    try {
      if (automationDirty && !await flushAutomationSettings()) return false;
      if (sourcesDirty && !await target.root.__persistSettings()) return false;
      return hide();
    } finally {
      target.pop.removeAttribute("aria-busy");
      for (const child of contents) child.inert = false;
      if (!target.pop.hidden && restoreFocus) {
        const cap = target.pop.querySelector("[name=dailyCap]:invalid");
        (cap ?? target.closeBtn)?.focus();
      }
      if (target.root) target.root.__saveRevision += 1;
      runClose = null;
    }
  })();
  return runClose;
}

async function setOpenFor(key, open, { restoreFocus = false } = {}) {
  const all = pops();
  const target = all[key];
  if (!target?.pop) return true;
  if (key === "run" && runClose) return runClose;
  if (open) {
    for (const other of Object.values(all)) {
      if (other.key !== key && other.pop) other.pop.hidden = true;
    }
    target.pop.hidden = false;
    if (key === "run") target.pop.inert = false;
    syncGear(true);
    if (key === "run") {
      void loadAndRender(target.root, { cached: true });
      if (window.__SHELL_FEATURES__?.automation) {
        void loadAutomationSettings(document.getElementById("automation-settings"));
      }
    } else {
      await loadAndRender(target.root);
    }
    return true;
  }

  if (target.pop.hidden) return true;
  if (key === "run") return closeRun(target, restoreFocus);
  if (typeof target.root?.__persistSettings === "function") {
    const settingsOk = await target.root.__persistSettings();
    if (!settingsOk) return false;
  }

  target.pop.hidden = true;
  const anyOpen = Object.values(all).some((p) => p.pop && !p.pop.hidden);
  if (!anyOpen) syncGear(false);
  return true;
}

function bindGear() {
  const gear = gearEl();
  const all = pops();
  gear?.addEventListener("click", async () => {
    if (window.__SHELL_FEATURES__ && !window.__SHELL_FEATURES__.settings &&
        !window.__SHELL_FEATURES__.automation) return;
    const key = settingsPopForMode(currentMode());
    const target = all[key];
    if (!target?.pop) return;
    const opening = target.pop.hasAttribute("hidden") || target.pop.hidden;
    await setOpenFor(key, opening);
  });
  for (const entry of Object.values(all)) {
    entry.closeBtn?.addEventListener("click", () => {
      void setOpenFor(entry.key, false, { restoreFocus: true });
    });
  }
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || all.run.pop?.hidden ||
        currentMode() !== "run") return;
    event.preventDefault();
    void setOpenFor("run", false, { restoreFocus: true });
  });
  document.addEventListener("click", (event) => {
    if (all.run.pop?.hidden || currentMode() !== "run" ||
        all.run.pop?.contains(event.target) || gear?.contains(event.target) ||
        event.target.closest?.('[data-mode="orbit"]')) return;
    void setOpenFor("run", false);
  });

  window.JarvisRunSettings = {
    setOpen(open) {
      return setOpenFor("run", open);
    },
  };
  window.JarvisOrbitShellSettings = {
    setOpen(open) {
      return setOpenFor("orbit", open);
    },
  };
}

function maybeInit() {
  if (!window.__SHELL_FEATURES__) {
    setTimeout(maybeInit, 50);
    return;
  }
  if (!window.__SHELL_FEATURES__.settings && !window.__SHELL_FEATURES__.automation) return;
  bindGear();
}

maybeInit();

export { refreshOrbitFrame, loadAndRender };
