import path from "node:path";
import {
  addRun,
  finishRun,
  hasRunningRun,
  loadTask,
  queueApproval,
  saveTask,
  syncPrs,
} from "./ledger.mjs";
import { planBranches, loadReposConfig } from "./git/branches.mjs";
import { ensureScratch } from "./git/scratch.mjs";
import {
  clearArtifact,
  readArtifact,
  writeProposalArtifact,
} from "./ports/session.mjs";
import { taskDir } from "./paths.mjs";
import { exists } from "./fsutil.mjs";
import {
  clearRunStatus,
  readRunStatus,
} from "./pipeline.mjs";
import {
  applyCursorAgentCost,
  listPendingCursorCost,
} from "./usage.mjs";

async function refreshPendingUsageCosts(task) {
  const pending = listPendingCursorCost(task.key);
  if (!pending.length) return [];
  const apiKey = process.env.CURSOR_API_KEY;
  if (!apiKey) return [];
  const updated = [];
  const sessions = [...new Set(pending.map((e) => e.sessionId).filter(Boolean))];
  try {
    const { Agent } = await import("@cursor/sdk");
    for (const sessionId of sessions) {
      if (typeof Agent.getUsage !== "function") break;
      try {
        const agentUsage = await Agent.getUsage(sessionId, { apiKey });
        updated.push(...applyCursorAgentCost(task.key, sessionId, agentUsage));
      } catch {
        // Cost may still be unavailable; leave pendingCost for a later tick.
      }
    }
  } catch {
    // SDK unavailable in this environment.
  }
  return updated;
}

function anyCiPending(prs) {
  return prs.some((pr) => !pr.merged && pr.ci === "pending");
}

function anyCiRed(prs) {
  return prs.some((pr) => !pr.merged && pr.ci === "red");
}

function anyBehind(prs) {
  return prs.some((pr) => !pr.merged && pr.behind);
}

function openReviewerComments(prs) {
  return prs.flatMap((pr) =>
    (pr.comments ?? [])
      .filter((c) => c.author !== "jarvis")
      .map((c) => ({ ...c, prId: pr.id, repoId: pr.repoId })),
  );
}

function allDraftsReady(prs) {
  return prs.length > 0 && prs.every((pr) => !pr.merged && !pr.draft);
}

function allMerged(prs) {
  return prs.length > 0 && prs.every((pr) => pr.merged);
}

function allCiGreen(prs) {
  return prs.length > 0 && prs.every((pr) => pr.merged || pr.ci === "green");
}

async function refreshPrs(task, codeHost) {
  const live = await codeHost.listForKey(task.key);
  syncPrs(task, live);
  return task;
}

function consumeProposal(task) {
  const proposal = readArtifact(task.key, "proposal.json");
  if (!proposal) return null;
  const id = proposal.id ?? `prop-${task.key}-${proposal.kind}-${Date.now()}`;
  queueApproval(task, {
    id,
    kind: proposal.kind,
    draft: proposal.draft ?? proposal.body ?? "",
    meta: proposal.meta ?? {},
  });
  clearArtifact(task.key, "proposal.json");
  return id;
}

async function applyAcceptedApprovals(task, { issueTracker, jira, codeHost }) {
  const tracker = issueTracker ?? jira;
  const actions = [];
  for (const approval of task.pendingApprovals.filter((a) => a.status === "accepted" && !a.executed)) {
    switch (approval.kind) {
      case "jira_comment":
      case "tracker_comment":
        await tracker.comment(task.key, approval.draft, {
          trackerKind: task.tracker,
        });
        break;
      case "pr_reply":
        await codeHost.reply(approval.meta.prId, approval.draft, {
          inReplyTo: approval.meta.inReplyTo ?? null,
        });
        break;
      case "mark_ready":
        await codeHost.markReady(approval.meta.prId);
        break;
      case "merge":
        await codeHost.merge(approval.meta.prId);
        break;
      default:
        throw new Error(`Unknown approval kind: ${approval.kind}`);
    }
    approval.executed = true;
    approval.executedAt = new Date().toISOString();
    actions.push(approval.kind);
  }
  if (task.pendingApprovals.every((a) => a.status !== "pending") && task.blocked === "approval") {
    task.blocked = null;
  }
  return actions;
}

