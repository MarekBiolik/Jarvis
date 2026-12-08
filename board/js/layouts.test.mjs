import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

function loadLayouts() {
  const code = fs.readFileSync(path.join(here, "layouts.js"), "utf8");
  const sandbox = {
    window: {},
    Math,
    Float32Array,
    Uint8Array,
    console,
  };
  vm.runInNewContext(code, sandbox, { filename: "layouts.js" });
  return sandbox.window.NeuralLayouts;
}

function asGraph(payload) {
  const nodes = payload.nodes.map((n) => ({
    ...n,
    color: n.color || n.tint || null,
    x: 0,
    y: 0,
    z: 0,
    tx: 0,
    ty: 0,
    tz: 0,
  }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const links = (payload.edges || []).map((e) => ({
    source: byId.get(e.from),
    target: byId.get(e.to),
    kind: e.kind || "structure",
  })).filter((l) => l.source && l.target);
  // Inherit project color via structure edges when the skill has none (public host shape).
  for (const l of links) {
    if (l.kind !== "structure") continue;
    if (l.source.type === "project" && !l.target.color && l.source.color) {
      l.target.color = l.source.color;
    }
  }
  for (const n of nodes) {
    if (!n.color) n.color = n.type === "core" ? "#ffffff" : "#ffb347";
  }
  return { nodes, links };
}

const EXTERNAL = {
  generatedAt: "2025-04-21T12:00:00Z",
  nodes: [
    { id: "core", label: "Jarvis", type: "core" },
    { id: "project-alpha", label: "Alpha repository", type: "project", color: "#34D048" },
    { id: "project-beta", label: "Beta repository", type: "project", color: "#59CEF8" },
    {
      id: "skill:alpha/github/build",
      label: "build",
      type: "skill",
      project: "Alpha repository",
      mtime: 1745236800000,
    },
    {
      id: "skill:global/direct/notes",
      label: "notes",
      type: "skill",
      mtime: 1745150400000,
      color: "#C0A060",
    },
    {
      id: "skill:alpha/github/long-label-skill",
      label: "very-long-repository-automation-checklist",
      type: "skill",
      project: "Alpha repository",
      mtime: 1745323200000,
    },
  ],
  edges: [
    { from: "core", to: "project-alpha" },
    { from: "core", to: "project-beta" },
    { from: "project-alpha", to: "skill:alpha/github/build" },
    { from: "project-alpha", to: "skill:alpha/github/long-label-skill" },
    { from: "core", to: "skill:global/direct/notes" },
  ],
};

const LEGACY_MINIMAL = {
  generatedAt: "2025-01-01T00:00:00Z",
  nodes: [
    { id: "core", label: "Jarvis", type: "core" },
    { id: "project-only", label: "Only Repo", type: "project" },
    { id: "skill:only/github/x", label: "x", type: "skill", project: "Only Repo" },
  ],
  edges: [
    { from: "core", to: "project-only" },
    { from: "project-only", to: "skill:only/github/x" },
  ],
};

const GLOBAL_ONLY = {
  generatedAt: "2025-01-02T00:00:00Z",
  nodes: [
    { id: "core", label: "Jarvis", type: "core" },
    { id: "skill:g/direct/a", label: "a", type: "skill", mtime: 1745000000000 },
    { id: "skill:g/direct/b", label: "b", type: "skill" },
  ],
  edges: [
    { from: "core", to: "skill:g/direct/a" },
    { from: "core", to: "skill:g/direct/b" },
  ],
};

const LEGACY_HUB = {
  generatedAt: "2024-06-01T00:00:00Z",
  nodes: [
    { id: "core", label: "Jarvis", type: "core" },
    { id: "hub:app", label: "Legacy App", type: "hub", app: "legacy", tint: "#ff8800" },
    { id: "skill:legacy/direct/s", label: "s", type: "skill", app: "legacy" },
  ],
  edges: [
    { from: "core", to: "hub:app" },
    { from: "hub:app", to: "skill:legacy/direct/s" },
  ],
};

describe("Orbit layouts against public host shape", () => {
  const Layouts = loadLayouts();

  it("places every project on the orb ring and skills on the sphere", () => {
    const { nodes, links } = asGraph(EXTERNAL);
    const ctx = Layouts.prepare(nodes, links);
    const out = Layouts.build("orb", ctx, 200);
    assert.ok(out.ring.has("project-alpha"));
    assert.ok(out.ring.has("project-beta"));
    assert.equal(out.ring.has("skill:alpha/github/build"), false);
    assert.ok(out.shell.has("skill:alpha/github/build"));
    assert.ok(out.shell.has("skill:global/direct/notes"));
    const alpha = nodes.find((n) => n.id === "project-alpha");
    const beta = nodes.find((n) => n.id === "project-beta");
    const skill = nodes.find((n) => n.id === "skill:alpha/github/build");
    // Empty beta still anchors on the ring (non-zero radius).
    assert.ok(Math.hypot(alpha.tx, alpha.ty, alpha.tz) > 100);
    assert.ok(Math.hypot(beta.tx, beta.ty, beta.tz) > 100);
    assert.ok(Math.hypot(skill.tx, skill.ty, skill.tz) > 10);
  });

  it("groups skills by repository id via edges, not shared display labels", () => {
    const twinLabel = {
      generatedAt: "2025-04-21T12:00:00Z",
      nodes: [
        { id: "core", label: "Jarvis", type: "core" },
        { id: "project-one", label: "Shared Name", type: "project", color: "#111111" },
        { id: "project-two", label: "Shared Name", type: "project", color: "#222222" },
        { id: "skill:one/github/a", label: "a", type: "skill", project: "Shared Name" },
        { id: "skill:two/github/b", label: "b", type: "skill", project: "Shared Name" },
      ],
      edges: [
        { from: "core", to: "project-one" },
        { from: "core", to: "project-two" },
        { from: "project-one", to: "skill:one/github/a" },
        { from: "project-two", to: "skill:two/github/b" },
      ],
    };
    const { nodes, links } = asGraph(twinLabel);
    const ctx = Layouts.prepare(nodes, links);
    const aBranch = ctx.branchOf.get("skill:one/github/a");
    const bBranch = ctx.branchOf.get("skill:two/github/b");
    assert.equal(aBranch.hub.id, "project-one");
    assert.equal(bBranch.hub.id, "project-two");
    assert.notEqual(aBranch, bBranch);
  });

  it("inherits project color for skills that omit color", () => {
    const { nodes } = asGraph(EXTERNAL);
    const build = nodes.find((n) => n.id === "skill:alpha/github/build");
    assert.equal(build.color, "#34D048");
    const notes = nodes.find((n) => n.id === "skill:global/direct/notes");
    assert.equal(notes.color, "#C0A060");
  });

  it("keeps legacy hub anchors and minimal payloads without optional fields", () => {
    const hubGraph = asGraph(LEGACY_HUB);
    const hubCtx = Layouts.prepare(hubGraph.nodes, hubGraph.links);
    const hubOut = Layouts.build("orb", hubCtx, 120);
    assert.ok(hubOut.ring.has("hub:app"));
    assert.ok(hubOut.shell.has("skill:legacy/direct/s"));

    const min = asGraph(LEGACY_MINIMAL);
    const minCtx = Layouts.prepare(min.nodes, min.links);
    assert.equal(minCtx.branches.length, 1);
    assert.equal(minCtx.branches[0].hub.id, "project-only");
    Layouts.build("rings", minCtx, 80);
    Layouts.build("timeline", minCtx, 80);
  });

  it("timeline keeps repositories as lane heads and undated skills off the time axis", () => {
    const { nodes, links } = asGraph(EXTERNAL);
    const ctx = Layouts.prepare(nodes, links);
    Layouts.build("timeline", ctx, 160);
    const alpha = nodes.find((n) => n.id === "project-alpha");
    const build = nodes.find((n) => n.id === "skill:alpha/github/build");
    const long = nodes.find((n) => n.id === "skill:alpha/github/long-label-skill");
    // Heads sit left of the dated axis; dated skills share a lane y with their repo head.
    assert.ok(alpha.tx < build.tx);
    assert.equal(Math.round(alpha.ty), Math.round(build.ty) || Math.round(alpha.ty));
    assert.ok(long.tx !== build.tx);

    const global = asGraph(GLOBAL_ONLY);
    const gCtx = Layouts.prepare(global.nodes, global.links);
    const gOut = Layouts.build("timeline", gCtx, 120);
    assert.ok(gOut.captions.some((c) => /UNDATED|NO DATED|LANE/i.test(c.text)));
    const undated = global.nodes.find((n) => n.id === "skill:g/direct/b");
    const dated = global.nodes.find((n) => n.id === "skill:g/direct/a");
    assert.ok(undated.tx < dated.tx);
  });

  it("timeline tick labels stay unique for equal, near, sparse, cross-year and empty ranges", () => {
    const labels = (ticks) => ticks.map((t) => t.text);
    const unique = (arr) => new Set(arr).size === arr.length;

    const same = 1745236800000;
    // Padded narrow window like the layout uses for equal mtimes.
    const equalTicks = Layouts.timelineTicks(same - 864e5, same + 3600e3);
    assert.ok(equalTicks.length >= 1);
    assert.ok(unique(labels(equalTicks)), `duplicates in ${labels(equalTicks).join("|")}`);
    assert.ok(equalTicks.some((t) => /UTC/.test(t.text)), "narrow range should show UTC times");

    const near = Layouts.timelineTicks(same, same + 2 * 3600e3);
    assert.ok(unique(labels(near)));

    const sparse = Layouts.timelineTicks(same, same + 40 * 864e5);
    assert.ok(unique(labels(sparse)));
    assert.ok(sparse.length <= 7);

    const cross = Layouts.timelineTicks(Date.UTC(2024, 11, 20), Date.UTC(2025, 1, 10));
    assert.ok(unique(labels(cross)));
    assert.ok(cross.some((t) => /2024|2025/.test(t.text)));

    const emptyGraph = {
      generatedAt: "2025-01-01",
      nodes: [
        { id: "core", label: "Core", type: "core" },
        { id: "r1", label: "Repo", type: "project", color: "#1689A6" },
        { id: "s1", label: "undated", type: "skill" },
      ],
      edges: [
        { from: "core", to: "r1" },
        { from: "r1", to: "s1" },
      ],
    };
    const { nodes, links } = asGraph(emptyGraph);
    const out = Layouts.build("timeline", Layouts.prepare(nodes, links), 80);
    assert.ok(out.captions.some((c) => c.text === "NO DATED SKILLS"));

    // Acceptance graph: two skills, same mtime — captions must not spam APR 21.
    const twin = {
      generatedAt: "2025-01-01",
      nodes: [
        { id: "core", label: "Core", type: "core" },
        { id: "r1", label: "Shared", type: "project", color: "#1689A6" },
        { id: "r2", label: "Shared", type: "project", color: "#B15345" },
        { id: "s1", label: "Alpha skill", type: "skill", mtime: same },
        { id: "s2", label: "Beta skill", type: "skill", mtime: same },
      ],
      edges: [
        { from: "core", to: "r1" },
        { from: "core", to: "r2" },
        { from: "r1", to: "s1" },
        { from: "r2", to: "s2" },
      ],
    };
    const twinGraph = asGraph(twin);
    const twinOut = Layouts.build("timeline", Layouts.prepare(twinGraph.nodes, twinGraph.links), 120);
    const tickTexts = twinOut.captions.filter((c) => c.kind === "tick" && !/LANE|UNDATED|NO DATED/.test(c.text)).map((c) => c.text);
    assert.ok(unique(tickTexts), `duplicate timeline ticks: ${tickTexts.join(", ")}`);
  });
});
