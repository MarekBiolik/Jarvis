/**
 * Relative-origin JSON fetch. Never hard-codes host or port.
 * Optional writeIntent attaches a header on mutating requests (create/resume).
 */
export async function apiJson(
  pathname,
  { method = "GET", body, writeIntent, signal } = {},
) {
  const headers = {};
  if (body) headers["content-type"] = "application/json";
  if (writeIntent?.name && writeIntent?.value != null && method !== "GET") {
    // Header names are case-insensitive; keep the configured spelling.
    headers[writeIntent.name] = String(writeIntent.value);
  }
  const res = await fetch(pathname, {
    method,
    signal,
    headers: Object.keys(headers).length ? headers : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      (data.error && typeof data.error === "object"
        ? data.error.message
        : data.error) ?? res.statusText;
    const err = new Error(String(message || "request_failed"));
    err.code =
      (data.error && typeof data.error === "object" && data.error.code) ||
      "http_error";
    err.status = res.status;
    err.body = data;
    throw err;
  }
  return data;
}

/** Same-origin WebSocket URL from a relative path like `/api/chat/session-ws`. */
export function wsUrl(pathname) {
  if (typeof globalThis.location === "undefined") {
    return `ws://127.0.0.1${pathname}`;
  }
  const proto = globalThis.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${globalThis.location.host}${pathname}`;
}