function attemptKey(phase, reason = "default") {
  return `${phase}:${reason}`;
}

function alreadyAttempted(task, phase, reason = "default") {
  return task.sessionAttempt === attemptKey(phase, reason);
}

function markAttempt(task, phase, reason = "default") {
  task.sessionAttempt = attemptKey(phase, reason);
}

function clearAttempt(task) {
  task.sessionAttempt = null;
}

function resolveIssue(issueTracker, key) {
  return issueTracker?.get?.(key) ?? null;
}

function issueExtra(task, issueTracker, extra = {}) {
  const issue = resolveIssue(issueTracker, task.key) ?? {
    key: task.key,
    title: task.title,
    description: "",
    comments: [],
  };
  return {
    ...extra,
    issue: {
      key: issue.key ?? task.key,
      title: issue.title ?? task.title,
      description: issue.description ?? "",
      comments: issue.comments ?? [],
    },
    humanReply: task.humanReply ?? extra.humanReply,
  };
}

/**
 * Branches stay records only — every phase uses scratch cwd until live git is wired.
 */
async function launchSession(task, phase, { session, reposConfig, issueTracker, jira, extra = {} }) {
  if (hasRunningRun(task)) return null;
  const tracker = issueTracker ?? jira;

  const branches = planBranches(task, reposConfig);
  task.branches = branches;
  const cwd = ensureScratch(task.key);
  const scopedBranches = extra.branches ?? branches;
  extra = issueExtra(task, tracker, {
    ...extra,
    branches: scopedBranches,
    repos: reposConfig.repos,
  });

  const run = await session.launch({ phase, key: task.key, cwd, extra });
  if (run.status === "deferred") {
    task.lastDeferred = {
      phase,
      reason: run.reason,
      at: new Date().toISOString(),
    };
    markAttempt(task, phase, extra.reason ?? "default");
    return { deferred: true, run };
  }

  addRun(task, {
    id: run.id,
    agentId: run.agentId ?? run.id,
    phase,
    status: run.status === "finished" ? "finished" : "running",
    provider: run.provider ?? session.kind ?? null,
    modelId: run.modelId ?? session.modelId ?? null,
    subtaskId: run.subtaskId ?? extra.subtaskId ?? null,
    startedAt: new Date().toISOString(),
    finishedAt: run.status === "finished" ? new Date().toISOString() : undefined,
  });

  if (phase === "open") {
    task.openAgentId = run.agentId ?? run.id;
  }

  markAttempt(task, phase, extra.reason ?? "default");
  task.lastDeferred = null;
  return { deferred: false, run };
}

async function resumeOpenSession(task, { session, issueTracker, jira, reposConfig }) {
  const tracker = issueTracker ?? jira;
  const agentId = task.openAgentId;
  if (!agentId || !session.resume) return null;
  if (hasRunningRun(task)) return null;

  const message =
    task.humanReply ||
    "Human provided a follow-up. Continue the open analysis with this new information.";
  // Chat already appends "you"; tracker intake appends before setting humanReply.

  const cwd = ensureScratch(task.key);
  const result = await session.resume({
    key: task.key,
    agentId,
    message: [
      message,
      "",
      buildIssueContext(task, tracker),
    ].join("\n"),
    cwd,
    extra: { phase: "open" },
  });

  task.humanReply = null;
  markAttempt(task, "open", "followup");

  if (result.status === "deferred") {
    task.lastDeferred = {
      phase: "open",
      reason: result.reason,
      at: new Date().toISOString(),
    };
    return { deferred: true, run: result };
  }

  addRun(task, {
    id: `${result.id}-followup-${Date.now()}`,
    agentId,
    phase: "open",
    status: result.status === "finished" ? "finished" : "running",
    provider: result.provider ?? session.kind ?? null,
    modelId: result.modelId ?? session.modelId ?? null,
    subtaskId: result.subtaskId ?? null,
    startedAt: new Date().toISOString(),
    finishedAt: result.status === "finished" ? new Date().toISOString() : undefined,
  });
  return { deferred: false, run: result };
}

