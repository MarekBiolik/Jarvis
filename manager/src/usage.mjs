import path from "node:path";
import { readJson, writeJson, ensureDir } from "./fsutil.mjs";
import { taskDir } from "./paths.mjs";

export const COST_UNITS = {
  cursor: "cents",
  copilot: "ai_credits",
};

export function emptyTokens() {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
  };
}

export function normalizeTokens(raw = {}) {
  const inputTokens = Number(raw.inputTokens ?? 0) || 0;
  const outputTokens = Number(raw.outputTokens ?? 0) || 0;
  const cacheReadTokens = Number(raw.cacheReadTokens ?? 0) || 0;
  const cacheWriteTokens = Number(raw.cacheWriteTokens ?? 0) || 0;
  const reasoningTokens = Number(raw.reasoningTokens ?? 0) || 0;
  const totalTokens =
    Number(raw.totalTokens ?? 0) ||
    inputTokens + outputTokens;
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens,
    reasoningTokens,
  };
}

export function addTokens(a = emptyTokens(), b = emptyTokens()) {
  return {
    inputTokens: (a.inputTokens ?? 0) + (b.inputTokens ?? 0),
    outputTokens: (a.outputTokens ?? 0) + (b.outputTokens ?? 0),
    cacheReadTokens: (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0),
    cacheWriteTokens: (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0),
    totalTokens: (a.totalTokens ?? 0) + (b.totalTokens ?? 0),
    reasoningTokens: (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0),
  };
}

export function usageEntryKey({ provider, sessionId, callId, modelId }) {
  return `${provider}|${sessionId}|${callId}|${modelId}`;
}

export function usageFile(taskKey) {
  return path.join(taskDir(taskKey), "usage.json");
}

export function loadUsage(taskKey) {
  const data = readJson(usageFile(taskKey), { entries: [] });
  return Array.isArray(data?.entries) ? data.entries : [];
}

export function saveUsage(taskKey, entries) {
  ensureDir(taskDir(taskKey));
  writeJson(usageFile(taskKey), {
    entries,
    updatedAt: new Date().toISOString(),
  });
  return entries;
}

/**
 * Upsert one usage row. Same provider/session/call/model replaces the prior row.
 */
export function upsertUsage(taskKey, partial) {
  const provider = partial.provider ?? "cursor";
  const sessionId = partial.sessionId ?? partial.agentId ?? "unknown";
  const callId = partial.callId ?? partial.runId ?? "unknown";
  const modelId = partial.modelId ?? "unknown";
  const key = usageEntryKey({ provider, sessionId, callId, modelId });
  const entries = loadUsage(taskKey);
  const next = {
    key,
    taskKey,
    provider,
    phase: partial.phase ?? null,
    subtaskId: partial.subtaskId ?? null,
    sessionId,
    runId: partial.runId ?? null,
    callId,
    modelId,
    tokens: normalizeTokens(partial.tokens),
    cost: partial.cost ?? null,
    costUnit: partial.costUnit ?? COST_UNITS[provider] ?? null,
    pendingCost: Boolean(partial.pendingCost),
    recordedAt: partial.recordedAt ?? new Date().toISOString(),
  };
  const idx = entries.findIndex((e) => e.key === key);
  if (idx >= 0) {
    const prev = entries[idx];
    entries[idx] = {
      ...prev,
      ...next,
      tokens: next.tokens,
      cost: next.cost ?? prev.cost,
      pendingCost:
        next.cost != null ? false : next.pendingCost || prev.pendingCost,
      recordedAt: next.recordedAt,
    };
  } else {
    entries.push(next);
  }
  saveUsage(taskKey, entries);
  return entries[idx >= 0 ? idx : entries.length - 1];
}

export function patchUsageCost(taskKey, { provider, sessionId, callId, modelId }, cost) {
  const key = usageEntryKey({ provider, sessionId, callId, modelId });
  const entries = loadUsage(taskKey);
  const row = entries.find((e) => e.key === key);
  if (!row) return null;
  row.cost = cost;
  row.pendingCost = false;
  row.costUnit = row.costUnit ?? COST_UNITS[provider] ?? null;
  row.recordedAt = new Date().toISOString();
  saveUsage(taskKey, entries);
  return row;
}

function emptyBucket(meta = {}) {
  return {
    ...meta,
    tokens: emptyTokens(),
    costs: {},
  };
}

function addCost(bucket, unit, amount) {
  if (unit == null || amount == null || Number.isNaN(Number(amount))) return;
  bucket.costs[unit] = (bucket.costs[unit] ?? 0) + Number(amount);
}

/**
 * Aggregate entries. Cost stays split by unit (never mixes cursor cents with Copilot credits).
 */
