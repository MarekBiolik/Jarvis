import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

function loadDeckGroups() {
  const code = fs.readFileSync(path.join(here, "deck-groups.js"), "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: "deck-groups.js" });
  return sandbox.window.NeuralDeckGroups;
}

describe("Skills/Rules deck groups use repository ids", () => {
  const Deck = loadDeckGroups();

  const SHARED = [
    { id: "s1", label: "Alpha skill", type: "skill", app: "r1", color: "#1689A6" },
    { id: "s2", label: "Beta skill", type: "skill", app: "r2", color: "#B15345" },
  ];
  const byId = new Map([
    ["r1", { id: "r1", label: "Shared", type: "project", color: "#1689A6" }],
    ["r2", { id: "r2", label: "Shared", type: "project", color: "#B15345" }],
  ]);
  const apps = [
    { id: "r1", label: "Shared", color: "#1689A6" },
    { id: "r2", label: "Shared", color: "#B15345" },
  ];

  it("keeps duplicate display labels as separate filter keys", () => {
    const groups = Deck.buildGroups(SHARED, { byId, apps });
    assert.equal(groups.length, 2);
    const keys = groups.map((g) => g.key).slice().sort();
    assert.equal(keys[0], "r1");
    assert.equal(keys[1], "r2");
    assert.ok(groups.every((g) => g.display.includes("Shared")));
    assert.notEqual(groups[0].display, groups[1].display);
  });

  it("filter selection shows only that repository's skills", () => {
    const groups = Deck.buildGroups(SHARED, { byId, apps });
    const r1 = Deck.filterByGroup(SHARED, "r1");
    const r2 = Deck.filterByGroup(SHARED, "r2");
    assert.deepEqual(r1.map((n) => n.id), ["s1"]);
    assert.deepEqual(r2.map((n) => n.id), ["s2"]);
    assert.equal(Deck.filterByGroup(SHARED, "all").length, 2);
    assert.equal(Deck.cardMeta(SHARED[0], groups), groups.find((g) => g.key === "r1").display.toUpperCase());
  });

  it("preserves global and legacy hub app keys", () => {
    const nodes = [
      { id: "g1", label: "notes", type: "skill" },
      { id: "h1", label: "legacy", type: "skill", app: "legacy" },
    ];
    const groups = Deck.buildGroups(nodes, {
      byId: new Map([["legacy", { id: "legacy", label: "Legacy App" }]]),
      apps: [{ id: "legacy", label: "Legacy App" }],
    });
    assert.ok(groups.some((g) => g.key === "global" && g.nodes.some((n) => n.id === "g1")));
    assert.ok(groups.some((g) => g.key === "legacy" && g.display === "Legacy App"));
  });
});
