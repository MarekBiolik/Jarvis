import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  existsLabel,
  formatBlocked,
  formatGitStatus,
  formatPr,
  formatSessionWhen,
  gitOf,
  isEmptyWorkbench,
  isWorkbenchPayload,
  liveBranchLabel,
  pathBasename,
  probeFailed,
  renderWorkbench,
  scalar,
  sortSessions,
} from "./workbench-view.js";

const examplePath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../contracts/examples/workbench.ok.json",
);
const example = JSON.parse(readFileSync(examplePath, "utf8"));

test("isWorkbenchPayload requires projects array and optional warning array", () => {
  assert.equal(isWorkbenchPayload(example), true);
  assert.equal(isWorkbenchPayload({ generatedAt: "x", projects: [] }), true);
  assert.equal(isWorkbenchPayload({ generatedAt: "x" }), false);
  assert.equal(isWorkbenchPayload({ generatedAt: "x", projects: [], warnings: "nope" }), false);
  assert.equal(isWorkbenchPayload({ generatedAt: "x", projects: [], warnings: [{ source: "git", message: "m" }] }), true);
});

test("isEmptyWorkbench only when every list is a real empty array", () => {
  assert.equal(
    isEmptyWorkbench({
      generatedAt: "x",
      projects: [],
      orphans: { worktrees: [], labs: [] },
      unattributedLabs: [],
    }),
    true,
  );
  assert.equal(isEmptyWorkbench(example), false);
});

test("scalar null is Unknown, empty string is Unknown, known values stay", () => {
  assert.equal(scalar(null), "Unknown");
  assert.equal(scalar(""), "Unknown");
  assert.equal(scalar("open"), "open");
  assert.equal(scalar(0), "0");
  assert.equal(scalar(false), "false");
});

test("blocked false is clear, true is blocked, null is Unknown", () => {
  assert.equal(formatBlocked(false), "clear");
  assert.equal(formatBlocked(true), "blocked");
  assert.equal(formatBlocked(null), "Unknown");
});

test("probeFailed treats null and error registry as failed", () => {
  assert.equal(probeFailed({ registryStatus: "ok" }), false);
  assert.equal(probeFailed({ registryStatus: null }), true);
  assert.equal(probeFailed({ registryStatus: "error" }), true);
});

test("gitOf returns null when probe failed or git is null", () => {
  assert.equal(gitOf({ registryStatus: "error", exists: false, git: null }), null);
  assert.equal(gitOf({ registryStatus: "ok", git: null }), null);
  assert.deepEqual(
    gitOf({ registryStatus: "ok", git: { branch: "feature/PRJ-101", ahead: 0 } }),
    { branch: "feature/PRJ-101", ahead: 0 },
  );
});

test("existsLabel stays Unknown when probe failed even if exists is false", () => {
  assert.equal(existsLabel({ registryStatus: "error", exists: false }), "Unknown");
  assert.equal(existsLabel({ registryStatus: "ok", exists: false }), "Absent");
  assert.equal(existsLabel({ registryStatus: "ok", exists: true }), "Present");
});

test("pathBasename returns the final segment without a home prefix", () => {
  assert.equal(pathBasename("/workspace/PRJ-101-default"), "PRJ-101-default");
  assert.equal(pathBasename("C:\\\\Users\\\\demo\\\\PRJ-101-default"), "PRJ-101-default");
  assert.equal(pathBasename(null), null);
  assert.equal(pathBasename(""), null);
});

test("liveBranchLabel marks detached HEAD and Unknown", () => {
  assert.deepEqual(liveBranchLabel({ branch: "feature/PRJ-101" }), { kind: "branch", text: "feature/PRJ-101" });
  assert.deepEqual(liveBranchLabel({ branch: null }), { kind: "detached", text: "detached HEAD" });
  assert.deepEqual(liveBranchLabel({ branch: "" }), { kind: "detached", text: "detached HEAD" });
  assert.deepEqual(liveBranchLabel(null), { kind: "unknown", text: "Unknown" });
});

test("formatGitStatus is clean only when dirty and ahead/behind are all known zeros", () => {
  assert.equal(
    formatGitStatus({
      ahead: 0,
      behind: 0,
      dirty: { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 },
    }).kind,
    "clean",
  );
  assert.equal(
    formatGitStatus({
      ahead: 1,
      behind: 0,
      dirty: { staged: 0, unstaged: 1, untracked: 0, conflicted: 0 },
    }).text.includes("ahead 1"),
    true,
  );
  assert.equal(formatGitStatus(null).kind, "unknown");
  assert.equal(
    formatGitStatus({
      ahead: null,
      behind: 0,
      dirty: { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 },
    }).kind,
    "unknown",
  );
  assert.equal(
    formatGitStatus({
      ahead: 0,
      behind: 0,
      dirty: null,
    }).kind,
    "unknown",
  );
  assert.doesNotMatch(formatGitStatus({ ahead: null, behind: null, dirty: null }).text, /clean|synchronized/i);
});

test("formatPr: null Unknown, string text or link, object fields", () => {
  assert.deepEqual(formatPr(null), { kind: "unknown", text: "Unknown" });
  assert.equal(formatPr({ number: 101 }).text, "#101");
});

test("sortSessions puts newer timestamps first and unknown last", () => {
  const sorted = sortSessions([
    { sessionId: "old", lastModifiedAt: "2026-01-01T10:00:00Z" },
    { sessionId: "none", lastModifiedAt: null },
    { sessionId: "new", lastModifiedAt: "2026-01-01T12:30:00Z" },
  ]);
  assert.deepEqual(sorted.map((s) => s.sessionId), ["new", "old", "none"]);
});

