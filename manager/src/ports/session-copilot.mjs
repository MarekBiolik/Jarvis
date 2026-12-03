import {
  appendTranscript,
  writeRunStatus,
} from "../pipeline.mjs";
import {
  applyCopilotMetrics,
  loadUsage,
  recordCopilotCallUsage,
} from "../usage.mjs";
import { buildPrompt } from "./session-prompt.mjs";

const DEFAULT_COPILOT_MODEL = "gpt-5.4";

let sharedClient = null;
let sharedClientKey = null;

function resolveAuth({ githubToken, useLoggedInUser } = {}) {
  const token =
    githubToken ||
    process.env.COPILOT_GITHUB_TOKEN ||
    process.env.GH_TOKEN ||
    process.env.GITHUB_TOKEN ||
    null;
  const loggedIn =
    useLoggedInUser === true || process.env.COPILOT_USE_LOGGED_IN === "1";
  return { token, loggedIn };
}

function hasCopilotAuth(options = {}) {
  const { token, loggedIn } = resolveAuth(options);
  return Boolean(token || loggedIn);
}

async function getClient(options = {}) {
  const { token, loggedIn } = resolveAuth(options);
  const key = token ? `token:${token.slice(0, 8)}` : loggedIn ? "logged-in" : "none";
  if (sharedClient && sharedClientKey === key) return sharedClient;

  const { CopilotClient } = await import("@microsoft/copilot-sdk");
  const clientOptions = { mode: "coding-agent" };
  if (token) {
    clientOptions.github = { token, useLoggedInUser: false };
  } else if (loggedIn) {
    clientOptions.github = { useLoggedInUser: true };
  }
  sharedClient = new CopilotClient(clientOptions);
  sharedClientKey = key;
  if (typeof sharedClient.start === "function") {
    await sharedClient.start();
  }
  return sharedClient;
}

function eventData(event) {
  return event?.data ?? event ?? {};
}

async function finishCopilotTurn({
  session,
  key,
  agentId,
  runId,
  phase,
  subtaskId,
  modelId,
  unsubscribers,
}) {
  try {
    let metrics = null;
    try {
      metrics = await session.rpc?.usage?.getMetrics?.();
    } catch {
      // Metrics may be experimental / unavailable.
    }
    if (metrics) {
      applyCopilotMetrics(key, agentId, metrics);
    }
    writeRunStatus(key, {
      runId,
      agentId,
      status: "finished",
      modelId,
      provider: "copilot",
      usagePendingCost: loadUsage(key).some(
        (e) => e.sessionId === agentId && e.pendingCost,
      ),
      finishedAt: new Date().toISOString(),
    });
    appendTranscript(key, {
      role: "system",
      text: `session ${agentId} finished`,
    });
  } catch (err) {
    writeRunStatus(key, {
      runId,
      agentId,
      status: "error",
      error: String(err?.message ?? err),
      modelId,
      provider: "copilot",
      phase,
      subtaskId,
      finishedAt: new Date().toISOString(),
    });
    appendTranscript(key, {
      role: "system",
      text: `session ${agentId} error: ${err?.message ?? err}`,
    });
  } finally {
    for (const off of unsubscribers) {
      try {
        off();
      } catch {
        // ignore
      }
    }
    try {
      await session.disconnect?.();
    } catch {
      // ignore
    }
  }
}

function wireSessionUsage(session, {
  key,
  agentId,
  runId,
  phase,
  subtaskId,
  modelId,
}) {
  const unsubscribers = [];
  unsubscribers.push(
    session.on("assistant.message_delta", (event) => {
      const text = eventData(event).deltaContent ?? eventData(event).content;
      if (text) appendTranscript(key, { role: "agent", text });
    }),
  );
  unsubscribers.push(
    session.on("assistant.message", (event) => {
      const text = eventData(event).content;
      if (text) appendTranscript(key, { role: "agent", text });
    }),
  );
  unsubscribers.push(
    session.on("assistant.usage", (event) => {
      recordCopilotCallUsage({
        taskKey: key,
        phase,
        subtaskId,
        sessionId: agentId,
        runId,
        event,
      });
    }),
  );

  const done = new Promise((resolve) => {
    unsubscribers.push(
      session.on("session.idle", () => resolve("idle")),
    );
    unsubscribers.push(
      session.on("session.error", (event) => {
        appendTranscript(key, {
          role: "system",
          text: `copilot error: ${eventData(event).message ?? "unknown"}`,
        });
        resolve("error");
      }),
    );
  });

  done.then(async () => {
    await finishCopilotTurn({
      session,
      key,
      agentId,
      runId,
      phase,
      subtaskId,
      modelId,
      unsubscribers,
    });
  });

  return { unsubscribers, done };
}

