import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { orbitScan } from "./orbit-scan.mjs";

describe("orbit-scan", () => {
  it("discovers both .github and .cursor skill trees", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-scan-"));
    const out = path.join(root, "out");
    const skillsRoot = path.join(root, "skills-home");
    fs.mkdirSync(path.join(skillsRoot, ".github", "skills", "brain"), { recursive: true });
    fs.mkdirSync(path.join(skillsRoot, ".cursor", "skills", "pr"), { recursive: true });
    fs.writeFileSync(path.join(skillsRoot, ".github", "skills", "brain", "SKILL.md"), "# brain\n");
    fs.writeFileSync(path.join(skillsRoot, ".cursor", "skills", "pr", "SKILL.md"), "# pr\n");
    const sources = path.join(root, "sources.json");
    fs.writeFileSync(
      sources,
      JSON.stringify({
        skills: [{ id: "home", path: skillsRoot }],
        projects: [{ id: "proj-a", label: "Project A", path: path.join(root, "proj-a") }],
      }),
    );
    const result = orbitScan(["--sources", sources, "--out", out]);
    assert.ok(result.nodes.some((n) => n.label === "brain"));
    assert.ok(result.nodes.some((n) => n.label === "pr"));
    assert.ok(fs.existsSync(path.join(out, "orbit.json")));
  });
});
