/** Core gear: Skills + Projects (shared panel, no Scans). */

(function () {
  window.JarvisOrbitSettings = window.JarvisSettingsPanel.mount({
    root: document.getElementById("orbit-settings"),
    pop: document.getElementById("orbit-settings-pop"),
    gear: document.getElementById("settings-gear"),
    closeBtn: document.getElementById("orbit-settings-close"),
    scope: "core",
    formId: "orbit-add",
  });
})();
