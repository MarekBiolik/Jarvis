import test from "node:test";
import assert from "node:assert/strict";
import { orbitRefreshSrc, settingsPopForMode } from "./settings-chrome.js";

test("settingsPopForMode maps orbit vs run", () => {
  assert.equal(settingsPopForMode("orbit"), "orbit");
  assert.equal(settingsPopForMode("run"), "run");
  assert.equal(settingsPopForMode("other"), "run");
});

test("orbitRefreshSrc keeps embed and busts cache", () => {
  const src = orbitRefreshSrc("/orbit/?embed=1");
  assert.match(src, /^\/orbit\/\?/);
  assert.match(src, /embed=1/);
  assert.match(src, /t=\d+/);
  const again = orbitRefreshSrc("/orbit/");
  assert.match(again, /embed=1/);
  assert.match(again, /t=\d+/);
});
