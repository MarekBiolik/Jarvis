import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";
import {
  applyCursorAgentCost,
  loadUsage,
  recordCursorRunUsage,
  rollupUsage,
  upsertUsage,
  usageSummary,
} from "../src/usage.mjs";
import { cleanupRoot, installRoot, makeTempRoot } from "./helpers.mjs";

describe("usage ledger", () => {
  let root;

  beforeEach(() => {
    root = installRoot(makeTempRoot());
  });

  afterEach(() => {
    cleanupRoot(root);
  });

  it("upserts by provider+session+call+model", () => {
    upsertUsage("PROJ-1", {
      provider: "cursor",
      phase: "open",
      sessionId: "agent-1",
      runId: "run-1",
      callId: "call-1",
      modelId: "composer-2.5",
      tokens: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      cost: null,
      pendingCost: true,
    });
    upsertUsage("PROJ-1", {
      provider: "cursor",
      phase: "open",
      sessionId: "agent-1",
      runId: "run-1",
      callId: "call-1",
      modelId: "composer-2.5",
      tokens: { inputTokens: 20, outputTokens: 8, totalTokens: 28 },
      cost: 1.5,
      pendingCost: false,
    });
    const entries = loadUsage("PROJ-1");
    assert.equal(entries.length, 1);
    assert.equal(entries[0].tokens.totalTokens, 28);
    assert.equal(entries[0].cost, 1.5);
    assert.equal(entries[0].pendingCost, false);
  });

  it("rollups keep cost units separate and sum tokens", () => {
    const entries = [
      {
        provider: "cursor",
        phase: "open",
        subtaskId: null,
        sessionId: "a",
        modelId: "composer-2.5",
        tokens: { inputTokens: 100, outputTokens: 20, totalTokens: 120, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 },
        cost: 2,
        costUnit: "cents",
      },
      {
        provider: "cursor",
        phase: "implement",
        subtaskId: "ui",
        sessionId: "b",
        modelId: "composer-2.5",
        tokens: { inputTokens: 50, outputTokens: 10, totalTokens: 60, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 },
        cost: 1,
        costUnit: "cents",
      },
      {
        provider: "copilot",
        phase: "implement",
        subtaskId: "ui",
        sessionId: "c",
        modelId: "gpt-5.4",
        tokens: { inputTokens: 30, outputTokens: 10, totalTokens: 40, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 },
        cost: 0.05,
        costUnit: "ai_credits",
      },
    ];
    const rollup = rollupUsage(entries);
    assert.equal(rollup.total.tokens.totalTokens, 220);
    assert.equal(rollup.total.costs.cents, 3);
    assert.equal(rollup.total.costs.ai_credits, 0.05);
    assert.equal(rollup.byPhase.find((p) => p.phase === "implement").tokens.totalTokens, 100);
    assert.equal(rollup.bySubtask.find((s) => s.subtaskId === "ui").tokens.totalTokens, 100);
    assert.equal(rollup.byModel.length, 2);
  });

  it("records Cursor turn events without double-counting cumulative usage", () => {
    const recorded = recordCursorRunUsage({
      taskKey: "PROJ-1",
      phase: "open",
      sessionId: "agent-1",
      runId: "run-1",
      modelId: "composer-2.5",
      turnUsages: [
        { inputTokens: 10, outputTokens: 2, totalTokens: 12, callId: "t0" },
        { inputTokens: 5, outputTokens: 1, totalTokens: 6, callId: "t1" },
      ],
      cumulativeUsage: { inputTokens: 15, outputTokens: 3, totalTokens: 18 },
      cost: null,
    });
    assert.equal(recorded.recorded, 2);
    assert.equal(recorded.pendingCost, true);
    const entries = loadUsage("PROJ-1");
    assert.equal(entries.length, 2);
    assert.equal(entries.reduce((n, e) => n + e.tokens.totalTokens, 0), 18);
  });

  it("falls back to cumulative Cursor usage when no turn events", () => {
    const recorded = recordCursorRunUsage({
      taskKey: "PROJ-1",
      phase: "verify",
      sessionId: "agent-2",
      runId: "run-2",
      modelId: "composer-2.5",
      turnUsages: [],
      cumulativeUsage: { inputTokens: 40, outputTokens: 10, totalTokens: 50 },
      cost: null,
    });
    assert.equal(recorded.recorded, 1);
    assert.equal(recorded.pendingCost, true);
    assert.equal(loadUsage("PROJ-1")[0].tokens.totalTokens, 50);
  });

  it("fills delayed Cursor cents onto a pending row", () => {
    recordCursorRunUsage({
      taskKey: "PROJ-1",
      phase: "open",
      sessionId: "agent-1",
      runId: "run-1",
      modelId: "composer-2.5",
      cumulativeUsage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 },
      cost: null,
    });
    applyCursorAgentCost("PROJ-1", "agent-1", {
      usage: { totalTokens: 12 },
      cost: { chargedCents: 0.75, rawCostCents: 1 },
      runs: [],
    });
    const entries = loadUsage("PROJ-1");
    assert.equal(entries[0].cost, 0.75);
    assert.equal(entries[0].pendingCost, false);
    const summary = usageSummary("PROJ-1");
    assert.equal(summary.tokens.totalTokens, 12);
    assert.equal(summary.costs.cents, 0.75);
  });
});
