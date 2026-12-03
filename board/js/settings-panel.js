/** Shared settings panel for Core (Orbit) and Run. */

(function () {
  const ICON_RUN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>`;
  const ICON_TRASH = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V5h6v2M8 7l1 12h6l1-12"/></svg>`;

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function slugFromPath(filePath) {
    const base = String(filePath || "")
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .filter(Boolean)
      .pop();
    return (
      String(base || "project")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "project"
    );
  }

  function scansOf(settingsDoc) {
    const raw = settingsDoc?.integrations ?? {};
    if ("task" in raw || "pr" in raw) {
      return { task: Boolean(raw.task), pr: Boolean(raw.pr) };
    }
    return {
      task: Boolean(raw.jira || raw.github),
      pr: Boolean(raw.github || raw.bitbucket),
    };
  }

  function entryCard(entry, index, { kind, withRun }) {
    const on = entry.implement !== false;
    const runBtn = withRun
      ? `<button type="button" class="orbit-settings-icon${on ? " on" : ""}" data-kind="${kind}" data-implement="${index}" aria-pressed="${on}" title="Run" aria-label="Toggle run">${ICON_RUN}</button>`
      : "";
    return `
      <article class="orbit-settings-project">
        <div>
          <div class="orbit-settings-row">
            <span class="orbit-settings-swatch" style="background:${escapeHtml(entry.color || "#59CEF8")}"></span>
            <strong>${escapeHtml(entry.label || entry.id)}</strong>
            <code>${escapeHtml(entry.id)}</code>
          </div>
          <div class="orbit-settings-path">${escapeHtml(entry.path)}</div>
        </div>
        <div class="orbit-settings-actions">
          ${runBtn}
          <button type="button" class="orbit-settings-icon" data-kind="${kind}" data-remove="${index}" title="Remove" aria-label="Remove">${ICON_TRASH}</button>
        </div>
      </article>`;
  }

  function addForm(formId) {
    return `<form class="orbit-settings-form" id="${formId}">
      <div class="orbit-settings-fields">
        <label>Path<input type="text" name="path" placeholder="E:/Work/MyApp" required></label>
        <label>Label<input type="text" name="label" placeholder="MyApp"></label>
        <label>Id<input type="text" name="id" placeholder="myapp"></label>
        <label>Color<input type="color" name="color" value="#59CEF8"></label>
      </div>
      <div class="orbit-settings-form-actions">
        <button type="submit" class="orbit-settings-primary">Add</button>
        <button type="button" data-cancel-add>Cancel</button>
      </div>
    </form>`;
  }

  function addStarter(kind) {
    return `<div class="orbit-settings-form-actions">
      <button type="button" class="orbit-settings-primary" data-start-add="${kind}">Add</button>
    </div>`;
  }

  function listBlock(entries, { kind, withRun, empty }) {
    if (!entries.length) return `<p class="orbit-settings-empty">${escapeHtml(empty)}</p>`;
    return entries.map((entry, i) => entryCard(entry, i, { kind, withRun })).join("");
  }

  /**
   * @param {{ root: HTMLElement, pop: HTMLElement, gear?: HTMLElement | null, closeBtn?: HTMLElement | null, scope: 'core' | 'run', formId: string }} opts
   */
  function mount(opts) {
    const { root, pop, gear, closeBtn, scope, formId } = opts;
    if (!root || !pop) return null;

    let settings = null;
    let statusText = "";
    /** @type {null | 'skills' | 'projects'} */
    let adding = null;

    async function api(pathname, { method = "GET", body } = {}) {
      const res = await fetch(pathname, {
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? res.statusText);
      return data;
    }

    function render() {
      if (!settings) {
        root.innerHTML = `<p class="orbit-settings-empty">${escapeHtml(statusText || "Loading…")}</p>`;
        return;
      }

      const skills = settings.skills ?? [];
      const projects = settings.projects ?? [];
      const scans = scansOf(settings);
      const skillFormId = `${formId}-skill`;
      const projectFormId = `${formId}-project`;

      const scansBlock =
        scope === "run"
          ? `<section class="orbit-settings-block">
          <h3>Scans</h3>
          <div class="orbit-settings-toggles">
            <label><input type="checkbox" data-scan="task" ${scans.task ? "checked" : ""}> Task</label>
            <label><input type="checkbox" data-scan="pr" ${scans.pr ? "checked" : ""}> PR</label>
          </div>
        </section>`
          : "";

      const skillsBlock =
        scope === "core"
          ? `<section class="orbit-settings-block">
          <h3>Skills</h3>
          <div class="orbit-settings-projects">
            ${listBlock(skills, { kind: "skills", withRun: false, empty: "No skill packs yet." })}
          </div>
          ${adding === "skills" ? addForm(skillFormId) : addStarter("skills")}
        </section>`
          : "";

      root.innerHTML = `
        <div class="orbit-settings-grid">
          ${scansBlock}
          ${skillsBlock}
          <section class="orbit-settings-block">
            <h3>Projects</h3>
            <div class="orbit-settings-projects">
              ${listBlock(projects, { kind: "projects", withRun: true, empty: "No projects yet." })}
            </div>
            ${adding === "projects" ? addForm(projectFormId) : addStarter("projects")}
          </section>
        </div>
      `;
    }

    function reloadOrbitMap() {
      const frame = document.getElementById("orbit-frame");
      if (frame) {
        frame.src = `/orbit/?embed=1&t=${Date.now()}`;
        return;
      }
      if (scope === "core") location.reload();
    }

    async function persist() {
      if (!settings) return;
      try {
        const data = await api("/api/settings", {
          method: "PUT",
          body: { settings },
        });
        settings = data.settings;
        statusText = data.rebuildError ? `Saved, map rebuild failed: ${data.rebuildError}` : "";
        render();
        if (data.rebuilt) reloadOrbitMap();
      } catch (err) {
        statusText = `Save failed: ${err.message}`;
        render();
      }
    }

    async function load() {
      try {
        const data = await api("/api/settings");
        settings = data.settings;
        statusText = "";
        adding = null;
        render();
      } catch (err) {
        settings = null;
        statusText = `Settings API unavailable (${err.message}).`;
        render();
      }
    }

    root.addEventListener("change", async (event) => {
      const scan = event.target.closest("[data-scan]");
      if (scan && settings && scope === "run") {
        settings.integrations = scansOf(settings);
        settings.integrations[scan.dataset.scan] = scan.checked;
        await persist();
      }
    });

    root.addEventListener("click", async (event) => {
      const start = event.target.closest("[data-start-add]");
      if (start) {
        adding = start.getAttribute("data-start-add");
        render();
        const id = adding === "skills" ? `${formId}-skill` : `${formId}-project`;
        root.querySelector(`#${id} input[name="path"]`)?.focus();
        return;
      }
      if (event.target.closest("[data-cancel-add]")) {
        adding = null;
        render();
        return;
      }
      const impl = event.target.closest("[data-implement]");
      if (impl && settings && impl.dataset.kind === "projects") {
        const i = Number(impl.dataset.implement);
        if (settings.projects[i]) {
          settings.projects[i].implement = settings.projects[i].implement === false;
          await persist();
        }
        return;
      }
      const remove = event.target.closest("[data-remove]");
      if (remove && settings) {
        const kind = remove.dataset.kind;
        const i = Number(remove.dataset.remove);
        if (kind === "skills") settings.skills.splice(i, 1);
        else if (kind === "projects") settings.projects.splice(i, 1);
        await persist();
      }
    });

    root.addEventListener("submit", async (event) => {
      const form = event.target.closest("form");
      if (!form || !settings) return;
      const isSkill = form.id === `${formId}-skill`;
      const isProject = form.id === `${formId}-project`;
      if (!isSkill && !isProject) return;
      event.preventDefault();
      const fd = new FormData(form);
      const filePath = String(fd.get("path") || "").trim();
      if (!filePath) return;
      const id = String(fd.get("id") || "").trim() || slugFromPath(filePath);
      const label = String(fd.get("label") || "").trim() || id;
      const color = String(fd.get("color") || "#59CEF8");
      const list = isSkill ? settings.skills ?? [] : settings.projects ?? [];
      if (list.some((p) => p.id === id)) {
        statusText = `Id "${id}" already exists`;
        render();
        return;
      }
      if (isSkill) {
        settings.skills = settings.skills ?? [];
        settings.skills.push({ id, label, path: filePath, color });
      } else {
        settings.projects = settings.projects ?? [];
        settings.projects.push({
          id,
          label,
          path: filePath,
          color,
          implement: true,
          baseBranch: "main",
        });
      }
      adding = null;
      await persist();
    });

    function setOpen(open) {
      pop.hidden = !open;
      gear?.setAttribute("aria-expanded", String(open));
      gear?.classList.toggle("on", open);
      if (open) load();
      else adding = null;
    }

    gear?.addEventListener("click", () => setOpen(pop.hidden));
    closeBtn?.addEventListener("click", () => setOpen(false));

    return { load, render, setOpen };
  }

  window.JarvisSettingsPanel = { mount };
})();
