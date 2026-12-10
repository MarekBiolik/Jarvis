/**
 * Resolve Run/Orbit route from pathname + feature flags.
 * When features is null/undefined, return null so the caller leaves the URL alone.
 *
 * @param {string} pathname
 * @param {{ board?: boolean, chat?: boolean, sessions?: boolean, workbench?: boolean, orbit?: boolean } | null | undefined} features
 * @param {string} [currentRunPane]
 * @returns {{ mode: "run"|"orbit", runPane: string, openSystem: boolean } | null}
 */
export function resolveShellRoute(pathname, features, currentRunPane = "pipeline") {
  if (features == null) return null;
  const path = String(pathname || "/");
  if ((path === "/orbit" || path.startsWith("/orbit/")) && features.orbit === true) {
    return { mode: "orbit", runPane: currentRunPane, openSystem: false };
  }
  if (path.startsWith("/sessions") && features.sessions === true) {
    return { mode: "run", runPane: "sessions", openSystem: false };
  }
  if (path.startsWith("/workbench") && features.workbench === true) {
    return { mode: "run", runPane: "workbench", openSystem: false };
  }
  if (path.startsWith("/board") && features.board === true) {
    return { mode: "run", runPane: "board", openSystem: false };
  }
  if (features.chat === true) {
    return { mode: "run", runPane: "pipeline", openSystem: false };
  }
  if (features.board === true) {
    return { mode: "run", runPane: "board", openSystem: false };
  }
  return { mode: "run", runPane: "pipeline", openSystem: false };
}

/** Path string for a resolved route (always a concrete path after features are known). */
export function pathForRoute(route) {
  if (!route) return null;
  if (route.mode === "orbit") return "/orbit/";
  if (route.runPane === "sessions") return "/sessions";
  if (route.runPane === "workbench") return "/workbench";
  if (route.runPane === "board") return "/board";
  return "/";
}
