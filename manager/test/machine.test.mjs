import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  makeTempRoot,
  createTestDeps,
  cleanupRoot,
} from "./helpers.mjs";
import { intakeEvent } from "../src/intake.mjs";
import { stepTask } from "../src/machine.mjs";
import { loadTask } from "../src/ledger.mjs";
import { acceptApproval } from "../src/approvals.mjs";
import {
  writePlanArtifact,
  writeClarifyArtifact,
  writeProposalArtifact,
  writeVerdictArtifact,
} from "../src/ports/session.mjs";
import { writeJson } from "../src/fsutil.mjs";
import path from "node:path";
import { taskDir } from "../src/paths.mjs";

describe("phase machine", () => {
  let root;
  let deps;

  afterEach(() => {
    if (root) cleanupRoot(root);
    root = null;
  });

  it("open → plan moves task to implement and prepares branches", async () => {
    root = makeTempRoot();
    deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key }) => {
        if (phase === "open") {
          writePlanArtifact(key, {
            basedOn: "1",
            summary: "CSV export",
            subtasks: [
              { id: "api", title: "API", repoIds: ["app"] },
              { id: "e2e", title: "E2E", repoIds: ["system-tests"] },
            ],
          }, { markdown: "# Plan\nCSV export" });
        }
      },
    });

    intakeEvent(
      { type: "assigned", key: "PROJ-1", title: "Add workout history export", version: "1" },
      { jira: deps.jira },
    );

    const result = await stepTask("PROJ-1", deps);
    const task = loadTask("PROJ-1");

    assert.equal(task.phase, "implement");
    assert.equal(task.subtasks.length, 2);
    assert.ok(result.log.some((e) => e.type === "session" && e.phase === "open"));
  });

  it("clarify requires approval before Jira comment is published", async () => {
    root = makeTempRoot();
    deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key }) => {
        if (phase === "open") {
          writeClarifyArtifact(key, {
            questions: ["What date format?"],
          });
          writeProposalArtifact(key, {
            id: "jira-comment-PROJ-1",
            kind: "jira_comment",
            draft: "What date format should the CSV use?",
          });
        }
      },
    });

    intakeEvent(
      { type: "assigned", key: "PROJ-1", version: "1" },
      { jira: deps.jira },
    );
    await stepTask("PROJ-1", deps);

    let issue = deps.jira.get("PROJ-1");
    assert.equal(issue.comments.length, 0);

    const task = loadTask("PROJ-1");
    assert.equal(task.phase, "open");
    assert.equal(task.blocked, "approval");
    assert.equal(task.pendingApprovals[0].kind, "jira_comment");

    await acceptApproval("PROJ-1", "jira-comment-PROJ-1", deps);
    issue = deps.jira.get("PROJ-1");
    assert.equal(issue.comments.length, 1);
    assert.match(issue.comments[0].body, /date format/i);
  });

  it("implement opens draft PRs without reviewers and enters verify", async () => {
    root = makeTempRoot();
    let calls = 0;
    deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key }) => {
        calls += 1;
        if (phase === "open") {
          writePlanArtifact(key, {
            basedOn: "1",
            summary: "work",
            subtasks: [{ id: "all", repoIds: ["app", "system-tests"] }],
          });
        }
        if (phase === "implement") {
          writeJson(path.join(taskDir(key), "implement.json"), {
            repoIds: ["app", "system-tests"],
            summary: "done",
          });
        }
      },
    });

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps); // open → implement
    await stepTask("PROJ-1", deps); // implement → drafts

    const task = loadTask("PROJ-1");
    assert.equal(task.phase, "verify");
    assert.equal(task.prs.length, 2);
    assert.ok(task.prs.every((p) => p.draft === true));
    const live = deps.bitbucket.listForKey("PROJ-1");
    assert.ok(live.every((p) => (p.reviewers ?? []).length === 0));
    assert.ok(calls >= 2);
  });

  it("waiting_ci blocks comment addressing while Jenkins is pending", async () => {
    root = makeTempRoot();
    deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key, extra }) => {
        if (phase === "open") {
          writePlanArtifact(key, { basedOn: "1", summary: "x", subtasks: [] });
        }
        if (phase === "implement") {
          writeJson(path.join(taskDir(key), "implement.json"), {
            repoIds: ["app"],
            summary: "done",
          });
        }
        if (phase === "maintain" || phase === "verify") {
          // Should not be called while CI pending for comment work
          if (extra?.reason === "review_comments") {
            throw new Error("should not address comments while CI pending");
          }
        }
      },
    });

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps);
    await stepTask("PROJ-1", deps);

    const prs = deps.bitbucket.listForKey("PROJ-1");
    assert.equal(prs[0].ci, "pending");
    deps.bitbucket.addComment(prs[0].id, "Please rename this");

    const result = await stepTask("PROJ-1", deps);
    assert.equal(result.blocked, "waiting_ci");
    assert.ok(result.log.some((e) => e.type === "waiting_ci"));
  });

  it("CI red allows jenkins fix without approval; comments still wait", async () => {
    root = makeTempRoot();
    let ciFixLaunched = false;
    deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key, extra }) => {
        if (phase === "open") {
          writePlanArtifact(key, { basedOn: "1", summary: "x", subtasks: [] });
        }
        if (phase === "implement") {
          writeJson(path.join(taskDir(key), "implement.json"), {
            repoIds: ["app"],
            summary: "done",
          });
        }
        if ((phase === "verify" || phase === "maintain") && extra?.reason === "ci_red") {
          ciFixLaunched = true;
          writeVerdictArtifact(key, { action: "ci_fix", summary: "fixed flaky assert" });
        }
      },
    });

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps);
    await stepTask("PROJ-1", deps);

    const pr = deps.bitbucket.listForKey("PROJ-1")[0];
    deps.bitbucket.setCi(pr.id, "red");
    deps.bitbucket.addComment(pr.id, "nit: naming");

    const result = await stepTask("PROJ-1", deps);
    assert.equal(ciFixLaunched, true);
    assert.ok(result.log.some((e) => e.reason === "ci_red"));
    // After ci_fix, CI goes pending again
    const refreshed = deps.bitbucket.status(pr.id);
    assert.equal(refreshed.ci, "pending");
  });

  it("ready and merge require approval; draft does not", async () => {
    root = makeTempRoot();
    deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key }) => {
        if (phase === "open") {
          writePlanArtifact(key, { basedOn: "1", summary: "x", subtasks: [] });
        }
        if (phase === "implement") {
          writeJson(path.join(taskDir(key), "implement.json"), {
            repoIds: ["app"],
            summary: "done",
          });
        }
        if (phase === "verify") {
          writeVerdictArtifact(key, { action: "ready", summary: "looks good" });
        }
      },
    });

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps);
    await stepTask("PROJ-1", deps);

    const pr = deps.bitbucket.listForKey("PROJ-1")[0];
    deps.bitbucket.setCi(pr.id, "green");

    await stepTask("PROJ-1", deps);
    let task = loadTask("PROJ-1");
    assert.equal(task.blocked, "approval");
    const readyApproval = task.pendingApprovals.find((a) => a.kind === "mark_ready");
    assert.ok(readyApproval);
    assert.equal(deps.bitbucket.status(pr.id).draft, true);

    await acceptApproval("PROJ-1", readyApproval.id, deps);
    assert.equal(deps.bitbucket.status(pr.id).draft, false);

    task = loadTask("PROJ-1");
    // green + ready → maintain
    assert.equal(task.phase, "maintain");

    deps.bitbucket.setApproved(pr.id, true);
    // clear leftover approvals
    task = loadTask("PROJ-1");
    task.pendingApprovals = task.pendingApprovals.map((a) =>
      a.status === "pending" ? { ...a, status: "rejected" } : a,
    );
    task.blocked = null;
    const { saveTask } = await import("../src/ledger.mjs");
    saveTask(task);

    await stepTask("PROJ-1", deps);
    task = loadTask("PROJ-1");
    const mergeApproval = task.pendingApprovals.find(
      (a) => a.kind === "merge" && a.status === "pending",
    );
    assert.ok(mergeApproval);
    assert.equal(deps.bitbucket.status(pr.id).merged, false);

    await acceptApproval("PROJ-1", mergeApproval.id, deps);
    assert.equal(deps.bitbucket.status(pr.id).merged, true);
    assert.equal(loadTask("PROJ-1").phase, "merged");
  });

  it("pr_reply proposal is required for verbal pushback", async () => {
    root = makeTempRoot();
    deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key, extra }) => {
        if (phase === "open") {
          writePlanArtifact(key, { basedOn: "1", summary: "x", subtasks: [] });
        }
        if (phase === "implement") {
          writeJson(path.join(taskDir(key), "implement.json"), {
            repoIds: ["app"],
            summary: "done",
          });
        }
        if (phase === "maintain" && extra?.reason === "review_comments") {
          writeProposalArtifact(key, {
            id: "reply-1",
            kind: "pr_reply",
            draft: "No, because the naming matches the domain glossary.",
            meta: {
              prId: extra.comments[0].prId,
              inReplyTo: extra.comments[0].id,
            },
          });
        }
      },
    });

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps);
    await stepTask("PROJ-1", deps);

    const pr = deps.bitbucket.listForKey("PROJ-1")[0];
    deps.bitbucket.setCi(pr.id, "green");
    deps.bitbucket.markReady(pr.id);

    // Force maintain
    const { saveTask } = await import("../src/ledger.mjs");
    const t = loadTask("PROJ-1");
    t.phase = "maintain";
    t.blocked = null;
    saveTask(t);
    // refresh prs draft flag via port already markReady

    deps.bitbucket.addComment(pr.id, "Rename exportCsv please");
    await stepTask("PROJ-1", deps);

    const task = loadTask("PROJ-1");
    assert.equal(task.blocked, "approval");
    const reply = task.pendingApprovals.find((a) => a.kind === "pr_reply");
    assert.ok(reply);
    assert.match(reply.draft, /No, because/);

    const before = deps.bitbucket.status(pr.id).comments.length;
    await acceptApproval("PROJ-1", reply.id, deps);
    const after = deps.bitbucket.status(pr.id).comments.length;
    assert.equal(after, before + 1);
  });

  it("implement runs one session per subtask before verify", async () => {
    root = makeTempRoot();
    const implementLaunches = [];
    deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key, extra }) => {
        if (phase === "open") {
          writePlanArtifact(key, {
            basedOn: "1",
            summary: "split work",
            subtasks: [
              { id: "api", title: "API", repoIds: ["app"] },
              { id: "ui", title: "UI", repoIds: ["app"] },
            ],
          });
        }
        if (phase === "implement") {
          implementLaunches.push(extra.subtaskId);
          const id = extra.subtaskId;
          writeJson(path.join(taskDir(key), `implement-${id}.json`), {
            repoIds: ["app"],
            summary: `${id} done`,
            subtaskId: id,
          });
        }
      },
    });

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps); // open → implement
    await stepTask("PROJ-1", deps); // implement api

    let task = loadTask("PROJ-1");
    assert.equal(task.phase, "implement");
    assert.equal(task.subtasks.find((s) => s.id === "api").status, "done");
    assert.equal(task.subtasks.find((s) => s.id === "ui").status, "pending");
    assert.equal(implementLaunches.length, 1);
    assert.equal(implementLaunches[0], "api");
    assert.equal(task.prs.length, 1);

    await stepTask("PROJ-1", deps); // implement ui → verify
    task = loadTask("PROJ-1");
    assert.deepEqual(implementLaunches, ["api", "ui"]);
    assert.equal(task.phase, "verify");
    assert.ok(task.subtasks.every((s) => s.status === "done"));
    assert.ok(task.runs.every((r) => r.phase !== "implement" || r.subtaskId));
  });

  it("implement without subtasks still uses implement.json", async () => {
    root = makeTempRoot();
    deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key, extra }) => {
        if (phase === "open") {
          writePlanArtifact(key, { basedOn: "1", summary: "x", subtasks: [] });
        }
        if (phase === "implement") {
          assert.equal(extra.subtaskId, "all");
          writeJson(path.join(taskDir(key), "implement.json"), {
            repoIds: ["app"],
            summary: "done",
          });
        }
      },
    });

    intakeEvent({ type: "assigned", key: "PROJ-1", version: "1" }, { jira: deps.jira });
    await stepTask("PROJ-1", deps);
    await stepTask("PROJ-1", deps);
    const task = loadTask("PROJ-1");
    assert.equal(task.phase, "verify");
    assert.equal(task.prs.length, 1);
  });

  it("holdNext blocks the next agent launch; accepted merge still runs", async () => {
    root = makeTempRoot();
    deps = createTestDeps(root, {
      sessionHandler: async ({ phase, key }) => {
        if (phase === "open") {
          writePlanArtifact(key, { basedOn: "1", summary: "x", subtasks: [] });
        }
        if (phase === "implement") {
          writeJson(path.join(taskDir(key), "implement.json"), {
            repoIds: ["app"],
            summary: "done",
          });
        }
        if (phase === "verify") {
          writeVerdictArtifact(key, { action: "ready", summary: "looks good" });
        }
      },
    });

    intakeEvent(
      { type: "assigned", key: "PROJ-1", version: "1" },
      { jira: deps.jira, reposConfig: deps.reposConfig },
    );
    await stepTask("PROJ-1", deps);
    let task = loadTask("PROJ-1");
    assert.equal(task.phase, "implement");

    const { saveTask } = await import("../src/ledger.mjs");
    task.holdNext = true;
    saveTask(task);

    const held = await stepTask("PROJ-1", deps);
    assert.equal(held.blocked, "held");
    assert.ok(held.log.some((e) => e.type === "held"));
    task = loadTask("PROJ-1");
    assert.equal(task.prs.length, 0);

    task.holdNext = false;
    task.blocked = null;
    saveTask(task);
    await stepTask("PROJ-1", deps);
    task = loadTask("PROJ-1");
    assert.equal(task.phase, "verify");
    assert.equal(task.prs.length, 1);

    const pr = deps.bitbucket.listForKey("PROJ-1")[0];
    deps.bitbucket.setCi(pr.id, "green");
    await stepTask("PROJ-1", deps);
    task = loadTask("PROJ-1");
    const readyApproval = task.pendingApprovals.find((a) => a.kind === "mark_ready");
    assert.ok(readyApproval);
    await acceptApproval("PROJ-1", readyApproval.id, deps);

    task = loadTask("PROJ-1");
    assert.equal(task.phase, "maintain");
    deps.bitbucket.setApproved(pr.id, true);
    task.pendingApprovals = task.pendingApprovals.map((a) =>
      a.status === "pending" ? { ...a, status: "rejected" } : a,
    );
    task.blocked = null;
    task.holdNext = true;
    saveTask(task);

    await stepTask("PROJ-1", deps);
    task = loadTask("PROJ-1");
    const mergeApproval = task.pendingApprovals.find(
      (a) => a.kind === "merge" && a.status === "pending",
    );
    assert.ok(mergeApproval, "holdNext must not block merge proposals");

    await acceptApproval("PROJ-1", mergeApproval.id, deps);
    assert.equal(deps.bitbucket.status(pr.id).merged, true);
    assert.equal(loadTask("PROJ-1").phase, "merged");
  });
});