export function rollupUsage(entries = []) {
  const byPhase = new Map();
  const bySubtask = new Map();
  const bySession = new Map();
  const byModel = new Map();
  const byProvider = new Map();
  const total = emptyBucket();

  for (const entry of entries) {
    const tokens = normalizeTokens(entry.tokens);
    total.tokens = addTokens(total.tokens, tokens);
    addCost(total, entry.costUnit, entry.cost);

    const phase = entry.phase ?? "unknown";
    if (!byPhase.has(phase)) byPhase.set(phase, emptyBucket({ phase }));
    const phaseBucket = byPhase.get(phase);
    phaseBucket.tokens = addTokens(phaseBucket.tokens, tokens);
    addCost(phaseBucket, entry.costUnit, entry.cost);

    const subtaskId = entry.subtaskId ?? "none";
    if (!bySubtask.has(subtaskId)) bySubtask.set(subtaskId, emptyBucket({ subtaskId }));
    const subBucket = bySubtask.get(subtaskId);
    subBucket.tokens = addTokens(subBucket.tokens, tokens);
    addCost(subBucket, entry.costUnit, entry.cost);

    const sessionId = entry.sessionId ?? "unknown";
    if (!bySession.has(sessionId)) {
      bySession.set(sessionId, emptyBucket({ sessionId, provider: entry.provider }));
    }
    const sessionBucket = bySession.get(sessionId);
    sessionBucket.tokens = addTokens(sessionBucket.tokens, tokens);
    addCost(sessionBucket, entry.costUnit, entry.cost);

    const modelId = entry.modelId ?? "unknown";
    if (!byModel.has(modelId)) {
      byModel.set(modelId, emptyBucket({ modelId, provider: entry.provider }));
    }
    const modelBucket = byModel.get(modelId);
    modelBucket.tokens = addTokens(modelBucket.tokens, tokens);
    addCost(modelBucket, entry.costUnit, entry.cost);

    const provider = entry.provider ?? "unknown";
    if (!byProvider.has(provider)) byProvider.set(provider, emptyBucket({ provider }));
    const providerBucket = byProvider.get(provider);
    providerBucket.tokens = addTokens(providerBucket.tokens, tokens);
    addCost(providerBucket, entry.costUnit, entry.cost);
  }

  return {
    total,
    byPhase: [...byPhase.values()],
    bySubtask: [...bySubtask.values()],
    bySession: [...bySession.values()],
    byModel: [...byModel.values()],
    byProvider: [...byProvider.values()],
  };
}

export function usagePayload(taskKey) {
  const entries = loadUsage(taskKey);
  return {
    taskKey,
    entries,
    rollup: rollupUsage(entries),
  };
}

/** Compact summary for pipeline cards. */
export function usageSummary(taskKey) {
  const { rollup, entries } = usagePayload(taskKey);
  if (!entries.length) return null;
  return {
    tokens: rollup.total.tokens,
    costs: rollup.total.costs,
    byPhase: rollup.byPhase.map((b) => ({
      phase: b.phase,
      totalTokens: b.tokens.totalTokens,
      costs: b.costs,
    })),
    bySubtask: rollup.bySubtask.map((b) => ({
      subtaskId: b.subtaskId,
      totalTokens: b.tokens.totalTokens,
      costs: b.costs,
    })),
    byModel: rollup.byModel.map((b) => ({
      modelId: b.modelId,
      provider: b.provider,
      totalTokens: b.tokens.totalTokens,
      costs: b.costs,
    })),
  };
}

/**
 * Record Cursor run usage. Prefer discrete turn events; fall back to cumulative RunResult.usage once.
 * Returns whether cost still needs a later getUsage fill.
 */
export function recordCursorRunUsage({
  taskKey,
  phase,
  subtaskId = null,
  sessionId,
  runId,
  modelId,
  turnUsages = [],
  cumulativeUsage = null,
  cost = null,
}) {
  const turns = turnUsages.filter(Boolean);
  if (turns.length) {
    let pendingCost = cost == null;
    turns.forEach((usage, index) => {
      const callId = usage.callId ?? `${runId}:turn:${index}`;
      upsertUsage(taskKey, {
        provider: "cursor",
        phase,
        subtaskId,
        sessionId,
        runId,
        callId,
        modelId,
        tokens: usage,
        cost: index === 0 ? cost : null,
        costUnit: COST_UNITS.cursor,
        pendingCost: index === 0 ? pendingCost : false,
      });
    });
    if (cost != null) {
      // Attach billed cost to the first turn row only (agent-level total).
      pendingCost = false;
    }
    return { pendingCost, recorded: turns.length };
  }

  if (cumulativeUsage) {
    const pendingCost = cost == null;
    upsertUsage(taskKey, {
      provider: "cursor",
      phase,
      subtaskId,
      sessionId,
      runId,
      callId: runId,
      modelId,
      tokens: cumulativeUsage,
      cost,
      costUnit: COST_UNITS.cursor,
      pendingCost,
    });
    return { pendingCost, recorded: 1 };
  }

  return { pendingCost: false, recorded: 0 };
}

