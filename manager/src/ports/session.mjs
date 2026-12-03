import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson, writeText, exists } from "../fsutil.mjs";
import { getPaths, taskDir } from "../paths.mjs";
import { ensureScratch } from "../git/scratch.mjs";
import {
  appendTranscript,
  writeRunStatus,
} from "../pipeline.mjs";
import {
  applyCursorAgentCost,
  recordCursorRunUsage,
} from "../usage.mjs";

const DEFAULT_CURSOR_MODEL = "composer-2.5";

function readPrompt(phase) {
  const file = path.join(getPaths().PROMPTS_DIR, `${phase}.md`);
  if (!exists(file)) return `Run the ${phase} phase for this task.`;
  return fs.readFileSync(file, "utf8");
}

function buildPrompt({ phase, key, cwd, extra = {} }) {
  const template = readPrompt(phase);
  const issue = extra.issue;
  const issueBlock = issue
    ? [
        "Jira issue:",
        `  key: ${issue.key ?? key}`,
        `  title: ${issue.title ?? ""}`,
        `  description: ${issue.description ?? ""}`,
        issue.comments?.length
          ? `  comments:\n${JSON.stringify(issue.comments, null, 2)}`
          : "  comments: []",
      ].join("\n")
    : "";

  return [
    template,
    "",
    `Task key: ${key}`,
    `Phase: ${phase}`,
    `Working directory: ${cwd}`,
    `Task artifacts directory: ${taskDir(key)}`,
    "",
    "Isolation: stay in the scratch / listed cwd. Do not change product-repo checkouts or create local git branches — the manager records intended branches only while Bitbucket is mocked.",
    issueBlock,
    extra.branches ? `Planned branches (record only):\n${JSON.stringify(extra.branches, null, 2)}` : "",
    extra.repos ? `Repos:\n${JSON.stringify(extra.repos, null, 2)}` : "",
    extra.humanReply
      ? `Human follow-up (from chat or Jira):\n${extra.humanReply}`
      : "",
    extra.reason ? `Reason for this run: ${extra.reason}` : "",
    extra.comments
      ? `Review comments to address:\n${JSON.stringify(extra.comments, null, 2)}`
      : "",
    "",
    "Write result artifacts as JSON files under the task artifacts directory.",
    "Do not publish external comments yourself; leave proposal.json for the manager.",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Fake session: applies a scripted handler that writes artifacts and returns.
 * Used by tests and by tick when no CURSOR_API_KEY / no live handler.
 */
export function createFakeSessionPort({ handler } = {}) {
  let seq = 0;
  return {
    kind: "fake",
    async launch({ phase, key, cwd, extra }) {
      const id = `fake-${++seq}-${key}-${phase}`;
      const prompt = buildPrompt({ phase, key, cwd, extra });
      appendTranscript(key, { role: "system", text: `session ${id} started (${phase})` });
      if (handler) {
        await handler({ phase, key, cwd, prompt, runId: id, extra });
      }
      appendTranscript(key, { role: "system", text: `session ${id} finished` });
      return { id, agentId: id, status: "finished", prompt };
    },
    async resume({ key, agentId, message }) {
      appendTranscript(key, { role: "you", text: message });
      if (handler) {
        await handler({
          phase: "resume",
          key,
          cwd: ensureScratch(key),
          prompt: message,
          runId: agentId,
          extra: { resume: true, message },
        });
      }
      appendTranscript(key, { role: "agent", text: `(fake resumed ${agentId})` });
      return { id: agentId, agentId, status: "finished" };
    },
  };
}

async function consumeRunStream(key, run, turnUsages = []) {
  try {
    for await (const event of run.stream()) {
      if (event.type === "assistant") {
        for (const block of event.message?.content ?? []) {
          if (block.type === "text" && block.text) {
            appendTranscript(key, { role: "agent", text: block.text });
          }
        }
      } else if (event.type === "usage" && event.usage) {
        turnUsages.push({
          ...event.usage,
          callId: event.run_id
            ? `${event.run_id}:usage:${turnUsages.length}`
            : undefined,
        });
      }
    }
  } catch (err) {
    appendTranscript(key, {
      role: "system",
      text: `stream error: ${err?.message ?? err}`,
    });
  }
  return turnUsages;
}

async function fetchCursorAgentUsage(agent, agentId, apiKey) {
  try {
    if (typeof agent?.getUsage === "function") {
      return await agent.getUsage();
    }
    const { Agent } = await import("@cursor/sdk");
    if (typeof Agent.getUsage === "function") {
      return await Agent.getUsage(agentId, { apiKey });
    }
  } catch {
    // Billing can lag; next tick retries via pendingCost.
  }
  return null;
}

async function finishLiveRun(key, agentId, run, meta = {}) {
  const turnUsages = meta.turnUsages ?? [];
  const modelId = meta.modelId ?? DEFAULT_CURSOR_MODEL;
  const streamDone = consumeRunStream(key, run, turnUsages);
  try {
    const result = await run.wait();
    await streamDone;
    const status = result?.status ?? "finished";
    const resolvedModel =
      result?.model?.id ?? run.model?.id ?? modelId;
    const agentUsage = await fetchCursorAgentUsage(meta.agent, agentId, meta.apiKey);
    const cost =
      agentUsage?.cost?.chargedCents ?? agentUsage?.cost?.rawCostCents ?? null;
    const recorded = recordCursorRunUsage({
      taskKey: key,
      phase: meta.phase ?? null,
      subtaskId: meta.subtaskId ?? null,
      sessionId: agentId,
      runId: result?.id ?? run.id ?? agentId,
      modelId: resolvedModel,
      turnUsages,
      cumulativeUsage: turnUsages.length ? null : result?.usage ?? run.usage ?? null,
      cost,
    });
    if (cost == null && agentUsage) {
      applyCursorAgentCost(key, agentId, agentUsage);
    }
    writeRunStatus(key, {
      runId: result?.id ?? agentId,
      agentId,
      status: status === "error" ? "error" : "finished",
      result: result?.result ?? null,
      modelId: resolvedModel,
      provider: "cursor",
      usagePendingCost: Boolean(recorded.pendingCost),
      finishedAt: new Date().toISOString(),
    });
    appendTranscript(key, {
      role: "system",
      text: `session ${agentId} ${status}`,
    });
  } catch (err) {
    await streamDone.catch(() => {});
    writeRunStatus(key, {
      runId: agentId,
      agentId,
      status: "error",
      error: String(err?.message ?? err),
      modelId,
      provider: "cursor",
      finishedAt: new Date().toISOString(),
    });
    appendTranscript(key, {
      role: "system",
      text: `session ${agentId} error: ${err?.message ?? err}`,
    });
  }
}

/**
 * Live adapter: launches Cursor SDK local agent when CURSOR_API_KEY is set.
 * Without the key, returns a deferred result so tick does not burn tokens.
 * Launch returns immediately with status running; completion is written to run-status.json.
 */
export function createCursorSessionPort({
  apiKey = process.env.CURSOR_API_KEY,
  modelId = DEFAULT_CURSOR_MODEL,
} = {}) {
  return {
    kind: "cursor",
    modelId,
    async launch({ phase, key, cwd, extra }) {
      if (!apiKey) {
        return {
          id: null,
          agentId: null,
          status: "deferred",
          reason: "CURSOR_API_KEY not set — session not launched",
          prompt: buildPrompt({ phase, key, cwd, extra }),
          provider: "cursor",
          modelId,
        };
      }

      const { Agent } = await import("@cursor/sdk");
      const prompt = buildPrompt({ phase, key, cwd, extra });
      const resolvedModel = extra.modelId ?? modelId;
      const agent = await Agent.create({
        apiKey,
        model: { id: resolvedModel },
        local: { cwd },
      });
      const agentId = agent.agentId ?? agent.id ?? `cursor-${key}-${phase}-${Date.now()}`;
      appendTranscript(key, {
        role: "system",
        text: `session ${agentId} started (${phase})`,
      });
      const run = await agent.send(prompt);
      // Do not await wait() — tick must return; next tick finishes via run-status.json
      finishLiveRun(key, agentId, run, {
        agent,
        apiKey,
        phase,
        subtaskId: extra.subtaskId ?? null,
        modelId: resolvedModel,
        turnUsages: [],
      });
      return {
        id: agentId,
        agentId,
        status: "running",
        prompt,
        provider: "cursor",
        modelId: resolvedModel,
        subtaskId: extra.subtaskId ?? null,
      };
    },
    async resume({ key, agentId, message, cwd, extra = {} }) {
      if (!apiKey) {
        appendTranscript(key, { role: "you", text: message });
        return {
          id: agentId,
          agentId,
          status: "deferred",
          reason: "CURSOR_API_KEY not set — message stored only",
          provider: "cursor",
          modelId,
        };
      }
      const { Agent } = await import("@cursor/sdk");
      appendTranscript(key, { role: "you", text: message });
      const agent = await Agent.resume(agentId, { apiKey });
      const run = await agent.send(message);
      finishLiveRun(key, agentId, run, {
        agent,
        apiKey,
        phase: extra.phase ?? "open",
        subtaskId: extra.subtaskId ?? null,
        modelId: extra.modelId ?? modelId,
        turnUsages: [],
      });
      return {
        id: agentId,
        agentId,
        status: "running",
        provider: "cursor",
        modelId: extra.modelId ?? modelId,
        subtaskId: extra.subtaskId ?? null,
      };
    },
  };
}

export function createSessionPort(options = {}) {
  if (options.handler || options.fake) {
    return createFakeSessionPort(options);
  }
  return createCursorSessionPort(options);
}

/** Helpers for fake handlers / tests to drop artifacts. */
export function writePlanArtifact(key, plan, { markdown } = {}) {
  const dir = taskDir(key);
  writeJson(path.join(dir, "plan.json"), plan);
  if (markdown) writeText(path.join(dir, "plan.md"), markdown);
}

export function writeClarifyArtifact(key, clarify) {
  writeJson(path.join(taskDir(key), "clarify.json"), clarify);
}

export function writeProposalArtifact(key, proposal) {
  writeJson(path.join(taskDir(key), "proposal.json"), proposal);
}

export function writeVerdictArtifact(key, verdict) {
  writeJson(path.join(taskDir(key), "verdict.json"), verdict);
}

export function readArtifact(key, name) {
  return readJson(path.join(taskDir(key), name), null);
}

export function clearArtifact(key, name) {
  const file = path.join(taskDir(key), name);
  if (exists(file)) fs.unlinkSync(file);
}

export { ensureScratch, buildPrompt, readPrompt };
