import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  existsLabel,
  formatBlocked,
  formatPr,
  gitOf,
  isEmptyWorkbench,
  isWorkbenchPayload,
  probeFailed,
  renderWorkbench,
  scalar,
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
  assert.equal(
    isEmptyWorkbench({
      generatedAt: "x",
      projects: [],
      orphans: { worktrees: null, labs: [] },
      unattributedLabs: [],
    }),
    false,
  );
  assert.equal(
    isEmptyWorkbench({
      generatedAt: "x",
      projects: [],
      orphans: { worktrees: [], labs: [] },
      unattributedLabs: null,
    }),
    false,
  );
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
  assert.equal(probeFailed({ registryStatus: "failed" }), true);
  assert.equal(probeFailed({ registryStatus: "unknown" }), true);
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
  assert.equal(existsLabel({ registryStatus: "ok", exists: null }), "Unknown");
});

test("formatPr: null Unknown, string text or link, object fields", () => {
  assert.deepEqual(formatPr(null), { kind: "unknown", text: "Unknown" });
  assert.deepEqual(formatPr("/pull/9"), { kind: "text", text: "/pull/9" });
  assert.deepEqual(formatPr("https://example.com/pull/9"), {
    kind: "link",
    text: "https://example.com/pull/9",
    href: "https://example.com/pull/9",
  });
  assert.equal(formatPr({ number: 101 }).text, "#101");
  assert.equal(formatPr({ url: "http://127.0.0.1:9/pull/101", number: 101 }).kind, "link");
  assert.equal(formatPr({ url: null, number: null, title: null }).kind, "unknown");
});

test("renderWorkbench shows warnings, Unknown for failed probe, recorded session copy, orphan observations", () => {
  const html = renderWorkbench(example, { railOpen: true, picked: "p0" });
  assert.match(html, /role="status"/);
  assert.match(html, /Could not read example-app/);
  assert.match(html, /Unknown/);
  assert.match(html, /Recorded/);
  assert.match(html, /not proof that the runtime is live/i);
  assert.match(html, /Orphan candidates/);
  assert.match(html, /Unattributed/);
  assert.match(html, /example-lab/);
  assert.match(html, /scratch\/PRJ-101/);
  assert.match(html, /not-applicable/);
  assert.match(html, /PRJ-101/);
  assert.match(html, /data-wb-refresh/);

  const orphans = renderWorkbench(example, { railOpen: true, picked: "orphans" });
  assert.match(orphans, /observations/i);
  assert.doesNotMatch(orphans, /cleanup/i);
  assert.match(orphans, /orphan-app/);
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