function buildIssueContext(task, issueTracker) {
  const issue = resolveIssue(issueTracker, task.key);
  if (!issue) return `Task: ${task.key} — ${task.title}`;
  return `Issue ${issue.key}: ${issue.title}\n${issue.description ?? ""}`;
}

function consumeFinishedBackground(task) {
  const status = readRunStatus(task.key);
  if (!status) return false;
  const runId = status.runId ?? status.agentId;
  finishRun(task, runId, status.status === "error" ? "error" : "finished");
  // Also match by agentId if id differs
  for (const run of task.runs) {
    if (run.status === "running" && (run.agentId === status.agentId || run.id === status.agentId)) {
      run.status = status.status === "error" ? "error" : "finished";
      run.finishedAt = status.finishedAt ?? new Date().toISOString();
    }
  }
  clearRunStatus(task.key);
  return true;
}

function ingestOpenArtifacts(task) {
  const plan = readArtifact(task.key, "plan.json");
  if (plan) {
    task.plan = {
      path: path.join(taskDir(task.key), "plan.json"),
      basedOn: plan.basedOn ?? task.issueVersion,
      summary: plan.summary ?? null,
    };
    if (Array.isArray(plan.subtasks)) {
      task.subtasks = plan.subtasks.map((s) => ({
        id: s.id,
        title: s.title ?? s.id,
        repoIds: s.repoIds ?? [],
        status: s.status ?? "pending",
      }));
    }
    task.phase = "implement";
    task.blocked = null;
    task.humanReply = null;
    clearAttempt(task);
    clearArtifact(task.key, "clarify.json");
    return "plan";
  }

  const clarify = readArtifact(task.key, "clarify.json");
  if (clarify) {
    consumeProposal(task);
    if (!task.pendingApprovals.some((a) => a.status === "pending" && a.kind === "jira_comment")) {
      const draft =
        clarify.jiraDraft ??
        `Questions on ${task.key}:\n${(clarify.questions ?? []).map((q, i) => `${i + 1}. ${q}`).join("\n")}`;
      writeProposalArtifact(task.key, {
        id: `jira-comment-${task.key}`,
        kind: "jira_comment",
        draft,
        meta: { fromClarify: true },
      });
      consumeProposal(task);
    }
    return "clarify";
  }

  consumeProposal(task);
  return null;
}

function implementArtifactName(subtaskId) {
  if (!subtaskId || subtaskId === "all") return "implement.json";
  return `implement-${subtaskId}.json`;
}

function nextImplementSubtask(task) {
  if (!task.subtasks?.length) {
    return { id: "all", repoIds: [], status: "pending", synthetic: true };
  }
  return task.subtasks.find((s) => s.status !== "done") ?? null;
}

function allImplementSubtasksDone(task) {
  if (!task.subtasks?.length) return true;
  return task.subtasks.every((s) => s.status === "done");
}

async function openDraftsForImplement(task, codeHost, { repoIds, branchRows, subtaskId }) {
  const uniqueRepos = [...new Set(repoIds)];
  for (const repoId of uniqueRepos) {
    const branch =
      branchRows.find((b) => b.repoId === repoId)?.branch ??
      task.branches?.find((b) => b.repoId === repoId)?.branch ??
      `jarvis/${task.key}/${!subtaskId || subtaskId === "all" ? "main" : subtaskId}`;
    await codeHost.openDraft({
      key: task.key,
      repoId,
      branch,
      title: `${task.key}: ${task.title || repoId}${
        subtaskId && subtaskId !== "all" ? ` (${subtaskId})` : ""
      }`,
    });
  }
}