export function listPendingCursorCost(taskKey) {
  return loadUsage(taskKey).filter(
    (e) => e.provider === "cursor" && e.pendingCost && e.sessionId,
  );
}

/**
 * Record one Copilot `assistant.usage` call. `event.cost` is a premium multiplier, not AI credits.
 */
export function recordCopilotCallUsage({
  taskKey,
  phase,
  subtaskId = null,
  sessionId,
  runId,
  event = {},
}) {
  const data = event.data ?? event;
  const modelId = data.model ?? "unknown";
  const callId =
    data.apiCallId ??
    data.providerCallId ??
    data.serviceRequestId ??
    `${runId}:call:${Date.now()}:${Math.random().toString(16).slice(2, 8)}`;
  return upsertUsage(taskKey, {
    provider: "copilot",
    phase,
    subtaskId,
    sessionId,
    runId,
    callId,
    modelId,
    tokens: {
      inputTokens: data.inputTokens,
      outputTokens: data.outputTokens,
      cacheReadTokens: data.cacheReadTokens,
      cacheWriteTokens: data.cacheWriteTokens,
      reasoningTokens: data.reasoningTokens,
      totalTokens:
        (Number(data.inputTokens ?? 0) || 0) + (Number(data.outputTokens ?? 0) || 0),
    },
    cost: null,
    costUnit: COST_UNITS.copilot,
    pendingCost: true,
  });
}

/** Convert nano-AI units to AI credits (1 credit = $0.01). */
export function nanoAiuToCredits(totalNanoAiu) {
  if (totalNanoAiu == null) return null;
  return Number(totalNanoAiu) / 1e9;
}

/**
 * Apply `session.usage.getMetrics()` totals onto pending Copilot rows (per model).
 * Credits are stamped once per model (first pending row); siblings clear pendingCost.
 */
export function applyCopilotMetrics(taskKey, sessionId, metrics) {
  if (!metrics) return [];
  const entries = loadUsage(taskKey);
  const sessionRows = entries.filter(
    (e) => e.provider === "copilot" && e.sessionId === sessionId,
  );
  if (!sessionRows.length) return [];

  const updated = [];
  const modelMetrics = metrics.modelMetrics ?? {};
  const creditedModels = new Set();

  for (const [modelId, metric] of Object.entries(modelMetrics)) {
    const credits = nanoAiuToCredits(metric?.totalNanoAiu);
    if (credits == null) continue;
    const pendingForModel = sessionRows.filter(
      (e) => e.modelId === modelId && e.pendingCost,
    );
    if (!pendingForModel.length) continue;
    const target = pendingForModel[0];
    target.cost = credits;
    target.costUnit = COST_UNITS.copilot;
    target.pendingCost = false;
    for (const sibling of pendingForModel.slice(1)) {
      sibling.pendingCost = false;
    }
    creditedModels.add(modelId);
    updated.push(target);
  }

  if (!updated.length) {
    const credits = nanoAiuToCredits(metrics.totalNanoAiu);
    if (credits != null) {
      const pending = sessionRows.find((e) => e.pendingCost) ?? sessionRows[0];
      pending.cost = credits;
      pending.costUnit = COST_UNITS.copilot;
      pending.pendingCost = false;
      updated.push(pending);
    }
  }

  saveUsage(taskKey, entries);
  return updated;
}

export function applyCursorAgentCost(taskKey, sessionId, agentUsage) {
  if (!agentUsage) return [];
  const entries = loadUsage(taskKey).filter(
    (e) => e.provider === "cursor" && e.sessionId === sessionId,
  );
  if (!entries.length) return [];

  const charged = agentUsage.cost?.chargedCents;
  const raw = agentUsage.cost?.rawCostCents;
  const amount = charged ?? raw;
  if (amount == null) return [];

  // Prefer matching per-run breakdown; otherwise stamp the first pending row.
  const updated = [];
  const runs = Array.isArray(agentUsage.runs) ? agentUsage.runs : [];
  for (const run of runs) {
    const runCost = run.cost?.chargedCents ?? run.cost?.rawCostCents;
    if (runCost == null) continue;
    const match =
      entries.find((e) => e.callId === run.runId || e.runId === run.runId) ??
      entries.find((e) => e.pendingCost);
    if (!match) continue;
    const row = patchUsageCost(
      taskKey,
      {
        provider: "cursor",
        sessionId: match.sessionId,
        callId: match.callId,
        modelId: match.modelId,
      },
      runCost,
    );
    if (row) updated.push(row);
  }

  if (!updated.length) {
    const pending = entries.find((e) => e.pendingCost) ?? entries[0];
    const row = patchUsageCost(
      taskKey,
      {
        provider: "cursor",
        sessionId: pending.sessionId,
        callId: pending.callId,
        modelId: pending.modelId,
      },
      amount,
    );
    if (row) updated.push(row);
  }
  return updated;
}
