/** Settings form backed by GET/PUT /api/settings. */
import { apiJson } from "./lib/http.js";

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

function rowHtml(item, prefix, index, readOnly) {
  const dis = readOnly ? "disabled" : "";
  return `<div class="settings-row" data-index="${index}">
    <label>id <input name="${prefix}-id" value="${escapeHtml(item.id ?? "")}" ${dis}></label>
    <label>label <input name="${prefix}-label" value="${escapeHtml(item.label ?? "")}" ${dis}></label>
    <label>path <input name="${prefix}-path" value="${escapeHtml(item.path ?? "")}" ${dis}></label>
    <label>color <input name="${prefix}-color" value="${escapeHtml(item.color ?? "#59CEF8")}" ${dis}></label>
    ${readOnly ? "" : `<button type="button" data-remove="${prefix}" data-index="${index}">Remove</button>`}
    <p class="field-error" data-field-error="${prefix}[${index}].path" hidden></p>
  </div>`;
}

async function loadAndRender() {
  const config = window.__SHELL_CONFIG__;
  const features = window.__SHELL_FEATURES__;
  const root = document.getElementById("run-settings");
  if (!root || !features?.settings) return;

  let data;
  try {
    data = await apiJson("/api/settings");
  } catch (err) {
    root.innerHTML = `<p class="sub" role="alert">${escapeHtml(err.message)}</p>`;
    return;
  }

  const write = canWriteSettings(config);
  const projectsReadOnly = data.projectsReadOnly === true || !write;
  root.innerHTML = `
    <form data-settings-form>
      <h3>Skills</h3>
      <div data-list="skills">${(data.skills ?? []).map((s, i) => rowHtml(s, "skills", i, !write)).join("")}</div>
      ${write ? `<button type="button" data-add="skills">Add skill</button>` : ""}
      <h3>Projects</h3>
      <div data-list="projects">${(data.projects ?? []).map((p, i) => rowHtml(p, "projects", i, projectsReadOnly)).join("")}</div>
      ${!projectsReadOnly ? `<button type="button" data-add="projects">Add project</button>` : `<p class="sub">Projects are read-only</p>`}
      <p class="settings-status" data-status role="status"></p>
      ${write ? `<button type="submit">Save</button>` : ""}
    </form>
  `;

  const form = root.querySelector("[data-settings-form]");
  form?.addEventListener("click", (event) => {
    const add = event.target.closest("[data-add]");
    if (add) {
      const list = root.querySelector(`[data-list="${add.dataset.add}"]`);
      const index = list.children.length;
      list.insertAdjacentHTML(
        "beforeend",
        rowHtml({ id: "", label: "", path: "", color: "#59CEF8" }, add.dataset.add, index, false),
      );
      return;
    }
    const remove = event.target.closest("[data-remove]");
    if (remove) {
      remove.closest(".settings-row")?.remove();
    }
  });

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!write) return;
    const status = root.querySelector("[data-status]");
    const collect = (prefix) =>
      [...root.querySelectorAll(`[data-list="${prefix}"] .settings-row`)].map((row) => ({
        id: row.querySelector(`[name="${prefix}-id"]`)?.value ?? "",
        label: row.querySelector(`[name="${prefix}-label"]`)?.value ?? "",
        path: row.querySelector(`[name="${prefix}-path"]`)?.value ?? "",
        color: row.querySelector(`[name="${prefix}-color"]`)?.value ?? "",
      }));
    const body = {
      skills: collect("skills"),
      projects: projectsReadOnly ? data.projects : collect("projects"),
    };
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
      if (status) status.textContent = "Saved";
      data = next;
    } catch (err) {
      const fields = err.body?.error?.fields ?? {};
      for (const [key, message] of Object.entries(fields)) {
        const el = root.querySelector(`[data-field-error="${CSS.escape(key)}"]`);
        if (el) {
          el.hidden = false;
          el.textContent = String(message);
        }
      }
      if (status) status.textContent = err.message || "Save failed";
    }
  });
}

function bindGear() {
  const gear = document.getElementById("run-settings-gear");
  const pop = document.getElementById("run-settings-pop");
  const closeBtn = document.getElementById("run-settings-close");
  gear?.addEventListener("click", async () => {
    if (window.__SHELL_FEATURES__ && !window.__SHELL_FEATURES__.settings) return;
    const open = pop?.hasAttribute("hidden");
    if (open) {
      pop.hidden = false;
      gear.setAttribute("aria-expanded", "true");
      await loadAndRender();
    } else {
      pop.hidden = true;
      gear.setAttribute("aria-expanded", "false");
    }
  });
  closeBtn?.addEventListener("click", () => {
    if (pop) pop.hidden = true;
    gear?.setAttribute("aria-expanded", "false");
  });
}

function maybeInit() {
  if (!window.__SHELL_FEATURES__) {
    setTimeout(maybeInit, 50);
    return;
  }
  if (!window.__SHELL_FEATURES__.settings) return;
  bindGear();
}

maybeInit();