async function ingestImplementArtifacts(task, codeHost) {
  if (!task.subtasks?.length) {
    const result = readArtifact(task.key, "implement.json");
    if (!result) return null;
    const repoIds =
      result.repoIds ??
      task.branches?.map((b) => b.repoId) ??
      [];
    await openDraftsForImplement(task, codeHost, {
      repoIds,
      branchRows: task.branches ?? [],
      subtaskId: "all",
    });
    clearArtifact(task.key, "implement.json");
    clearAttempt(task);
    task.blocked = null;
    await refreshPrs(task, codeHost);
    if (task.prs.length > 0) {
      task.phase = "verify";
      task.blocked = null;
      clearAttempt(task);
    }
    return "implemented";
  }

  let ingested = null;
  for (const sub of task.subtasks) {
    if (sub.status === "done") continue;
    const artifactName = implementArtifactName(sub.id);
    const result = readArtifact(task.key, artifactName);
    if (!result) continue;

    const branchRows = (task.branches ?? []).filter((b) => b.subtaskId === sub.id);
    const repoIds =
      result.repoIds ??
      (branchRows.length ? branchRows.map((b) => b.repoId) : sub.repoIds) ??
      [];
    await openDraftsForImplement(task, codeHost, {
      repoIds,
      branchRows,
      subtaskId: sub.id,
    });
    sub.status = "done";
    clearArtifact(task.key, artifactName);
    clearAttempt(task);
    task.blocked = null;
    ingested = `implemented:${sub.id}`;
    break;
  }

  if (!ingested) return null;

  await refreshPrs(task, codeHost);
  if (allImplementSubtasksDone(task) && task.prs.length > 0) {
    task.phase = "verify";
    task.blocked = null;
    clearAttempt(task);
  }
  return ingested;
}

function ingestVerifyArtifacts(task) {
  const verdict = readArtifact(task.key, "verdict.json");
  if (!verdict) {
    consumeProposal(task);
    return null;
  }

  clearArtifact(task.key, "verdict.json");

  if (verdict.action === "fix") {
    if (anyCiPending(task.prs)) {
      task.blocked = "waiting_ci";
      return "waiting_ci";
    }
    task.blocked = null;
    return "fix";
  }

  if (verdict.action === "ready") {
    for (const pr of task.prs.filter((p) => p.draft)) {
      writeProposalArtifact(task.key, {
        id: `mark-ready-${pr.id}`,
        kind: "mark_ready",
        draft: `Mark PR ${pr.id} (${pr.repoId}) ready for review`,
        meta: { prId: pr.id },
      });
      consumeProposal(task);
    }
    return "ready_proposed";
  }

  if (verdict.action === "reimplement") {
    task.phase = "implement";
    task.blocked = null;
    clearAttempt(task);
    return "reimplement";
  }

  if (verdict.action === "replan") {
    task.phase = "open";
    task.plan = null;
    task.blocked = "replan";
    clearAttempt(task);
    return "replan";
  }

  return null;
}

function ingestMaintainArtifacts(task) {
  const verdict = readArtifact(task.key, "verdict.json");
  if (verdict) {
    clearArtifact(task.key, "verdict.json");
    if (verdict.action === "reimplement") {
      task.phase = "implement";
      task.blocked = null;
      clearAttempt(task);
      return "reimplement";
    }
    if (verdict.action === "replan") {
      task.phase = "open";
      task.plan = null;
      task.blocked = "replan";
      clearAttempt(task);
      return "replan";
    }
  }

  const proposal = readArtifact(task.key, "proposal.json");
  if (proposal) {
    consumeProposal(task);
    return "proposal";
  }
  return null;
}

function maybeAdvanceAfterReady(task) {
  if (
    task.phase === "verify" &&
    allDraftsReady(task.prs) &&
    allCiGreen(task.prs)
  ) {
    task.phase = "maintain";
    task.blocked = null;
    clearAttempt(task);
  }
}

function maybeComplete(task) {
  if (task.phase === "maintain" && allMerged(task.prs)) {
    task.phase = "merged";
    task.blocked = null;
  }
}

function ciFingerprint(task) {
  return (task.prs ?? [])
    .map((p) => `${p.id}:${p.ci}:${p.behind}:${p.draft}:${p.approved}:${(p.comments ?? []).length}`)
    .join("|");
}

