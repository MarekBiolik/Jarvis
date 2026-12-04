/**
 * Relative-origin JSON fetch. Never hard-codes host or port.
 */
export async function apiJson(pathname, { method = "GET", body } = {}) {
  const res = await fetch(pathname, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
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

/** Same-origin WebSocket URL from a relative path like `/api/chat/ws`. */
export function wsUrl(pathname) {
  if (typeof globalThis.location === "undefined") {
    return `ws://127.0.0.1${pathname}`;
  }
  const proto = globalThis.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${globalThis.location.host}${pathname}`;
}
