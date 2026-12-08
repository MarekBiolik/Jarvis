/**
 * Preview → confirm → execute. Reject skips the execute POST entirely.
 * @param {{
 *   preview: () => Promise<{ ok: boolean, preview?: { summary?: string, details?: string, token?: string }, error?: object }>,
 *   execute: (token: string) => Promise<{ ok: boolean, error?: object, wrote?: boolean }>,
 *   confirm: (preview: { summary?: string, details?: string, token?: string }) => Promise<boolean>,
 * }} opts
 */
export async function runPreviewActionFlow({ preview, execute, confirm }) {
  const step = await preview();
  if (!step.ok) return step;
  const accepted = await confirm(step.preview ?? {});
  if (!accepted) {
    return { ok: true, wrote: false, cancelled: true };
  }
  const token = step.preview?.token;
  if (token == null || token === "") {
    return {
      ok: false,
      wrote: false,
      error: { code: "missing_token", message: "Preview did not return a token" },
    };
  }
  return execute(String(token));
}