/**
 * One step of the phase machine for a single task.
 */
export async function stepTask(key, deps) {
  const { session, reposConfig = loadReposConfig() } = deps;
  const issueTracker = deps.issueTracker ?? deps.jira;
  const jira = issueTracker;
  const codeHost = deps.codeHost ?? deps.bitbucket;
  let task = loadTask(key);
  if (!task) return { key, skipped: true, reason: "missing" };

  const log = [];
  const prevCi = ciFingerprint(task);

  await refreshPrs(task, codeHost);
  const nextCi = ciFingerprint(task);
  if (prevCi !== nextCi) {
    // CI / PR state changed — allow a new session attempt for verify/maintain.
    if (task.phase === "verify" || task.phase === "maintain") {
      clearAttempt(task);
    }
  }

  const executed = await applyAcceptedApprovals(task, { issueTracker, jira, codeHost });
  if (executed.length) {
    log.push({ type: "approvals_executed", kinds: executed });
    await refreshPrs(task, codeHost);
    clearAttempt(task);
  }

  if (consumeFinishedBackground(task)) {
    log.push({ type: "run_finished" });
  }

  const costUpdates = await refreshPendingUsageCosts(task);
  if (costUpdates.length) {
    log.push({ type: "usage_cost_refreshed", count: costUpdates.length });
  }

  maybeAdvanceAfterReady(task);
  maybeComplete(task);

  if (task.phase === "merged") {
    saveTask(task);
    return { key, phase: task.phase, log: [...log, { type: "merged" }] };
  }

  if (hasRunningRun(task)) {
    saveTask(task);
    return { key, phase: task.phase, log: [...log, { type: "busy" }] };
  }

  // Process artifacts from a just-finished fake/live session
  if (task.phase === "open") {
    const ingested = ingestOpenArtifacts(task);
    if (ingested) log.push({ type: "ingest", result: ingested });
  } else if (task.phase === "implement") {
    const ingested = await ingestImplementArtifacts(task, codeHost);
    if (ingested) log.push({ type: "ingest", result: ingested });
  } else if (task.phase === "verify") {
    const ingested = ingestVerifyArtifacts(task);
    if (ingested) log.push({ type: "ingest", result: ingested });
  } else if (task.phase === "maintain") {
    const ingested = ingestMaintainArtifacts(task);
    if (ingested) log.push({ type: "ingest", result: ingested });
  }

  maybeAdvanceAfterReady(task);
  maybeComplete(task);

  if (task.pendingApprovals.some((a) => a.status === "pending")) {
    task.blocked = "approval";
    saveTask(task);
    return { key, phase: task.phase, blocked: task.blocked, log };
  }

  // --- decide next work ---
  // holdNext blocks launchSession only (merge / CI / approvals still run).
  const holdLaunch = () => {
    if (!task.holdNext) return false;
    task.blocked = "held";
    log.push({ type: "held" });
    return true;
  };

  if (task.phase === "open") {
    if (!task.plan) {
      // Human reply with existing open agent → resume instead of new launch
      if (task.humanReply && task.openAgentId) {
        const resumed = await resumeOpenSession(task, { session, issueTracker, jira, reposConfig });
        if (resumed?.deferred) log.push({ type: "deferred", phase: "open", reason: "followup" });
        else if (resumed) {
          log.push({ type: "session", phase: "open", id: resumed.run.id, resume: true });
          if (resumed.run.status === "finished") {
            const ingested = ingestOpenArtifacts(task);
            if (ingested) log.push({ type: "ingest", result: ingested });
          }
        }
      } else if (!alreadyAttempted(task, "open")) {
        if (!holdLaunch()) {
          const launched = await launchSession(task, "open", { session, reposConfig, jira });
          if (launched?.deferred) log.push({ type: "deferred", phase: "open" });
          else if (launched) {
            log.push({ type: "session", phase: "open", id: launched.run.id });
            if (launched.run.status === "finished") {
              const ingested = ingestOpenArtifacts(task);
              if (ingested) log.push({ type: "ingest", result: ingested });
              if (!ingested && !task.pendingApprovals.some((a) => a.status === "pending")) {
                task.blocked = "no_artifact";
                log.push({ type: "no_artifact", phase: "open" });
              }
            }
          }
        }
      }
      // Deferred / already-attempted: leave blocked as-is (chat shows lastDeferred).
    }
  } else if (task.phase === "implement") {
    task.branches = planBranches(task, reposConfig);
    const next = nextImplementSubtask(task);
    if (
      next &&
      task.blocked !== "no_artifact" &&
      !alreadyAttempted(task, "implement", next.id) &&
      !exists(path.join(taskDir(task.key), implementArtifactName(next.id)))
    ) {
      if (!holdLaunch()) {
        const subBranches = (task.branches ?? []).filter((b) => b.subtaskId === next.id);
        const launched = await launchSession(task, "implement", {
          session,
          reposConfig,
          jira,
          extra: {
            subtaskId: next.id,
            reason: next.id,
            branches: subBranches.length ? subBranches : task.branches,
          },
        });
        if (launched?.deferred) {
          log.push({ type: "deferred", phase: "implement", subtaskId: next.id });
        } else if (launched) {
          log.push({
            type: "session",
            phase: "implement",
            id: launched.run.id,
            subtaskId: next.id,
          });
          if (launched.run.status === "finished") {
            const ingested = await ingestImplementArtifacts(task, codeHost);
            if (ingested) log.push({ type: "ingest", result: ingested });
            if (!ingested) {
              task.blocked = "no_artifact";
              log.push({ type: "no_artifact", phase: "implement", subtaskId: next.id });
            }
          }
        }
      }
    }
  } else if (task.phase === "verify" || task.phase === "maintain") {
    if (anyCiPending(task.prs)) {
      task.blocked = "waiting_ci";
      log.push({ type: "waiting_ci" });
      saveTask(task);
      return { key, phase: task.phase, blocked: task.blocked, log };
    }

    if (anyBehind(task.prs)) {
      // Fixture can simulate rebase; live code hosts leave the task blocked.
      if (typeof codeHost.rebase === "function") {
        for (const pr of task.prs.filter((p) => p.behind && !p.merged)) {
          await codeHost.rebase(pr.id);
          log.push({ type: "rebase", prId: pr.id });
        }
        await refreshPrs(task, codeHost);
        task.blocked = "waiting_ci";
        clearAttempt(task);
      } else {
        task.blocked = "behind";
        log.push({ type: "behind" });
      }
      saveTask(task);
      return { key, phase: task.phase, blocked: task.blocked, log };
    }

    if (anyCiRed(task.prs)) {
      if (!alreadyAttempted(task, task.phase, "ci_red") && !holdLaunch()) {
        const launched = await launchSession(task, task.phase, {
          session,
          reposConfig,
          jira,
          extra: { reason: "ci_red" },
        });
        if (launched?.deferred) log.push({ type: "deferred", phase: task.phase, reason: "ci_red" });
        else if (launched) {
          log.push({ type: "session", phase: task.phase, reason: "ci_red", id: launched.run.id });
          if (launched.run.status === "finished") {
            const verdict = readArtifact(task.key, "verdict.json");
            if (verdict?.action === "ci_fix") {
              if (typeof codeHost.setCi === "function") {
                for (const pr of task.prs.filter((p) => p.ci === "red")) {
                  await codeHost.setCi(pr.id, "pending");
                }
              }
              clearArtifact(task.key, "verdict.json");
              await refreshPrs(task, codeHost);
              task.blocked = "waiting_ci";
              clearAttempt(task);
            }
          }
        }
      }
      saveTask(task);
      return { key, phase: task.phase, blocked: task.blocked, log };
    }

    if (!task.holdNext) task.blocked = null;

    if (task.phase === "verify") {
      if (!alreadyAttempted(task, "verify") && !holdLaunch()) {
        const launched = await launchSession(task, "verify", { session, reposConfig, jira });
        if (launched?.deferred) log.push({ type: "deferred", phase: "verify" });
        else if (launched) {
          log.push({ type: "session", phase: "verify", id: launched.run.id });
          if (launched.run.status === "finished") {
            const ingested = ingestVerifyArtifacts(task);
            if (ingested) log.push({ type: "ingest", result: ingested });
            if (!ingested && !task.pendingApprovals.some((a) => a.status === "pending")) {
              task.blocked = "no_artifact";
              log.push({ type: "no_artifact", phase: "verify" });
            }
          }
        }
      }
    } else {
      const comments = openReviewerComments(task.prs);
      const unanswered = comments.filter(
        (c) =>
          !task.prs
            .find((p) => p.id === c.prId)
            ?.comments?.some((r) => r.author === "jarvis" && r.inReplyTo === c.id),
      );

      if (unanswered.length > 0) {
        if (!alreadyAttempted(task, "maintain", "review_comments") && !holdLaunch()) {
          const launched = await launchSession(task, "maintain", {
            session,
            reposConfig,
            jira,
            extra: { reason: "review_comments", comments: unanswered },
          });
          if (launched?.deferred) log.push({ type: "deferred", phase: "maintain" });
          else if (launched) {
            log.push({ type: "session", phase: "maintain", reason: "comments", id: launched.run.id });
            if (launched.run.status === "finished") {
              const ingested = ingestMaintainArtifacts(task);
              if (ingested) log.push({ type: "ingest", result: ingested });
            }
          }
        }
      } else if (
        task.prs.every((p) => p.approved && p.ci === "green" && !p.draft && !p.merged) &&
        unanswered.length === 0
      ) {
        for (const pr of task.prs.filter((p) => !p.merged)) {
          if (
            !task.pendingApprovals.some(
              (a) => a.kind === "merge" && a.meta?.prId === pr.id && a.status === "pending",
            )
          ) {
            writeProposalArtifact(task.key, {
              id: `merge-${pr.id}`,
              kind: "merge",
              draft: `Merge PR ${pr.id} (${pr.repoId}) for ${task.key}`,
              meta: { prId: pr.id },
            });
            consumeProposal(task);
            log.push({ type: "merge_proposed", prId: pr.id });
          }
        }
      }
    }
  }

  maybeAdvanceAfterReady(task);
  maybeComplete(task);
  saveTask(task);
  return { key, phase: task.phase, blocked: task.blocked, log };
}

