/**
 * Accept only http://127.0.0.1:PORT (exact host, required port, no userinfo).
 * @param {string} raw
 * @returns {string} normalized base without trailing slash
 */
export function parseLoopbackBase(raw) {
  const input = String(raw ?? "").trim();
  if (!input) {
    throw new Error("empty base");
  }
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error("invalid URL");
  }
  if (url.protocol !== "http:") {
    throw new Error("protocol must be http");
  }
  if (url.hostname !== "127.0.0.1") {
    throw new Error("host must be exactly 127.0.0.1");
  }
  if (url.username || url.password) {
    throw new Error("userinfo not allowed");
  }
  if (!url.port) {
    throw new Error("port is required");
  }
  if (url.pathname && url.pathname !== "/") {
    throw new Error("pathname must be empty");
  }
  if (url.search || url.hash) {
    throw new Error("query and hash not allowed");
  }
  return `http://127.0.0.1:${url.port}`;
}
