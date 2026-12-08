import assert from "node:assert/strict";
import test from "node:test";
import {
  computeStickToBottom,
  countPasteLines,
  flattenComposerParts,
  otherHostSessions,
  shouldCollapsePaste,
} from "./chat-ui.js";
import { renderMarkdown } from "./chat-markdown.js";

test("computeStickToBottom pins only near the bottom", () => {
  assert.equal(computeStickToBottom(0), true);
  assert.equal(computeStickToBottom(47), true);
  assert.equal(computeStickToBottom(48), false);
  assert.equal(computeStickToBottom(200), false);
});

test("shouldCollapsePaste uses the line threshold", () => {
  assert.equal(shouldCollapsePaste("one\ntwo\nthree"), false);
  assert.equal(shouldCollapsePaste("1\n2\n3\n4\n5\n6\n7\n8"), true);
  assert.equal(shouldCollapsePaste(""), false);
});

test("flattenComposerParts wraps chips then prompt", () => {
  const out = flattenComposerParts("please review", [
    { text: "line1\nline2\nline3\nline4\nline5\nline6\nline7\nline8" },
  ]);
  assert.match(out, /```text\nline1/);
  assert.ok(out.endsWith("please review"));
});

test("otherHostSessions hides the live id", () => {
  assert.deepEqual(
    otherHostSessions([{ id: "a" }, { id: "b" }, "c"], "a"),
    ["b", "c"],
  );
  assert.equal(countPasteLines("a\nb\n"), 2);
});

test("renderMarkdown escapes raw HTML and folds long code", () => {
  const html = renderMarkdown('Hello <script>alert(1)</script>\n\n```js\n' + "x\n".repeat(10) + "```");
  assert.equal(html.includes("<script>"), false);
  assert.match(html, /md-code-fold/);
  assert.match(html, /data-md-copy/);
  assert.match(html, /&lt;script&gt;/);
});

test("renderMarkdown keeps short code open with Copy", () => {
  const html = renderMarkdown("```js\nconst n = 1;\n```");
  assert.equal(html.includes("md-code-fold"), false);
  assert.match(html, /md-code-wrap/);
  assert.match(html, /data-md-copy/);
});
