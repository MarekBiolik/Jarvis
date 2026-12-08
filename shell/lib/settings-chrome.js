/**
 * Which settings popover the top-level gear should drive for a shell mode.
 * @param {"run"|"orbit"|string} mode
 * @returns {"run"|"orbit"}
 */
export function settingsPopForMode(mode) {
  return mode === "orbit" ? "orbit" : "run";
}

/**
 * Cache-bust Orbit iframe URL without leaving embed mode (skips in-frame cold start).
 * @param {string} [previous]
 */
export function orbitRefreshSrc(previous = "/orbit/?embed=1") {
  let url;
  try {
    url = new URL(previous, "http://127.0.0.1");
  } catch {
    url = new URL("/orbit/?embed=1", "http://127.0.0.1");
  }
  if (!url.pathname.startsWith("/orbit")) {
    url.pathname = "/orbit/";
  }
  url.searchParams.set("embed", "1");
  url.searchParams.set("t", String(Date.now()));
  return `${url.pathname}?${url.searchParams.toString()}`;
}