test("formatSessionWhen returns Unknown for bad values", () => {
  assert.equal(formatSessionWhen(null), "Unknown");
  assert.equal(formatSessionWhen("not-a-date"), "Unknown");
  assert.match(formatSessionWhen("2026-01-01T12:30:00Z"), /2026/);
});

test("renderWorkbench shows basename path, missing warning, and hides role/registry/exists", () => {
  const html = renderWorkbench(example, { railOpen: true, picked: "p0", chatEnabled: true });
  assert.match(html, /PRJ-101-default/);
  assert.match(html, /data-wb-copy/);
  assert.match(html, /Full path/);
  assert.match(html, /Checkout is missing/);
  assert.doesNotMatch(html, />Role</);
  assert.doesNotMatch(html, />Registry</);
  assert.doesNotMatch(html, />Exists</);
  assert.doesNotMatch(html, /not proof that the runtime is live/i);
});

test("renderWorkbench collapses sessions and opens Chat only with card and session ids", () => {
  const html = renderWorkbench(example, { railOpen: true, picked: "p0", chatEnabled: true });
  assert.match(html, /2 sessions/);
  assert.match(html, /data-session-chat="session-id"/);
  assert.match(html, /data-card-key="task\/PRJ-101\/default"/);
  assert.match(html, /class="chat-jump"/);

  const noChat = renderWorkbench(example, { railOpen: true, picked: "p0", chatEnabled: false });
  assert.doesNotMatch(noChat, /chat-jump/);
});

test("renderWorkbench distinguishes no labs from unavailable Docker data", () => {
  const none = renderWorkbench(
    {
      generatedAt: "x",
      warnings: [],
      projects: [{
        id: "demo",
        tasks: [{
          key: "PRJ-101",
          title: "Example task",
          status: "open",
          subtasks: [{ id: "default", title: "Done", cancelled: true, labs: [], sessions: [], checkouts: [] }],
          unassignedCheckouts: [],
          labs: [],
          scratchBranches: [],
        }],
      }],
      orphans: { worktrees: [], labs: [] },
      unattributedLabs: [],
    },
    { railOpen: true, picked: "p0" },
  );
  assert.match(none, /No labs/);

  const unknown = renderWorkbench(
    {
      generatedAt: "x",
      warnings: [{ source: "docker", message: "probe failed" }],
      projects: [{
        id: "demo",
        tasks: [{
          key: "PRJ-101",
          title: "Example task",
          status: "open",
          subtasks: [{ id: "default", title: "Done", labs: null, sessions: [], checkouts: [] }],
          unassignedCheckouts: [],
          labs: null,
          scratchBranches: [],
        }],
      }],
      orphans: { worktrees: [], labs: [] },
      unattributedLabs: [],
    },
    { railOpen: true, picked: "p0" },
  );
  assert.match(unknown, /Docker data unavailable/);
  assert.match(unknown, /probe failed/);
  assert.doesNotMatch(unknown, /No labs/);
});

test("orphan lab with the same id is not a second lab card", () => {
  const orphans = renderWorkbench(example, { railOpen: true, picked: "orphans" });
  assert.match(orphans, /same lab/i);
  assert.match(orphans, /Already on PRJ-101/);
  assert.match(orphans, /compose:example-lab/);
  assert.doesNotMatch(orphans, /cleanup/i);
});

test("renderWorkbench empty state when every list is empty", () => {
  const html = renderWorkbench(
    {
      generatedAt: "2026-01-01T00:00:00Z",
      warnings: [],
      projects: [],
      orphans: { worktrees: [], labs: [] },
      unattributedLabs: [],
    },
    { railOpen: true, picked: "p0" },
  );
  assert.match(html, /No workbench data/i);
});

test("renderWorkbench escapes markup in host strings", () => {
  const html = renderWorkbench(
    {
      generatedAt: "x",
      warnings: [{ source: "git", message: "<script>x</script>" }],
      projects: [{ id: "<demo>", tasks: [] }],
      orphans: { worktrees: [], labs: [] },
      unattributedLabs: [],
    },
    { railOpen: true, picked: "p0" },
  );
  assert.doesNotMatch(html, /<script>x<\/script>/);
  assert.match(html, /&lt;script&gt;/);
});

test("detached HEAD mismatch warning includes both values", () => {
  const html = renderWorkbench(
    {
      generatedAt: "x",
      warnings: [],
      projects: [{
        id: "demo",
        tasks: [{
          key: "PRJ-101",
          title: "Example task",
          status: "open",
          subtasks: [{
            id: "default",
            title: "Implementation",
            cardKey: "task/PRJ-101/default",
            checkouts: [{
              path: "/workspace/PRJ-101-default",
              recordedBranch: "feature/PRJ-101",
              registryStatus: "ok",
              exists: true,
              git: {
                branch: null,
                head: "abc",
                upstream: null,
                ahead: 0,
                behind: 0,
                dirty: { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 },
              },
            }],
            labs: [],
            sessions: [],
          }],
          unassignedCheckouts: [],
          labs: [],
          scratchBranches: [],
        }],
      }],
      orphans: { worktrees: [], labs: [] },
      unattributedLabs: [],
    },
    { railOpen: true, picked: "p0" },
  );
  assert.match(html, /detached HEAD/);
  assert.match(html, /Branch mismatch/);
  assert.match(html, /feature\/PRJ-101/);
  assert.match(html, /clean, synchronized/);
});
