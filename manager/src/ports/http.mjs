/**
 * Thin JSON fetch wrapper (Node 18+). No extra dependency.
 */
export async function httpJson(
  url,
  { method = "GET", headers = {}, body, fetchImpl = fetch } = {},
) {
  const res = await fetchImpl(url, {
    method,
    headers: {
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    let msg = text || res.statusText;
    if (data && typeof data === "object") {
      if (typeof data.message === "string") msg = data.message;
      else if (typeof data.error === "string") msg = data.error;
      else if (data.error && typeof data.error.message === "string") {
        msg = data.error.message;
      }
    }
    const err = new Error(`HTTP ${res.status}: ${msg}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}
