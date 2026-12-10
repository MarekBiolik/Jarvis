/** Read-only Workbench from GET /api/workbench. */
import { isWorkbenchPayload, renderWorkbench } from "./lib/workbench-view.js";

const state = {
  payload: null,
  error: null,
  loading: false,
  railOpen: true,
  picked: "p0",
};

function root() {
  return document.getElementById("run-workbench");
}

function render() {
  const el = root();
  if (!el) return;

  if (state.loading && !state.payload) {
    el.innerHTML = `<p class="wb-status" role="status">Loading workbench…</p>`;
    return;
  }

  if (state.error) {
    el.innerHTML = `<div class="wb-error" role="alert">
      <p>${escapeText(state.error)}</p>
      <button type="button" class="wb-btn" data-wb-retry>Retry</button>
    </div>`;
    return;
  }

  if (!state.payload) {
    el.innerHTML = `<p class="wb-status" role="status">Loading workbench…</p>`;
    return;
  }

  el.innerHTML = renderWorkbench(state.payload, {
    railOpen: state.railOpen,
    picked: state.picked,
  });
}

function escapeText(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function loadWorkbench() {
  if (window.__SHELL_FEATURES__ && !window.__SHELL_FEATURES__.workbench) return;
  state.loading = true;
  state.error = null;
  render();
  try {
    const res = await fetch("/api/workbench", { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error?.message || res.statusText || "Workbench unavailable");
    }
    if (!isWorkbenchPayload(data)) {
      throw new Error("Invalid workbench response");
    }
    state.payload = data;
    const projects = data.projects ?? [];
    if (state.picked.startsWith("p")) {
      const index = Number(state.picked.slice(1));
      if (!Number.isFinite(index) || index < 0 || index >= projects.length) {
        state.picked = projects.length ? "p0" : "orphans";
      }
    }
  } catch (err) {
    state.error = err.message || String(err);
    state.payload = null;
  } finally {
    state.loading = false;
    render();
  }
}

function bind() {
  const el = root();
  if (!el) return;
  el.addEventListener("click", (event) => {
    if (event.target.closest("[data-wb-retry]") || event.target.closest("[data-wb-refresh]")) {
      loadWorkbench();
      return;
    }
    if (event.target.closest("[data-wb-rail]")) {
      state.railOpen = !state.railOpen;
      render();
      return;
    }
    const pick = event.target.closest("[data-wb-pick]");
    if (pick) {
      state.picked = pick.dataset.wbPick;
      render();
    }
  });
}

function maybeInit() {
  const features = window.__SHELL_FEATURES__;
  if (features && features.workbench === false) return;
  if (!features) {
    setTimeout(maybeInit, 50);
    return;
  }
  if (!features.workbench) return;
  bind();
  loadWorkbench();
}

maybeInit();