/**
 * Live Copilot adapter. One CopilotClient per process; sessions complete via run-status.json.
 */
export function createCopilotSessionPort({
  githubToken,
  useLoggedInUser,
  modelId = DEFAULT_COPILOT_MODEL,
} = {}) {
  const authOptions = { githubToken, useLoggedInUser };
  return {
    kind: "copilot",
    modelId,
    async launch({ phase, key, cwd, extra }) {
      if (!hasCopilotAuth(authOptions)) {
        return {
          id: null,
          agentId: null,
          status: "deferred",
          reason:
            "Copilot auth not set — set COPILOT_GITHUB_TOKEN/GITHUB_TOKEN or COPILOT_USE_LOGGED_IN=1",
          prompt: buildPrompt({ phase, key, cwd, extra }),
          provider: "copilot",
          modelId,
        };
      }

      const { approveAll } = await import("@microsoft/copilot-sdk");
      const client = await getClient(authOptions);
      const resolvedModel = extra.modelId ?? modelId;
      const prompt = buildPrompt({ phase, key, cwd, extra });
      const session = await client.createSession({
        model: resolvedModel,
        workingDirectory: cwd,
        permissions: { onRequest: approveAll },
        filesystem: { trustWorkingDirectory: "session" },
      });
      const agentId = session.sessionId ?? `copilot-${key}-${phase}-${Date.now()}`;
      const runId = `${agentId}:run:${Date.now()}`;
      appendTranscript(key, {
        role: "system",
        text: `session ${agentId} started (${phase})`,
      });
      wireSessionUsage(session, {
        key,
        agentId,
        runId,
        phase,
        subtaskId: extra.subtaskId ?? null,
        modelId: resolvedModel,
      });
      // Fire and forget — tick returns; completion lands in run-status.json
      session.send({ prompt }).catch((err) => {
        writeRunStatus(key, {
          runId,
          agentId,
          status: "error",
          error: String(err?.message ?? err),
          modelId: resolvedModel,
          provider: "copilot",
          finishedAt: new Date().toISOString(),
        });
      });
      return {
        id: agentId,
        agentId,
        status: "running",
        prompt,
        provider: "copilot",
        modelId: resolvedModel,
        subtaskId: extra.subtaskId ?? null,
      };
    },
    async resume({ key, agentId, message, cwd, extra = {} }) {
      if (!hasCopilotAuth(authOptions)) {
        appendTranscript(key, { role: "you", text: message });
        return {
          id: agentId,
          agentId,
          status: "deferred",
          reason:
            "Copilot auth not set — set COPILOT_GITHUB_TOKEN/GITHUB_TOKEN or COPILOT_USE_LOGGED_IN=1",
          provider: "copilot",
          modelId,
        };
      }
      const { approveAll } = await import("@microsoft/copilot-sdk");
      const client = await getClient(authOptions);
      appendTranscript(key, { role: "you", text: message });
      const session = await client.resumeSession(agentId, {
        workingDirectory: cwd,
        permissions: { onRequest: approveAll },
      });
      const resolvedModel = extra.modelId ?? modelId;
      const runId = `${agentId}:run:${Date.now()}`;
      wireSessionUsage(session, {
        key,
        agentId,
        runId,
        phase: extra.phase ?? "open",
        subtaskId: extra.subtaskId ?? null,
        modelId: resolvedModel,
      });
      session.send({ prompt: message }).catch((err) => {
        writeRunStatus(key, {
          runId,
          agentId,
          status: "error",
          error: String(err?.message ?? err),
          modelId: resolvedModel,
          provider: "copilot",
          finishedAt: new Date().toISOString(),
        });
      });
      return {
        id: agentId,
        agentId,
        status: "running",
        provider: "copilot",
        modelId: resolvedModel,
        subtaskId: extra.subtaskId ?? null,
      };
    },
  };
}

export { hasCopilotAuth, DEFAULT_COPILOT_MODEL };
