import { test } from "node:test";
import assert from "node:assert/strict";
import { slugifySourceId, uniqueSourceId } from "./settings-sources.js";

test("slugifySourceId matches [A-Za-z0-9_-]{1,80}", () => {
  assert.equal(slugifySourceId("Home Skills"), "Home-Skills");
  assert.equal(slugifySourceId("  alpha_beta  "), "alpha_beta");
  assert.equal(slugifySourceId("!!!"), "source");
  assert.equal(slugifySourceId("a".repeat(100)).length, 80);
  assert.match(slugifySourceId("Repo / Tools"), /^[A-Za-z0-9_-]{1,80}$/);
});

test("uniqueSourceId keeps existing ids and avoids collisions across skills and projects", () => {
  const used = new Set(["Home-Skills", "project-a"]);
  assert.equal(uniqueSourceId("Home-Skills", used), "Home-Skills-2");
  used.add("Home-Skills-2");
  assert.equal(uniqueSourceId("fresh", used), "fresh");
});
