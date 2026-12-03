import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";
import {
  applyCopilotMetrics,
  applyCursorAgentCost,
  loadUsage,
  nanoAiuToCredits,
  recordCopilotCallUsage,
  recordCursorRunUsage,
  rollupUsage,
  upsertUsage,
  usageSummary,
} from "../src/usage.mjs";
import { createSessionPort } from "../src/ports/session.mjs";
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

  it("records Copilot multi-model calls and fills AI credits from metrics", () => {
    assert.equal(nanoAiuToCredits(2_500_000_000), 2.5);
    recordCopilotCallUsage({
      taskKey: "PROJ-1",
      phase: "implement",
      sessionId: "copilot-1",
      runId: "run-1",
      event: {
        data: {
          model: "gpt-5.4",
          inputTokens: 100,
          outputTokens: 20,
          apiCallId: "call-a",
          cost: 1,
        },
      },
    });
    recordCopilotCallUsage({
      taskKey: "PROJ-1",
      phase: "implement",
      sessionId: "copilot-1",
      runId: "run-1",
      event: {
        data: {
          model: "claude-sonnet-4.5",
          inputTokens: 50,
          outputTokens: 10,
          apiCallId: "call-b",
          cost: 0.33,
        },
      },
    });
    applyCopilotMetrics("PROJ-1", "copilot-1", {
      totalNanoAiu: 3_000_000_000,
      modelMetrics: {
        "gpt-5.4": { totalNanoAiu: 2_000_000_000, usage: { inputTokens: 100, outputTokens: 20 } },
        "claude-sonnet-4.5": {
          totalNanoAiu: 1_000_000_000,
          usage: { inputTokens: 50, outputTokens: 10 },
        },
      },
    });
    const entries = loadUsage("PROJ-1");
    assert.equal(entries.length, 2);
    assert.equal(entries.find((e) => e.modelId === "gpt-5.4").cost, 2);
    assert.equal(entries.find((e) => e.modelId === "claude-sonnet-4.5").cost, 1);
    const summary = usageSummary("PROJ-1");
    assert.equal(summary.tokens.totalTokens, 180);
    assert.equal(summary.costs.ai_credits, 3);
    assert.equal(summary.byModel.length, 2);
  });

  it("defers Copilot launch without auth", async () => {
    const prev = {
      COPILOT_GITHUB_TOKEN: process.env.COPILOT_GITHUB_TOKEN,
      GITHUB_TOKEN: process.env.GITHUB_TOKEN,
      GH_TOKEN: process.env.GH_TOKEN,
      COPILOT_USE_LOGGED_IN: process.env.COPILOT_USE_LOGGED_IN,
    };
    delete process.env.COPILOT_GITHUB_TOKEN;
    delete process.env.GITHUB_TOKEN;
    delete process.env.GH_TOKEN;
    delete process.env.COPILOT_USE_LOGGED_IN;
    try {
      const session = createSessionPort({ provider: "copilot", modelId: "gpt-5.4" });
      assert.equal(session.kind, "copilot");
      const result = await session.launch({
        phase: "open",
        key: "PROJ-1",
        cwd: root,
        extra: {},
      });
      assert.equal(result.status, "deferred");
      assert.match(result.reason, /Copilot auth/);
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
