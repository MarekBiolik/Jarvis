import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createIssueTrackerPort,
  createIssueTrackerRouter,
} from "../src/ports/issue-tracker.mjs";

describe("createIssueTrackerPort", () => {
  it("returns fixture when issueTrackers unset", () => {
    const port = createIssueTrackerPort({
      reposConfig: { defaults: {}, repos: [] },
    });
    assert.equal(port.kind, "fixture");
    assert.equal(typeof port.upsertIssue, "function");
  });

  it("returns router when issueTrackers set", () => {
    const port = createIssueTrackerPort({
      reposConfig: { defaults: { issueTrackers: ["jira"] }, repos: [] },
      adapters: {
        jira: () => ({
          listAssigned: async () => [],
          get: async () => null,
          comment: async () => ({}),
        }),
      },
    });
    assert.equal(port.kind, "router");
  });
});

describe("issue tracker router", () => {
  it("aggregates listAssigned from multiple trackers", async () => {
    const router = createIssueTrackerRouter({
      reposConfig: { defaults: { issueTrackers: ["jira", "github"] } },
      adapters: {
        jira: () => ({
          listAssigned: async () => [
            { key: "PROJ-1", title: "Jira task", version: "1" },
          ],
          get: async (key) =>
            key === "PROJ-1" ? { key: "PROJ-1", title: "Jira task" } : null,
          comment: async () => ({ id: "c1" }),
        }),
        github: () => ({
          listAssigned: async () => [
            { key: "gh-app-3", title: "GH issue", version: "1" },
          ],
          get: async (key) =>
            key === "gh-app-3" ? { key: "gh-app-3", title: "GH issue" } : null,
          comment: async () => ({ id: "c2" }),
        }),
      },
    });

    const assigned = await router.listAssigned();
    assert.equal(assigned.length, 2);
    assert.equal(assigned.find((i) => i.key === "PROJ-1").tracker, "jira");
    assert.equal(assigned.find((i) => i.key === "gh-app-3").tracker, "github");

    await router.comment("gh-app-3", "hi");
    await router.comment("PROJ-1", "hi", { trackerKind: "jira" });
  });
});