export async function stepAll(deps, { limit } = {}) {
  const { listTasks } = await import("./ledger.mjs");
  const tasks = listTasks().filter((t) => t.phase !== "merged");
  const parallel = limit ?? deps.reposConfig?.defaults?.parallelRuns ?? 1;
  const results = [];
  let launchedThisTick = 0;

  for (const task of tasks) {
    const alreadyRunning = hasRunningRun(task);
    // Still process approvals / CI refresh even at capacity; block new launches.
    if (!alreadyRunning && launchedThisTick >= parallel) {
      const light = await stepTaskLight(task.key, deps);
      results.push(light);
      continue;
    }
    const result = await stepTask(task.key, deps);
    results.push(result);
    if (result.log?.some((e) => e.type === "session")) launchedThisTick += 1;
  }
  return results;
}

/**
 * Approvals + PR refresh only — no new sessions (used when parallel cap hit).
 */
async function stepTaskLight(key, deps) {
  const issueTracker = deps.issueTracker ?? deps.jira;
  const codeHost = deps.codeHost ?? deps.bitbucket;
  const task = loadTask(key);
  if (!task) return { key, skipped: true, reason: "missing" };
  const log = [];
  await refreshPrs(task, codeHost);
  const executed = await applyAcceptedApprovals(task, { issueTracker, codeHost });
  if (executed.length) log.push({ type: "approvals_executed", kinds: executed });
  maybeAdvanceAfterReady(task);
  maybeComplete(task);
  saveTask(task);
  return { key, phase: task.phase, blocked: task.blocked, log: [...log, { type: "capped" }] };
}

export {
  anyCiPending,
  anyCiRed,
  openReviewerComments,
  applyAcceptedApprovals,
  consumeProposal,
  refreshPrs,
  clearAttempt,
};
