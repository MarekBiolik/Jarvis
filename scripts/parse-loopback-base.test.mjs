import test from "node:test";
import assert from "node:assert/strict";
import { parseLoopbackBase } from "./parse-loopback-base.mjs";

test("parseLoopbackBase accepts http://127.0.0.1:5212", () => {
  assert.equal(parseLoopbackBase("http://127.0.0.1:5212"), "http://127.0.0.1:5212");
  assert.equal(parseLoopbackBase("http://127.0.0.1:5212/"), "http://127.0.0.1:5212");
});

test("parseLoopbackBase rejects prefix hosts and missing port", () => {
  assert.throws(() => parseLoopbackBase("http://127.0.0.1.evil:5212"), /host/);
  assert.throws(() => parseLoopbackBase("http://127.0.0.1"), /port/);
  assert.throws(() => parseLoopbackBase("https://127.0.0.1:5212"), /protocol/);
  assert.throws(() => parseLoopbackBase("http://localhost:5212"), /host/);
  assert.throws(() => parseLoopbackBase("http://user@127.0.0.1:5212"), /userinfo/);
});
