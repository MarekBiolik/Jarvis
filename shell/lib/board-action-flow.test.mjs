import test from "node:test";
import assert from "node:assert/strict";
import { runPreviewActionFlow } from "./board-action-flow.js";

test("preview→execute posts twice with token", async () => {
  const calls = [];
  const result = await runPreviewActionFlow({
    preview: async () => {
      calls.push("preview");
      return { ok: true, preview: { summary: "Ship PROJ-123", token: "tok-9" } };
    },
    execute: async (token) => {
      calls.push(`execute:${token}`);
      return { ok: true, wrote: true };
    },
    confirm: async () => true,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, ["preview", "execute:tok-9"]);
});

test("reject after preview does not execute", async () => {
  const calls = [];
  const result = await runPreviewActionFlow({
    preview: async () => {
      calls.push("preview");
      return { ok: true, preview: { summary: "Ship", token: "tok-9" } };
    },
    execute: async () => {
      calls.push("execute");
      return { ok: true, wrote: true };
    },
    confirm: async () => false,
  });
  assert.equal(result.cancelled, true);
  assert.equal(result.wrote, false);
  assert.deepEqual(calls, ["preview"]);
});
