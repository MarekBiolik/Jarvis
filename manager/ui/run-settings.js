/** Header gear: Run settings on Run, Core settings on Orbit. */

(function () {
  const gear = document.getElementById("run-settings-gear");

  window.JarvisRunSettings = window.JarvisSettingsPanel.mount({
    root: document.getElementById("run-settings"),
    pop: document.getElementById("run-settings-pop"),
    closeBtn: document.getElementById("run-settings-close"),
    scope: "run",
    formId: "run-add",
  });

  window.JarvisOrbitShellSettings = window.JarvisSettingsPanel.mount({
    root: document.getElementById("orbit-settings"),
    pop: document.getElementById("orbit-settings-pop"),
    closeBtn: document.getElementById("orbit-settings-close"),
    scope: "core",
    formId: "shell-orbit-add",
  });

  function syncGear(open) {
    gear?.classList.toggle("on", open);
    gear?.setAttribute("aria-expanded", String(open));
  }

  gear?.addEventListener("click", () => {
    const onOrbit = document.body.classList.contains("mode-orbit");
    const active = onOrbit ? window.JarvisOrbitShellSettings : window.JarvisRunSettings;
    const other = onOrbit ? window.JarvisRunSettings : window.JarvisOrbitShellSettings;
    const pop = onOrbit
      ? document.getElementById("orbit-settings-pop")
      : document.getElementById("run-settings-pop");
    other?.setOpen(false);
    const open = Boolean(pop?.hidden);
    active?.setOpen(open);
    syncGear(open);
  });

  document.getElementById("run-settings-close")?.addEventListener("click", () => syncGear(false));
  document.getElementById("orbit-settings-close")?.addEventListener("click", () => syncGear(false));
})();
