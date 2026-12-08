import test from "node:test";
import assert from "node:assert/strict";
import { applySkillUsage } from "./skill-usage.mjs";

test("applySkillUsage matches by id and by skill name", () => {
  const orbit = {
    generatedAt: "2025-04-21T12:00:00Z",
    nodes: [
      { id: "skill:home/direct/brain", label: "brain", type: "skill" },
      { id: "skill:proj-a/github/build", label: "build", type: "skill" },
      { id: "core", label: "Jarvis", type: "core" },
    ],
    edges: [],
  };
  applySkillUsage(orbit, {
    generatedAt: "2025-04-21T12:05:00Z",
    source: "transcripts",
    filesScanned: 3,
    skillCount: 2,
    skills: {
      "skill:user/brain": {
        name: "brain",
        usageCount: 4,
        lastUsedAt: 1745236800000,
      },
      "skill:proj-a/github/build": {
        name: "build",
        usageCount: 1,
        lastUsedAt: 1745150400000,
      },
    },
  });
  assert.equal(orbit.nodes[0].usageCount, 4);
  assert.equal(orbit.nodes[0].lastUsedAt, 1745236800000);
  assert.equal(orbit.nodes[1].usageCount, 1);
  assert.equal(orbit.nodes[2].usageCount, undefined);
  assert.equal(orbit.stats.usage.matched, 2);
  assert.equal(orbit.stats.usage.used, 2);
});
