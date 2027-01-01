import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { acceptWebSocket } from "./ws-lite.mjs";
import { buildOrbitPayload } from "../tools/orbit/orbit-scan.mjs";
import {
  applySkillUsage,
  scanSkillUsage,
} from "../tools/orbit/skill-usage.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "shell", "dist");
const ORBIT_DIST = path.join(DIST, "orbit");
const PROTOTYPES = path.join(ROOT, "shell", "prototypes");
const TMP = path.join(ROOT, "demo", "tmp");
const WORKBENCH_FIXTURE = JSON.parse(
  fs.readFileSync(path.join(ROOT, "contracts", "examples", "workbench.ok.json"), "utf8"),
);
const INTENT_HEADER = "x-board-intent";
const INTENT_VALUE = "1";
const DEFAULT_PORT = Number(process.env.JARVIS_DEMO_PORT ?? 5212);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".map": "application/json",
  ".woff2": "font/woff2",
};

function parseArgs(argv) {
  const out = {
    port: DEFAULT_PORT,
    liveChat: false,
    workdir: null,
    writable: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--port") out.port = Number(argv[++i]);
    else if (a.startsWith("--port=")) out.port = Number(a.slice(7));
    else if (a === "--live-chat") out.liveChat = true;
    else if (a === "--workdir") out.workdir = argv[++i];
    else if (a === "--writable") out.writable = true;
  }
  return out;
}

/** Enable Mine-lane cards with host-declared actions for local screenshots. */
export function applyWritableDemo(state) {
  state.shellConfig.readOnly = false;
  state.shellConfig.allowSettingsWrite = true;
  state.shellConfig.features.automation = true;
  state.shellConfig.features.automationScanStart = true;
  state.shellConfig.features.previewInMine = true;
  state.automation = {
    dispatch: { available: true, paused: true, dailyCap: 10, dailyCount: 2, error: null },
    intake: { available: true, paused: true, error: null },
    pr: { available: true, paused: true, error: null },
  };
  state.automationScans = new Map();
  state.previewTokens = new Map();
  state.notices = [
    {
      id: "tracker-lag",
      level: "warning",
      message: "Tracker lag on proj-a — refresh when ready.",
      actions: [{ id: "ack", label: "Ack", kind: "button" }],
    },
    {
      id: "intake-paused",
      level: "error",
      message:
        "Intake scan paused after failure · last 2025-04-21T11:40:00Z · next queued when resumed.",
      actions: [
        {
          id: "resume-scan",
          label: "Resume scan",
          kind: "button",
          enabled: true,
        },
      ],
    },
  ];
  state.boardActions = [
    {
      id: "add-analysis",
      label: "Add analysis",
      kind: "button",
      column: "analysis",
      requiresRequestId: true,
      fields: [
        {
          name: "kind",
          label: "Input",
          type: "select",
          required: true,
          options: [
            { id: "url", label: "URL" },
            { id: "jira", label: "Jira #" },
          ],
        },
        {
          name: "url",
          label: "URL",
          type: "text",
          required: true,
          when: { kind: "url" },
        },
        {
          name: "jira",
          label: "Jira number",
          type: "text",
          required: true,
          when: { kind: "jira" },
        },
        { name: "prompt", label: "Extra prompt", type: "textarea" },
      ],
    },
    {
      id: "add-review",
      label: "Add review",
      kind: "button",
      column: "review",
      requiresRequestId: true,
      fields: [
        {
          name: "kind",
          label: "Input",
          type: "select",
          required: true,
          options: [
            { id: "url", label: "URL" },
            { id: "pr", label: "Repo + PR #" },
          ],
        },
        {
          name: "url",
          label: "URL",
          type: "text",
          required: true,
          when: { kind: "url" },
        },
        {
          name: "repo",
          label: "Repo",
          type: "text",
          required: true,
          when: { kind: "pr" },
        },
        {
          name: "pr",
          label: "PR #",
          type: "text",
          required: true,
          when: { kind: "pr" },
        },
        { name: "prompt", label: "Extra prompt", type: "textarea" },
      ],
    },
    {
      id: "reconcile",
      label: "Check consistency",
      kind: "button",
      fields: [{ name: "task", label: "Task", type: "text", required: true }],
    },
  ];
  state.reconciliation = {
    items: [
      {
        task: "PROJ-123",
        key: reconcileKey("PROJ-123"),
        state: "decision",
        question: true,
        reason: "Review the reconciliation results.",
        chatUrl: reconcileChatUrl("PROJ-123"),
        trigger: "manual",
        startedAt: Date.now(),
      },
      {
        task: "PROJ-200",
        key: reconcileKey("PROJ-200"),
        state: "data",
        question: false,
        reason: "Waiting for tracker data.",
        chatUrl: reconcileChatUrl("PROJ-200"),
        trigger: "manual",
        startedAt: Date.now(),
      },
    ],
    recent: [
      {
        task: "PROJ-500",
        key: reconcileKey("PROJ-500"),
        state: null,
        outcome: "in-sync",
        reason: "Board matches Jira and PRs.",
        chatUrl: reconcileChatUrl("PROJ-500"),
        finishedAt: Date.now() - 60000,
      },
    ],
    tasks: ["PROJ-123", "PROJ-200", "PROJ-400", "PROJ-500"],
  };
  state.reconciliationTimers = new Map();
  for (const item of [...state.reconciliation.items, ...state.reconciliation.recent]) {
    seedReconcileSession(state, item, {
      question: item.state === "decision" && item.question === true,
    });
  }
  const api = state.cards.find((c) => c.key === "board/PROJ-123/api");
  if (api) {
    api.assigned = true;
    api.retained = false;
    api.pr = "https://example.com/repo-a/pull/17";
    api.prState = "OPEN";
    api.prGate = {
      kind: "ready",
      status: "pass",
      reasons: ["Required checks passed"],
      checkedAt: "2025-04-21T12:00:00Z",
      stale: false,
    };
    api.chatUrl = "/chat?key=board%2FPROJ-123%2Fapi";
    api.actions = [
      {
        id: "pause",
        label: "Pause",
        kind: "toggle",
        state: true,
        enabled: true,
      },
      {
        id: "hold",
        label: "Hold",
        kind: "button",
        confirm: "Hold further work on PROJ-123?",
        enabled: true,
      },
      {
        id: "ship",
        label: "Ship",
        kind: "button",
        flow: "preview",
        enabled: true,
      },
    ];
  }
  const docs = state.cards.find((c) => c.key === "board/PROJ-123/docs");
  if (docs) {
    docs.assigned = true;
    docs.retained = false;
    docs.phase = "verification";
    docs.pr = "https://example.com/repo-a/pull/18";
    docs.prState = "OPEN";
    docs.prGate = {
      kind: "merge",
      status: "fail",
      reasons: ["Review required"],
      checkedAt: "2025-04-21T11:50:00Z",
      stale: false,
    };
    docs.chatUrl = "/chat?key=board%2FPROJ-123%2Fdocs";
    docs.actions = [
      {
        id: "pause",
        label: "Pause",
        kind: "toggle",
        state: false,
        enabled: true,
      },
    ];
  }
  const merged = state.cards.find((c) => c.key === "board/PROJ-500/merged");
  if (merged) {
    merged.assigned = true;
    merged.retained = false;
    merged.phase = "merged";
    merged.prState = "MERGED";
    merged.pr = "https://example.com/repo-a/pull/42";
    merged.prGate = {
      kind: "merge",
      status: "pass",
      reasons: ["Merged"],
      checkedAt: "2025-04-21T12:00:00Z",
      stale: false,
    };
    merged.actions = [
      {
        id: "pause",
        label: "Pause",
        kind: "toggle",
        state: true,
        enabled: true,
      },
    ];
  }
  const watch = state.cards.find((c) => c.key === "board/PROJ-300/watch");
  if (watch) {
    watch.actions = [
      {
        id: "remove-watch",
        label: "Remove",
        kind: "button",
        confirm: "Remove PROJ-300 from Watch?",
        enabled: true,
      },
    ];
  }
  return state;
}

function now() {
  return new Date().toISOString();
}

function sdkEvent(id, type, data, agentId) {
  const ev = { id, type, data };
  if (agentId) ev.agentId = agentId;
  return ev;
}

function reconcileKey(task) {
  return `reconcile/${task}/task`;
}

function reconcileChatUrl(task) {
  return `/chat?key=${encodeURIComponent(reconcileKey(task))}`;
}

function findReconcileItem(state, key) {
  const recon = state.reconciliation;
  if (!recon || !key) return null;
  return (
    [...(recon.items ?? []), ...(recon.recent ?? [])].find((item) => item.key === key) ??
    null
  );
}

function seedReconcileSession(state, item, { question = false } = {}) {
  const sessionId =
    item.session || `session-${String(item.key).replace(/[^\w.-]+/g, "-")}`;
  item.session = sessionId;
  state.sessions[item.key] = {
    id: sessionId,
    state: question ? "waiting" : "idle",
    readOnly: false,
    backend: "sdk",
    chat_available: true,
    generation: 1,
    hostSessions: [{ id: sessionId }],
    older: [],
    events: [
      sdkEvent(`${sessionId}-1`, "assistant.message", {
        content: item.reason || `Reconciliation conversation for ${item.task}.`,
      }),
    ],
    snapshot: {
      busy: false,
      permissions: [],
      userInput: question
        ? [
            {
              requestId: `${sessionId}-q`,
              request: {
                question: item.reason || "Review the reconciliation results.",
                choices: ["Apply", "Leave unchanged"],
                allowFreeform: true,
              },
            },
          ]
        : [],
      elicitation: [],
      plans: [],
      plan: null,
    },
    create: false,
    resume: false,
  };
}

function startReconcileCheck(state, task) {
  const recon = state.reconciliation;
  recon.items = (recon.items ?? []).filter((item) => item.task !== task);
  recon.recent = (recon.recent ?? []).filter((item) => item.task !== task);
  const item = {
    task,
    key: reconcileKey(task),
    state: "running",
    reason: "Checking consistency",
    chatUrl: reconcileChatUrl(task),
    trigger: "manual",
    startedAt: Date.now(),
    question: false,
  };
  recon.items.push(item);
  seedReconcileSession(state, item);
  const timers = state.reconciliationTimers ?? (state.reconciliationTimers = new Map());
  const previous = timers.get(task);
  if (previous) clearTimeout(previous);
  timers.set(
    task,
    setTimeout(() => {
      timers.delete(task);
      recon.items = (recon.items ?? []).filter((entry) => entry.task !== task);
      const finished = {
        ...item,
        state: null,
        outcome: "applied",
        reason: "Applied reconciliation results.",
        finishedAt: Date.now(),
        question: false,
      };
      recon.recent = [finished, ...(recon.recent ?? [])];
      seedReconcileSession(state, finished);
    }, 750),
  );
}

function reconcileChatCard(item) {
  return {
    key: item.key,
    task: item.task,
    title: `Reconciliation ${item.task}`,
    phase: "implement",
    assigned: true,
    retained: false,
    project: "proj-a",
    repository: "repo-a",
  };
}

export function createState() {
  const older = Array.from({ length: 8 }, (_, i) =>
    sdkEvent(
      `old-${i + 1}`,
      i % 2 === 0 ? "user.message" : "assistant.message",
      {
        content:
          i % 2 === 0 ? `Older note ${i + 1}` : `Earlier agent reply ${i + 1}`,
      },
    ),
  );
  const longExportSample = [
    "date,user,repo,credits",
    "2026-01-01,proj-a,repo-a,0.12",
    "2026-01-02,proj-a,repo-a,—",
    "2026-01-03,proj-b,repo-b,0.04",
    "2026-01-04,proj-a,repo-a,0.01",
    "2026-01-05,proj-c,repo-c,0.20",
    "2026-01-06,proj-a,repo-a,0.00",
    "2026-01-07,proj-b,repo-b,—",
    "2026-01-08,proj-a,repo-a,0.07",
    "2026-01-09,proj-c,repo-c,0.11",
  ].join("\n");
  const recentA = [
    sdkEvent("a-1", "user.message", {
      content: "Please implement the export path.",
    }),
    sdkEvent("a-2", "assistant.message", {
      content:
        "Working on `repo-a` with skill **brain**.\n\n### Plan\n\n- Stream ledger pages\n- Keep partial credits marked\n\n```diff\n@@\n-export function legacy() {}\n+export function exportCsv() {}\n```",
    }),
    sdkEvent("a-tool-start", "tool.execution_start", {
      toolCallId: "a-tool",
      toolName: "session-status",
    }),
    sdkEvent("a-tool-done", "tool.execution_complete", {
      toolCallId: "a-tool",
      result: "Listed files in repo-a",
    }),
    sdkEvent("a-3", "user.message", {
      content:
        "Before you write the file, ask which columns belong in the CSV. date and user are the ones I care about.",
    }),
    sdkEvent("a-4", "assistant.message", {
      content:
        "I can keep the export on `repo-a` behind skill **brain**.\n\nThe current shape is a single function that streams rows. A longer pass would:\n\n1. Read the ledger page by page so a partial credit row stays marked partial.\n2. Write `out/export.csv` only after you confirm the columns.\n3. Leave gzip off unless the file would pass 1 MB.\n\nI still need a decision on the header row and the column set before the next edit.",
    }),
    sdkEvent("a-5", "user.message", {
      content:
        "Header row yes. Columns: date, user. If the tracker value is missing, print an em dash, do not invent zero.",
    }),
    sdkEvent("a-6", "assistant.message", {
      content:
        "Understood. Next I will ask you to pick the format, then confirm the output path.\n\nDraft header:\n\n```csv\ndate,user\n2026-01-01,proj-a\n```\n\nSample rows for a longer paste / fold check:\n\n```csv\n" +
        longExportSample +
        "\n```\n\n| Column | Rule |\n| --- | --- |\n| date | ISO-8601 |\n| user | project id |\n\nNothing is written until you answer the question below.",
    }),
  ];
  return {
    dropBoard: false,
    failDecide: false,
    rejectRerunOnce: false,
    previewTokens: new Map(),
    notices: [],
    boardActions: [],
    reconciliation: null,
    reconciliationTimers: new Map(),
    shellConfig: {
      contractVersion: 1,
      readOnly: true,
      allowSettingsWrite: true,
      writeIntent: { name: "X-Board-Intent", value: "1" },
      features: {
        board: true,
        chat: true,
        sessions: true,
        workbench: true,
        settings: true,
        orbit: true,
        // Playground: fold retained/unverified into Mine — no Preview lane.
        previewInMine: true,
      },
    },
    workbench: WORKBENCH_FIXTURE,
    settings: {
      skills: [
        {
          id: "brain",
          label: "brain",
          // Fictional absolute paths for the contract UI (demo scan uses TMP separately).
          path: "/tmp/example-skills/brain",
          color: "#59CEF8",
        },
      ],
      projects: [
        {
          id: "proj-a",
          label: "Project A",
          path: "/tmp/example-projects/proj-a",
          color: "#34d048",
        },
      ],
      projectsReadOnly: false,
    },
    // Replaced on demo boot after seeding TMP trees (see seedDemoFixtureTree).
    orbit: {
      generatedAt: now(),
      nodes: [{ id: "core", label: "Jarvis", type: "core" }],
      edges: [],
    },
    otherSessionsLedger: {
      generatedAt: now(),
      collectedAt: null,
      scope: "other",
      scopes: ["tracked", "other"],
      warnings: [],
      sessions: [
        {
          id: "session-other",
          title: "Session other",
          status: null,
          startedAt: "2026-01-03T08:00:00Z",
          lastRecordedAt: "2026-01-03T09:30:00Z",
          repository: "example-repo",
          calls: 4,
          project: null,
          associations: [],
          sources: [],
          models: [{ model: "model-a", calls: 4, credits: 0.8, creditsPartial: false }],
          credits: { value: 0.8, partial: false },
          tokens: { input: 1200, output: 300, inputPartial: false, outputPartial: false },
          cache: { read: { value: null, partial: false }, write: { value: null, partial: false } },
        },
      ],
    },
    sessionsLedger: {
      generatedAt: now(),
      collectedAt: null,
      scope: "tracked",
      scopes: ["tracked", "other"],
      warnings: ["Ledger fixture-x skipped: unreadable"],
      sessions: [
        {
          id: "session-a",
          title: "PROJ-123 implement",
          status: "idle",
          startedAt: "2026-01-01T10:00:00Z",
          lastRecordedAt: "2026-01-01T11:00:00Z",
          repository: "repo-a",
          calls: 12,
          project: { id: "proj-a", label: "Project A" },
          associations: [
            {
              card: "board/PROJ-123/api",
              task: "PROJ-123",
              phase: "implement",
              project: "Project A",
              subtask: "api",
            },
          ],
          sources: ["tracker", "code-host"],
          models: [
            { model: "model-a", calls: 12, credits: 0.84, creditsPartial: false },
          ],
          credits: { value: 0.84, partial: false },
          cache: {
            read: { value: 500, partial: true },
            write: { value: 20, partial: false },
          },
          tokens: { input: 120000, output: 9000 },
        },
        {
          id: "00000000-0000-4000-8000-000000000002",
          title: "Orphan session",
          status: "idle",
          startedAt: "2026-01-01T09:00:00Z",
          lastRecordedAt: "2026-01-01T09:30:00Z",
          repository: null,
          calls: 1,
          project: null,
          associations: [],
          sources: ["brain"],
          models: [
            { model: "model-a", calls: 1, credits: 0.0004, creditsPartial: true },
          ],
          credits: { value: 0.0004, partial: true },
          cache: {
            read: { value: null, partial: false },
            write: { value: null, partial: false },
          },
          tokens: { input: 100, output: 20 },
        },
        {
          id: "00000000-0000-4000-8000-000000000003",
          title: "Zero credits",
          status: "idle",
          startedAt: "2026-01-01T08:00:00Z",
          lastRecordedAt: "2026-01-01T08:05:00Z",
          repository: "repo-a",
          calls: 2,
          project: { id: "proj-a", label: "Project A" },
          associations: [
            {
              card: "board/PROJ-123/docs",
              task: "PROJ-123",
              phase: "verification",
              project: "Project A",
              subtask: "docs",
            },
            {
              card: "board/PROJ-200/retained",
              task: "PROJ-200",
              phase: "pr-maintain",
              project: "Project A",
              subtask: "retained",
            },
          ],
          sources: ["pr"],
          models: [{ model: "model-b", calls: 2, credits: 0, creditsPartial: false }],
          credits: { value: 0, partial: false },
          cache: null,
          tokens: null,
        },
        {
          id: "00000000-0000-4000-8000-000000000004",
          title: "Missing credits",
          status: "idle",
          startedAt: "2026-01-01T07:00:00Z",
          lastRecordedAt: "2026-01-01T07:10:00Z",
          repository: "repo-b",
          calls: null,
          project: { id: "proj-a", label: "Project A" },
          associations: [
            {
              card: "board/PROJ-123/api",
              task: "PROJ-123",
              phase: "implement",
              project: "Project A",
              subtask: "api",
            },
          ],
          sources: ["tracker"],
          models: [],
          credits: { value: null, partial: false },
          cache: {
            read: { value: 0, partial: false },
            write: { value: 12, partial: true },
          },
          tokens: { input: 10, output: 2 },
        },
        {
          id: "assoc-only-project-session",
          title: "Association project only",
          status: "complete",
          startedAt: "2026-01-01T06:00:00Z",
          lastRecordedAt: "2026-01-01T06:20:00Z",
          repository: "repo-c",
          calls: 3,
          project: null,
          associations: [
            {
              card: "board/PROJ-200/retained",
              task: "PROJ-200",
              phase: "pr-maintain",
              project: "Project A",
              subtask: "retained",
            },
          ],
          sources: ["pr"],
          models: [{ model: "model-b", calls: 3, credits: 0.15, creditsPartial: false }],
          credits: { value: 0.15, partial: false },
          cache: {
            read: { value: 40, partial: false },
            write: { value: null, partial: true },
          },
          tokens: { input: 800, output: 40 },
        },
      ],
    },
    cards: [
      {
        key: "board/PROJ-123/api",
        task: "PROJ-123",
        title: "Export history CSV",
        subtask: "api",
        phase: "implement",
        project: "proj-a",
        repository: "repo-a",
        worktree: "E:\\Work\\repo-a",
        agent: "tester",
        jira_url: "https://example.com/browse/PROJ-123",
        pr: null,
        activity: { state: "waiting", since: now(), reason: "Needs input" },
        sessions: [{ id: "session-a", provider: "sdk" }],
        kind: "other",
        assigned: null,
        retained: false,
        task_subtask_count: 2,
        actions: [],
        updatedAt: now(),
      },
      {
        key: "board/PROJ-123/docs",
        task: "PROJ-123",
        title: "Export history CSV",
        subtask: "docs",
        phase: "verification",
        project: "proj-a",
        repository: "repo-a",
        jira_url: "https://example.com/browse/PROJ-123",
        pr: "https://example.com/repo-a/pull/18",
        prState: "OPEN",
        prGate: {
          kind: "merge",
          status: "fail",
          reasons: ["Review required"],
          checkedAt: "2025-04-21T11:50:00Z",
          stale: false,
        },
        activity: { state: "idle", since: now() },
        sessions: [{ id: "session-b", provider: "sdk" }],
        kind: "other",
        assigned: true,
        retained: false,
        task_subtask_count: 2,
        actions: [],
        updatedAt: now(),
      },
      {
        key: "board/PROJ-500/merged",
        task: "PROJ-500",
        title: "Merged example for purple PR gate",
        subtask: "default",
        phase: "merged",
        project: "proj-a",
        repository: "repo-a",
        jira_url: "https://example.com/browse/PROJ-500",
        pr: "https://example.com/repo-a/pull/42",
        prState: "MERGED",
        prGate: {
          kind: "merge",
          status: "pass",
          reasons: ["Merged"],
          checkedAt: "2025-04-21T12:00:00Z",
          stale: false,
        },
        activity: { state: "idle", since: now() },
        sessions: [],
        kind: "other",
        assigned: true,
        retained: false,
        task_subtask_count: 1,
        actions: [
          {
            id: "pause",
            label: "Pause",
            kind: "toggle",
            state: true,
            enabled: true,
          },
        ],
        updatedAt: now(),
      },
      {
        key: "board/PROJ-200/retained",
        task: "PROJ-200",
        title: "Kept without current assignment",
        subtask: "default",
        phase: "pr-maintain",
        project: "proj-a",
        repository: "repo-a",
        jira_url: "https://example.com/browse/PROJ-200",
        pr: "https://example.com/repo-a/pull/3",
        prState: "OPEN",
        prGate: {
          kind: "ready",
          status: "pass",
          reasons: ["Previously green"],
          checkedAt: "2025-04-20T09:00:00Z",
          stale: true,
        },
        activity: { state: "idle", since: now() },
        sessions: [{ id: "session-retained", provider: "sdk", ended: true }],
        kind: "other",
        assigned: false,
        retained: true,
        task_subtask_count: 1,
        actions: [],
        updatedAt: now(),
      },
      {
        key: "board/PROJ-300/watch",
        task: "PROJ-300",
        title: "Watch candidate",
        subtask: "default",
        phase: "analysis",
        project: "proj-a",
        repository: "repo-a",
        jira_url: "https://example.com/browse/PROJ-300",
        pr: null,
        activity: {
          state: "waiting",
          since: now(),
          reason: "Awaiting watch prompt",
        },
        sessionHealth: "unknown",
        sessions: [],
        kind: "other",
        assigned: false,
        retained: false,
        task_subtask_count: 1,
        actions: [],
        updatedAt: now(),
      },
      {
        key: "board/PROJ-400/unverified",
        task: "PROJ-400",
        title: "Assignment not checked",
        subtask: "api",
        phase: "open",
        project: "proj-a",
        repository: "repo-a",
        jira_url: "https://example.com/browse/PROJ-400",
        pr: "https://example.com/repo-a/pull/9",
        prGate: {
          kind: "ready",
          status: "unknown",
          reasons: ["Checks not reported"],
          checkedAt: null,
          stale: false,
        },
        activity: { state: "idle", since: now() },
        sessions: [],
        kind: "other",
        assigned: null,
        retained: false,
        task_subtask_count: 1,
        actions: [],
        updatedAt: now(),
      },
      {
        key: "board/PROJ-610/checks",
        task: "PROJ-610",
        title: "PR checks passed example",
        subtask: "default",
        phase: "implement",
        project: "proj-a",
        repository: "repo-a",
        jira_url: "https://example.com/browse/PROJ-610",
        pr: "https://example.com/repo-a/pull/61",
        prState: "OPEN",
        prGate: {
          kind: "checks",
          status: "pass",
          reasons: ["Required checks passed"],
          checkedAt: "2025-04-21T12:00:00Z",
          stale: false,
        },
        activity: { state: "idle", since: now() },
        sessions: [],
        kind: "other",
        assigned: true,
        retained: false,
        task_subtask_count: 1,
        actions: [],
        updatedAt: now(),
      },
    ],
    sessions: {
      "board/PROJ-123/api": {
        id: "session-a",
        state: "waiting",
        readOnly: false,
        backend: "sdk",
        chat_available: true,
        generation: 3,
        hostSessions: [
          { id: "session-a" },
          { id: "session-a-archive" },
          { id: "session-a-prior" },
          { id: "session-a-spike" },
        ],
        older,
        events: recentA,
        snapshot: {
          busy: false,
          tier: { effective: "standard", pending: null, activating: null },
          permissions: [
            {
              requestId: "req-tool-1",
              request: {
                kind: "shell",
                intention: "Agent wants to run skill **pr** on `repo-a`.",
                fullCommandText: "skill pr --repo repo-a",
              },
            },
          ],
          userInput: [
            {
              requestId: "req-q-1",
              request: {
                question: "Pick an export format.",
                choices: ["csv", "json"],
                allowFreeform: true,
              },
            },
            {
              requestId: "req-q-2",
              request: {
                question:
                  "Which columns should the CSV keep? date and user match the note above. Add repo only if you want the path in every row.",
                choices: ["date + user", "date + user + repo", "date only"],
                allowFreeform: true,
              },
            },
          ],
          elicitation: [
            {
              requestId: "req-form-1",
              request: {
                message: "Fill the form for skill `brain`.",
                requestedSchema: {
                  required: ["path", "ready"],
                  properties: {
                    path: {
                      type: "string",
                      title: "Output path",
                      default: "out/export.csv",
                    },
                    rows: {
                      type: "number",
                      title: "Row limit",
                      default: 100,
                    },
                    ready: {
                      type: "boolean",
                      title: "Accept this exact Ready action",
                      default: true,
                    },
                    gzip: {
                      type: "boolean",
                      title: "Compress",
                      default: false,
                    },
                    format: {
                      type: "string",
                      title: "Format",
                      enum: ["csv", "json", "parquet"],
                      default: "csv",
                    },
                    cols: {
                      type: "array",
                      title: "Columns",
                      items: { enum: ["date", "user", "repo"] },
                      default: ["date"],
                    },
                  },
                },
              },
            },
          ],
          plans: [
            {
              requestId: "req-plan-1",
              request: {
                summary: "Proposed plan",
                planContent: "1. Wire export\n2. Add tests\n3. Open PR via skill `pr`",
                actions: [
                  { id: "ship", label: "Ship as proposed" },
                  { id: "revise", label: "Revise scope" },
                ],
                recommendedAction: "ship",
              },
            },
          ],
          plan: "1. Wire export\n2. Add tests\n3. Open PR via skill `pr`",
        },
        // Writable demo enables New; read-only profile keeps create off via shellConfig.
        create: true,
        resume: false,
      },
      "board/PROJ-123/docs": {
        id: "session-b",
        state: "idle",
        readOnly: false,
        backend: "sdk",
        chat_available: true,
        generation: 1,
        hostSessions: [{ id: "session-b" }],
        older: [],
        events: [
          sdkEvent("b-1", "assistant.message", {
            content: "Second subtask session for the same ticket.",
          }),
        ],
        snapshot: {
          busy: false,
          permissions: [],
          userInput: [],
          elicitation: [],
          plans: [],
          plan: null,
        },
        create: false,
        resume: false,
      },
      "board/PROJ-200/retained": {
        id: "session-retained",
        state: "idle",
        readOnly: true,
        backend: "sdk",
        chat_available: false,
        generation: 1,
        hostSessions: [{ id: "session-retained" }],
        older: [],
        events: [
          sdkEvent("ro-1", "session.error", {
            message: "Session closed. Read only.",
          }),
        ],
        snapshot: { busy: false, permissions: [], userInput: [], elicitation: [], plans: [], plan: null },
        create: false,
        resume: false,
      },
    },
    archives: {
      "session-a-archive": {
        id: "session-a-archive",
        older: Array.from({ length: 4 }, (_, i) =>
          sdkEvent(`arch-old-${i + 1}`, "assistant.message", {
            content: `Older archived note ${i + 1}.`,
          }),
        ),
        events: [
          sdkEvent("arch-1", "assistant.message", {
            content: "Archived turn from a prior generation.",
          }),
          sdkEvent("arch-2", "user.message", {
            content: "Continue from the archive page.",
          }),
        ],
      },
      "session-a-prior": {
        id: "session-a-prior",
        older: [],
        events: [
          sdkEvent("prior-1", "user.message", {
            content: "Earlier spike: should the export stream or buffer?",
          }),
          sdkEvent("prior-2", "assistant.message", {
            content: "We streamed page by page. Open the history icon to return here.",
          }),
        ],
      },
      "session-a-spike": {
        id: "session-a-spike",
        older: [],
        events: [
          sdkEvent("spike-1", "assistant.message", {
            content:
              "Throwaway spike session.\n\n```js\nfunction probe() {\n  return true;\n}\n```",
          }),
        ],
      },
    },
    sockets: new Map(),
  };
}

function send(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body, null, 2));
}

function serveFile(res, root, rel) {
  const cleaned = String(rel || "index.html").replace(/^[/\\]+/, "");
  if (!cleaned || cleaned.split(/[/\\]/).includes("..")) {
    send(res, 404, { error: { code: "not_found", message: "not_found" } });
    return;
  }
  const rootResolved = path.resolve(root);
  const file = path.resolve(rootResolved, cleaned);
  if (file !== rootResolved && !file.startsWith(rootResolved + path.sep)) {
    send(res, 404, { error: { code: "not_found", message: "not_found" } });
    return;
  }
  let target = file;
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, "index.html");
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    send(res, 404, { error: { code: "not_found", message: "not_found" } });
    return;
  }
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    "content-type": MIME[ext] ?? "application/octet-stream",
    "cache-control": "no-store",
  });
  fs.createReadStream(target).pipe(res);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return {};
  }
}

function requireIntent(req, res) {
  const got = req.headers[INTENT_HEADER];
  if (got !== INTENT_VALUE) {
    send(res, 403, {
      error: { code: "intent_required", message: `Missing ${INTENT_HEADER}` },
    });
    return false;
  }
  return true;
}

function boardPayload(state) {
  return {
    columns: [
      { id: "open", label: "OPEN" },
      { id: "implement", label: "IMPLEMENT" },
      { id: "verification", label: "VERIFY" },
      { id: "pr-maintain", label: "MAINTAIN" },
      { id: "merged", label: "MERGED" },
    ],
    cards: state.cards,
    generatedAt: now(),
    notices: state.notices ?? [],
    boardActions: state.boardActions ?? [],
    ...(state.reconciliation ? { reconciliation: state.reconciliation } : {}),
  };
}

function broadcast(state, cardKey, event) {
  for (const [key, sock] of state.sockets) {
    if (key.startsWith(`${cardKey}:`)) sock.send(event);
  }
}

function resolveSession(state, cardKey, sessionId) {
  const active = state.sessions[cardKey];
  if (active && (!sessionId || sessionId === active.id)) {
    return { kind: "active", session: active, cardKey };
  }
  if (sessionId && state.archives[sessionId]) {
    return { kind: "archive", session: state.archives[sessionId], cardKey };
  }
  return null;
}

function requestExists(session, requestId) {
  const snap = session.snapshot ?? {};
  for (const p of snap.permissions ?? []) {
    if (p.requestId === requestId) return true;
  }
  for (const q of snap.userInput ?? []) {
    if (q.requestId === requestId) return true;
  }
  for (const e of snap.elicitation ?? []) {
    if (e.requestId === requestId) return true;
  }
  for (const p of snap.plans ?? []) {
    if (p.requestId === requestId) return true;
  }
  return false;
}

function streamReply(state, cardKey, text) {
  const session = state.sessions[cardKey];
  if (!session || session.readOnly) return;
  const stamp = Date.now();
  const parts = text.match(/.{1,18}/gs) || [text];
  session.snapshot.busy = true;
  broadcast(state, cardKey, { type: "snapshot", ...session.snapshot });
  let i = 0;
  const tick = () => {
    if (i >= parts.length) {
      const full = parts.join("");
      // Final message gets its own event.id — distinct from every delta.
      const event = sdkEvent(`evt-${stamp}-final`, "assistant.message", {
        content: full,
      });
      session.events.push(event);
      session.snapshot.busy = false;
      broadcast(state, cardKey, { type: "event", event });
      broadcast(state, cardKey, { type: "snapshot", ...session.snapshot });
      return;
    }
    broadcast(state, cardKey, {
      type: "event",
      event: sdkEvent(`evt-${stamp}-d${i}`, "assistant.message_delta", {
        deltaContent: parts[i],
      }),
    });
    i += 1;
    setTimeout(tick, 35);
  };
  setTimeout(tick, 60);
}

function clearRequest(session, requestId) {
  const snap = session.snapshot;
  if (!snap) return;
  if (Array.isArray(snap.permissions)) {
    snap.permissions = snap.permissions.filter((p) => p.requestId !== requestId);
  }
  if (Array.isArray(snap.userInput)) {
    snap.userInput = snap.userInput.filter((q) => q.requestId !== requestId);
  }
  if (Array.isArray(snap.elicitation)) {
    snap.elicitation = snap.elicitation.filter((e) => e.requestId !== requestId);
  }
  if (Array.isArray(snap.plans)) {
    snap.plans = snap.plans.filter((p) => p.requestId !== requestId);
  }
}

function targetPayload(card, session) {
  return {
    card: {
      key: card.key,
      task: card.task,
      title: card.title ?? null,
      phase: card.phase,
      assigned: card.assigned ?? null,
      retained: Boolean(card.retained),
      project: card.project ?? null,
      repository: card.repository ?? null,
      worktree: card.worktree ?? card.repository ?? null,
      agent: card.agent ?? null,
    },
    session: session
      ? {
          id: session.id,
          state: session.state,
          readOnly: session.readOnly,
          chat_available: session.chat_available,
          generation: session.generation,
          backend: session.backend,
        }
      : null,
    // session_host has no backend — transport comes from session.backend.
    session_host: {
      sessions: session?.hostSessions ?? [],
    },
    workflow: {
      create: Boolean(session?.create),
      resume: Boolean(session?.resume),
    },
  };
}

function demoScanRoots(settings) {
  const fallbackSkills = [
    {
      id: "home",
      label: "Home",
      path: path.join(TMP, "skills-home"),
    },
  ];
  const fallbackProjects = [
    {
      id: "proj-a",
      label: "Project A",
      path: path.join(TMP, "projects", "proj-a"),
      color: "#34d048",
    },
  ];
  // Prefer concrete existing paths from saved settings; otherwise seed TMP trees.
  // Missing paths are not treated as a successful scan of fixtures after an I/O error.
  const skills = [];
  for (const entry of settings?.skills ?? []) {
    const p = String(entry?.path || "");
    if (p && fs.existsSync(p)) skills.push(entry);
  }
  const projects = [];
  for (const entry of settings?.projects ?? []) {
    const p = String(entry?.path || "");
    if (p && fs.existsSync(p)) projects.push(entry);
  }
  return {
    skills: skills.length ? skills : fallbackSkills,
    projects: projects.length ? projects : fallbackProjects,
  };
}

function defaultOrbitScan(settings) {
  return buildOrbitPayload(demoScanRoots(settings));
}

export function createDemoServer(
  state = createState(),
  { port = DEFAULT_PORT, orbitScan = defaultOrbitScan } = {},
) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);

      if (req.method === "GET" && url.pathname === "/shell-config.json") {
        send(res, 200, state.shellConfig);
        return;
      }

      if (req.method === "GET" && (url.pathname === "/api/pipeline" || url.pathname === "/api/subtasks")) {
        send(res, 404, {
          error: { code: "not_found", message: "legacy route removed; use /api/board" },
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/board") {
        if (state.dropBoard || url.searchParams.get("fail") === "1") {
          send(res, 503, {
            error: { code: "board_unavailable", message: "Board source failed." },
          });
          return;
        }
        send(res, 200, boardPayload(state));
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/sessions") {
        const scope = url.searchParams.get("scope") ?? "tracked";
        if (scope === "other") send(res, 200, state.otherSessionsLedger);
        else if (scope === "tracked") send(res, 200, state.sessionsLedger);
        else send(res, 400, { error: { code: "invalid_scope", message: `Unsupported session scope: ${scope}` } });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/analytics/collect") {
        if (state.shellConfig.readOnly) {
          send(res, 403, { error: { code: "read_only", message: "Analytics collection disabled" } });
          return;
        }
        if (!requireIntent(req, res)) return;
        const collectedAt = now();
        state.sessionsLedger.collectedAt = collectedAt;
        state.otherSessionsLedger.collectedAt = collectedAt;
        send(res, 200, { ok: true, collectedAt });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/workbench") {
        send(res, 200, state.workbench);
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/settings") {
        send(res, 200, state.settings);
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/automation" && state.automation) {
        if (url.searchParams.has("scan")) {
          const requested = state.automationScans?.get(url.searchParams.get("scan"));
          if (requested == null || Date.now() - requested >= 300000) {
            send(res, 404, { error: { code: "not_found", message: "Manual scan start is no longer available." } });
          } else {
            send(res, 200, { state: Date.now() - requested >= 750 ? "started" : "queued" });
          }
          return;
        }
        send(res, 200, state.automation);
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/automation" && state.automation) {
        if (state.shellConfig.readOnly) {
          send(res, 403, { error: { code: "read_only", message: "Automation write disabled" } });
          return;
        }
        if (!requireIntent(req, res)) return;
        const body = await readBody(req);
        if (body.operation === "dailyCap" && Number.isSafeInteger(body.value) && body.value > 0) {
          state.automation.dispatch.dailyCap = body.value;
        } else if (
          (body.operation === "intake" || body.operation === "pr") &&
          body.run === true
        ) {
          const service = state.automation[body.operation];
          if (!service?.available) {
            send(res, 400, {
              error: { code: "unavailable", message: `${body.operation} unavailable` },
            });
            return;
          }
          service.lastManualRunAt = now();
          if (body.trackStart === true) {
            const scanId = randomUUID();
            if (!state.automationScans) state.automationScans = new Map();
            if (state.automationScans.size >= 256) {
              state.automationScans.delete(state.automationScans.keys().next().value);
            }
            state.automationScans.set(scanId, Date.now());
            send(res, 202, { ok: true, scanId });
            return;
          }
          send(res, 200, { ok: true, queued: true });
          return;
        } else if (["dispatch", "intake", "pr"].includes(body.operation) && typeof body.enabled === "boolean") {
          state.automation[body.operation].paused = !body.enabled;
        } else {
          send(res, 400, { error: { code: "bad_request", message: "Invalid automation setting" } });
          return;
        }
        send(res, 200, { ok: true });
        return;
      }

      if (req.method === "PUT" && url.pathname === "/api/settings") {
        if (state.shellConfig.readOnly && !state.shellConfig.allowSettingsWrite) {
          send(res, 403, {
            error: { code: "read_only", message: "Settings write disabled" },
          });
          return;
        }
        if (!requireIntent(req, res)) return;
        const body = await readBody(req);
        const fields = {};
        for (const [i, p] of (body.projects ?? []).entries()) {
          if (p?.path && !path.isAbsolute(String(p.path))) {
            fields[`projects[${i}].path`] = "Path must be absolute";
          }
        }
        if (Object.keys(fields).length) {
          send(res, 422, {
            error: { code: "validation_failed", message: "Invalid settings", fields },
          });
          return;
        }
        const nextSettings = {
          skills: body.skills ?? state.settings.skills,
          projects: state.settings.projectsReadOnly
            ? state.settings.projects
            : body.projects ?? state.settings.projects,
          projectsReadOnly: state.settings.projectsReadOnly,
        };
        // Rescan before committing settings — never at demo boot.
        // Scan the demo TMP tree only; UI paths stay fictional (/tmp/example-*).
        let scanned;
        try {
          scanned = orbitScan(nextSettings);
        } catch (err) {
          send(res, 500, {
            error: {
              code: "orbit_scan_failed",
              message: err?.message || "Orbit rescan failed",
            },
          });
          return;
        }
        state.settings = nextSettings;
        state.orbit = scanned;
        fs.mkdirSync(path.join(TMP, "orbit"), { recursive: true });
        fs.writeFileSync(
          path.join(TMP, "orbit", "orbit.json"),
          JSON.stringify(scanned, null, 2) + "\n",
        );
        send(res, 200, state.settings);
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/orbit") {
        send(res, 200, state.orbit);
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/orbit/usage") {
        if (state.shellConfig.readOnly) {
          send(res, 403, {
            error: { code: "read_only", message: "Writes disabled" },
          });
          return;
        }
        if (!requireIntent(req, res)) return;
        const roots = demoScanRoots(state.settings);
        let usage;
        try {
          usage = scanSkillUsage({
            skills: roots.skills,
            projects: roots.projects,
          });
        } catch (err) {
          send(res, 500, {
            error: {
              code: err.code || "usage_scan_failed",
              message: err.message || "Usage scan failed",
            },
          });
          return;
        }
        state.orbit = applySkillUsage(
          {
            ...state.orbit,
            nodes: (state.orbit.nodes || []).map((n) => ({ ...n })),
          },
          usage,
        );
        const outDir = path.join(TMP, "orbit");
        fs.mkdirSync(outDir, { recursive: true });
        fs.writeFileSync(
          path.join(outDir, "usage.json"),
          `${JSON.stringify(usage, null, 2)}\n`,
        );
        fs.writeFileSync(
          path.join(outDir, "orbit.json"),
          `${JSON.stringify(state.orbit, null, 2)}\n`,
        );
        send(res, 200, {
          ok: true,
          usage: state.orbit.stats?.usage || null,
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/fixture/board-fail") {
        state.dropBoard = true;
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/fixture/board-ok") {
        state.dropBoard = false;
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/fixture/reject-rerun-once") {
        state.rejectRerunOnce = true;
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/fixture/chat-off") {
        state.shellConfig.features = {
          ...state.shellConfig.features,
          chat: false,
        };
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/fixture/ws-drop") {
        const cardKey = String((await readBody(req)).cardKey || "");
        for (const [key, sock] of [...state.sockets]) {
          if (!cardKey || key.startsWith(`${cardKey}:`)) {
            sock.close();
            state.sockets.delete(key);
          }
        }
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/fixture/decide-fail") {
        state.failDecide = Boolean((await readBody(req)).fail !== false);
        send(res, 200, { ok: true, failDecide: state.failDecide });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/fixture/rotate-session") {
        const body = await readBody(req);
        const key = String(body.key || "board/PROJ-123/api");
        const session = state.sessions[key];
        if (!session) {
          send(res, 404, { error: { code: "no_session", message: "No session" } });
          return;
        }
        const previousId = session.id;
        state.archives[previousId] = {
          id: previousId,
          events: [...session.events],
        };
        session.id = `session-a-rot-${Date.now()}`;
        session.generation = Number(session.generation || 1) + 1;
        session.hostSessions = [
          { id: session.id },
          { id: previousId },
          ...(session.hostSessions ?? []).filter(
            (s) => s.id !== previousId && s.id !== session.id,
          ),
        ];
        session.events = [
          sdkEvent(`rot-${Date.now()}`, "assistant.message", {
            content: `Rotated session from ${previousId}.`,
          }),
        ];
        const card = state.cards.find((c) => c.key === key);
        if (card) {
          card.sessions = [{ id: session.id, provider: "sdk" }];
          card.updatedAt = now();
        }
        send(res, 200, {
          ok: true,
          session: {
            id: session.id,
            generation: session.generation,
            previousId,
          },
        });
        return;
      }

      const actionMatch = url.pathname.match(
        /^\/api\/board\/cards\/(.+)\/actions\/([^/]+)$/,
      );
      if (req.method === "POST" && actionMatch) {
        if (state.shellConfig.readOnly) {
          send(res, 403, { error: { code: "read_only", message: "Writes disabled" } });
          return;
        }
        if (!requireIntent(req, res)) return;
        const cardKey = decodeURIComponent(actionMatch[1]);
        const actionId = decodeURIComponent(actionMatch[2]);
        const card = state.cards.find((c) => c.key === cardKey);
        if (!card) {
          send(res, 404, { error: { code: "unknown_card", message: "Unknown card" } });
          return;
        }
        const action = (card.actions ?? []).find((a) => a.id === actionId);
        if (!action) {
          send(res, 400, {
            error: {
              code: "unsupported_action",
              message: `Action ${actionId} is not supported`,
            },
          });
          return;
        }
        if (action.enabled === false) {
          send(res, 400, {
            error: {
              code: "action_disabled",
              message: action.reason || "Action disabled",
            },
          });
          return;
        }
        const body = await readBody(req);
        if (action.flow === "preview") {
          if (body.stage === "preview") {
            const token = `preview-${Date.now()}`;
            state.previewTokens.set(token, { cardKey, actionId });
            send(res, 200, {
              summary: `Will ${action.label || actionId} on ${card.task}`,
              details: `Card ${card.key} · repo ${card.repository}`,
              token,
            });
            return;
          }
          if (body.stage === "execute") {
            const token = String(body.token || "");
            const pending = state.previewTokens.get(token);
            if (!pending || pending.cardKey !== cardKey || pending.actionId !== actionId) {
              send(res, 400, {
                error: { code: "invalid_token", message: "Unknown or expired preview token" },
              });
              return;
            }
            state.previewTokens.delete(token);
            card.activity = {
              state: "working",
              since: now(),
              reason: `${actionId} executed`,
            };
            card.updatedAt = now();
            send(res, 200, { ok: true });
            return;
          }
          send(res, 400, {
            error: { code: "invalid_stage", message: "stage must be preview or execute" },
          });
          return;
        }
        if (action.requiresRequestId) {
          const rid = String(body.requestId || "");
          if (!/^[A-Za-z0-9_-]{1,128}$/.test(rid)) {
            send(res, 422, {
              error: {
                code: "validation_failed",
                message: "requestId required",
                fields: { requestId: "Invalid requestId" },
              },
            });
            return;
          }
        }
        if (action.kind === "toggle" || actionId === "pause") {
          const next =
            typeof body.state === "boolean" ? body.state : !(action.state !== false);
          action.state = next;
          action.holdNext = next === false;
          action.label = next ? "Pause" : "Resume";
          card.activity = {
            ...(card.activity || {}),
            state: next ? card.activity?.state || "idle" : "hold",
            since: now(),
          };
          card.updatedAt = now();
          send(res, 200, { ok: true, state: next });
          return;
        }
        if (actionId === "remove-watch") {
          state.cards = state.cards.filter((c) => c.key !== cardKey);
          send(res, 200, { ok: true });
          return;
        }
        if (actionId === "rerun") {
          const prompt = String(body.prompt || "").trim();
          if (!prompt) {
            send(res, 422, {
              error: {
                code: "validation_failed",
                message: "Invalid fields",
                fields: { prompt: "Custom prompt is required" },
              },
            });
            return;
          }
          if (state.rejectRerunOnce) {
            state.rejectRerunOnce = false;
            send(res, 422, {
              error: {
                code: "validation_failed",
                message: "Host rejected rerun",
                fields: { prompt: "Prompt too vague — add repo-a context" },
              },
            });
            return;
          }
          card.activity = {
            state: "working",
            since: now(),
            reason: "Watch rerun queued",
          };
          card.updatedAt = now();
          send(res, 200, {
            ok: true,
            chatUrl: "/chat?key=board%2FPROJ-123%2Fapi",
          });
          return;
        }
        card.activity = {
          state: "waiting",
          since: now(),
          reason: `${actionId} requested`,
        };
        card.updatedAt = now();
        send(res, 200, { ok: true });
        return;
      }

      const noticeMatch = url.pathname.match(
        /^\/api\/board\/notices\/([^/]+)\/actions\/([^/]+)$/,
      );
      if (req.method === "POST" && noticeMatch) {
        if (state.shellConfig.readOnly) {
          send(res, 403, { error: { code: "read_only", message: "Writes disabled" } });
          return;
        }
        if (!requireIntent(req, res)) return;
        const noticeId = decodeURIComponent(noticeMatch[1]);
        const actionId = decodeURIComponent(noticeMatch[2]);
        const notice = (state.notices ?? []).find((n) => n.id === noticeId);
        if (!notice) {
          send(res, 404, {
            error: { code: "unknown_notice", message: "Unknown notice" },
          });
          return;
        }
        const action = (notice.actions ?? []).find((a) => a.id === actionId);
        if (!action) {
          send(res, 400, {
            error: {
              code: "unsupported_action",
              message: `Notice action ${actionId} is not supported`,
            },
          });
          return;
        }
        if (actionId === "resume-scan") {
          const notice = (state.notices ?? []).find((n) => n.id === noticeId);
          if (notice) {
            notice.level = "info";
            notice.message =
              "Intake scan queued · running when worker picks up · not complete yet.";
            notice.actions = [];
          }
          send(res, 200, { ok: true, queued: true });
          return;
        }
        state.notices = (state.notices ?? []).filter((n) => n.id !== noticeId);
        send(res, 200, { ok: true });
        return;
      }

      const boardFormMatch = url.pathname.match(/^\/api\/board\/actions\/([^/]+)$/);
      if (req.method === "POST" && boardFormMatch) {
        if (state.shellConfig.readOnly) {
          send(res, 403, { error: { code: "read_only", message: "Writes disabled" } });
          return;
        }
        if (!requireIntent(req, res)) return;
        const actionId = decodeURIComponent(boardFormMatch[1]);
        const action = (state.boardActions ?? []).find((a) => a.id === actionId);
        if (!action) {
          send(res, 400, {
            error: {
              code: "unsupported_action",
              message: `Board action ${actionId} is not supported`,
            },
          });
          return;
        }
        const body = await readBody(req);
        if (action.requiresRequestId) {
          const rid = String(body.requestId || "");
          if (!/^[A-Za-z0-9_-]{1,128}$/.test(rid)) {
            send(res, 422, {
              error: {
                code: "validation_failed",
                message: "requestId required",
                fields: { requestId: "Invalid requestId" },
              },
            });
            return;
          }
        }
        const fields = {};
        for (const field of action.fields ?? []) {
          if (field.when && typeof field.when === "object") {
            let active = true;
            for (const [key, expected] of Object.entries(field.when)) {
              if (String(body[key] ?? "") !== String(expected)) {
                active = false;
                break;
              }
            }
            if (!active) continue;
          }
          const value = body[field.name];
          if (field.required && (value == null || String(value).trim() === "")) {
            fields[field.name] = `${field.label || field.name} is required`;
          }
        }
        if (Object.keys(fields).length) {
          send(res, 422, {
            error: {
              code: "validation_failed",
              message: "Invalid board action fields",
              fields,
            },
          });
          return;
        }
        if (actionId === "reconcile") {
          const task = String(body.task || "").trim().toUpperCase();
          const allowed = state.reconciliation?.tasks ?? [];
          if (!task) {
            send(res, 422, {
              error: {
                code: "validation_failed",
                message: "Invalid board action fields",
                fields: { task: "Task is required" },
              },
            });
            return;
          }
          if (allowed.length && !allowed.includes(task)) {
            send(res, 422, {
              error: {
                code: "validation_failed",
                message: "Invalid board action fields",
                fields: { task: `Unknown task ${task}` },
              },
            });
            return;
          }
          startReconcileCheck(state, task);
          send(res, 200, { ok: true, queued: true });
          return;
        }
        if (actionId === "add-analysis" || actionId === "add-review") {
          const phase = actionId === "add-review" ? "review" : "analysis";
          const kind = String(body.kind || "").trim();
          const prompt = String(body.prompt || "").trim();
          let task = "";
          let repository = "repo-a";
          let jiraUrl = null;
          let pr = null;
          let title = "";
          if (kind === "jira") {
            task = String(body.jira || "").trim().toUpperCase();
            jiraUrl = `https://example.com/browse/${task}`;
            title = `Watch ${task}`;
          } else if (kind === "pr") {
            repository = String(body.repo || "").trim();
            const prNo = String(body.pr || "").trim().replace(/^#/, "");
            task = `${repository}#${prNo}`;
            pr = `https://example.com/${repository}/pull/${prNo}`;
            title = `Review ${repository} #${prNo}`;
          } else if (kind === "url") {
            const url = String(body.url || "").trim();
            task = url;
            try {
              const u = new URL(url);
              const bits = u.pathname.split("/").filter(Boolean);
              if (bits.length >= 2) {
                repository = `${bits[0]}/${bits[1]}`;
                task = repository;
                const pullIdx = bits.findIndex((b) => b === "pull" || b === "pulls");
                if (pullIdx >= 0 && bits[pullIdx + 1]) {
                  task = `${repository}#${bits[pullIdx + 1]}`;
                  pr = url;
                }
                if (u.hostname.includes("atlassian") || bits.includes("browse")) {
                  task = bits.at(-1) || task;
                  jiraUrl = url;
                }
              }
            } catch {
              /* keep raw url as task */
            }
            title = phase === "review" ? `Review ${task}` : `Watch ${task}`;
            if (!jiraUrl && phase === "analysis") jiraUrl = url;
            if (!pr && phase === "review") pr = url;
          }
          const keyTask = task.replace(/[^\w.#/-]+/g, "-").slice(0, 64) || "watch";
          const card = {
            key: `board/${keyTask}/${phase}`,
            task: keyTask,
            title,
            subtask: "default",
            phase,
            project: "proj-a",
            repository,
            jira_url: jiraUrl,
            pr,
            activity: {
              state: "waiting",
              since: now(),
              reason: prompt ? "Custom watch prompt" : "Awaiting watch prompt",
            },
            sessions: [],
            kind: "other",
            assigned: false,
            retained: false,
            task_subtask_count: 1,
            actions: [
              {
                id: "remove-watch",
                label: "Remove",
                kind: "button",
                confirm: `Remove ${keyTask} from Watch?`,
                enabled: true,
              },
            ],
            updatedAt: now(),
          };
          state.cards.push(card);
        }
        send(res, 200, { ok: true, accepted: body });
        return;
      }

      // Card keys may contain slashes (board/PROJ-123/api) — match via query only.
      if (req.method === "GET" && url.pathname === "/api/chat/target") {
        const key = url.searchParams.get("key");
        const card = state.cards.find((c) => c.key === key);
        const reconItem = findReconcileItem(state, key);
        const session = state.sessions[key];
        if (!card && !reconItem) {
          send(res, 404, { error: { code: "unknown_card", message: "Unknown card" } });
          return;
        }
        send(res, 200, targetPayload(card || reconcileChatCard(reconItem), session));
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/chat/history") {
        const key = url.searchParams.get("key");
        const sessionId = url.searchParams.get("session");
        const cursor = url.searchParams.get("cursor");
        const resolved = resolveSession(state, key, sessionId);
        if (!resolved) {
          send(res, 404, { error: { code: "no_session", message: "No session" } });
          return;
        }
        const session = resolved.session;
        if (!cursor) {
          send(res, 200, {
            events: session.events,
            cursor: session.older?.length ? "older" : null,
            hasMore: Boolean(session.older?.length),
          });
          return;
        }
        send(res, 200, {
          events: session.older ?? [],
          cursor: null,
          hasMore: false,
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/agent/resume") {
        send(res, 404, {
          error: { code: "not_found", message: "Use /api/chat/session/resume" },
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/chat/session/create") {
        if (state.shellConfig.readOnly) {
          send(res, 403, { error: { code: "read_only", message: "Writes disabled" } });
          return;
        }
        if (!requireIntent(req, res)) return;
        const body = await readBody(req);
        const key = body.key;
        const tier = body.tier;
        if (tier !== "standard" && tier !== "high") {
          send(res, 400, {
            error: { code: "invalid_tier", message: "tier must be standard or high" },
          });
          return;
        }
        const existing = state.sessions[key];
        if (existing && existing.create !== true) {
          send(res, 403, {
            error: { code: "create_disabled", message: "Create is not enabled" },
          });
          return;
        }
        state.sessions[key] = {
          id: `session-new-${Date.now()}`,
          state: "idle",
          readOnly: false,
          backend: "sdk",
          chat_available: true,
          generation: 1,
          hostSessions: [],
          older: [],
          events: [],
          snapshot: {
            busy: false,
            permissions: [],
            userInput: [],
            elicitation: [],
            plans: [],
            plan: null,
          },
          create: false,
          resume: true,
        };
        state.sessions[key].hostSessions = [{ id: state.sessions[key].id }];
        const card = state.cards.find((c) => c.key === key);
        if (card) {
          card.sessions = [{ id: state.sessions[key].id, provider: "sdk" }];
        }
        send(res, 200, {
          ok: true,
          session: {
            id: state.sessions[key].id,
            state: "idle",
            generation: 1,
            chat_available: true,
            backend: "sdk",
          },
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/chat/session/resume") {
        if (state.shellConfig.readOnly) {
          send(res, 403, { error: { code: "read_only", message: "Writes disabled" } });
          return;
        }
        if (!requireIntent(req, res)) return;
        const body = await readBody(req);
        const session = state.sessions[body.key];
        if (!session) {
          send(res, 404, { error: { code: "no_session", message: "No session" } });
          return;
        }
        if (session.resume !== true) {
          send(res, 403, {
            error: { code: "resume_disabled", message: "Resume is not enabled" },
          });
          return;
        }
        session.state = "working";
        session.generation = Number(session.generation || 1) + 1;
        send(res, 200, {
          ok: true,
          session: {
            id: session.id,
            state: session.state,
            generation: session.generation,
            chat_available: true,
            backend: "sdk",
          },
        });
        return;
      }

      if (
        req.method === "GET" &&
        (url.pathname === "/" ||
          url.pathname === "/board" ||
          url.pathname === "/chat" ||
          url.pathname === "/sessions" ||
          url.pathname === "/workbench" ||
          url.pathname === "/board.html" ||
          url.pathname === "/sessions.html")
      ) {
        serveFile(res, DIST, "index.html");
        return;
      }

      if (
        req.method === "GET" &&
        url.pathname.startsWith("/prototype/")
      ) {
        const rel = decodeURIComponent(url.pathname.slice("/prototype/".length));
        if (rel && !rel.includes("..") && !path.isAbsolute(rel)) {
          serveFile(res, PROTOTYPES, rel);
          return;
        }
      }

      if (req.method === "GET" && (url.pathname === "/orbit" || url.pathname.startsWith("/orbit/"))) {
        if (url.pathname === "/orbit") {
          res.writeHead(302, { location: "/orbit/" });
          res.end();
          return;
        }
        const rel = decodeURIComponent(url.pathname.slice("/orbit/".length)) || "index.html";
        serveFile(res, ORBIT_DIST, rel);
        return;
      }

      if (req.method === "GET") {
        const rel = url.pathname.slice(1);
        if (rel) {
          serveFile(res, DIST, rel);
          return;
        }
      }

      send(res, 404, { error: { code: "not_found", message: "not_found" } });
    } catch (err) {
      send(res, 500, {
        error: { code: "server_error", message: String(err?.message ?? err) },
      });
    }
  });

  server.on("upgrade", (req, socket, head) => {
    if (state.shellConfig.readOnly) {
      socket.destroy();
      return;
    }
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    if (url.pathname !== "/api/chat/session-ws") {
      socket.destroy();
      return;
    }
    const cardKey = url.searchParams.get("key");
    const sessionId = url.searchParams.get("session");
    const generation = url.searchParams.get("generation");
    const client = acceptWebSocket(req, socket, head);
    if (!client) return;
    const sockKey = `${cardKey}:${sessionId}:${generation ?? ""}`;
    state.sockets.set(sockKey, client);
    const session = state.sessions[cardKey];

    if (!session || session.id !== sessionId) {
      client.send({
        type: "error",
        code: "session_mismatch",
        message: "Session not active on this card",
      });
      return;
    }
    if (session.chat_available === false) {
      client.send({
        type: "error",
        code: "chat_unavailable",
        message: "Chat is not available",
      });
      return;
    }
    // Archive ids never open a socket — history-only path.
    if (state.archives[sessionId] && session.id !== sessionId) {
      client.send({
        type: "error",
        code: "archive_readonly",
        message: "Archive sessions have no live socket",
      });
      return;
    }

    client.send({
      type: "ready",
      sessionId: session.id,
      historyTruncated: Boolean(session.older?.length),
      historyCursor: session.older?.length ? "older" : null,
    });
    // Replay events already served over HTTP so the client can dedupe by event.id.
    for (const event of session.events ?? []) {
      client.send({ type: "event", event });
    }
    client.send({ type: "snapshot", ...session.snapshot });

    client.onMessage((raw) => {
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        return;
      }
      const sess = state.sessions[cardKey];
      if (!sess || sess.readOnly || sess.id !== sessionId) {
        client.send({ type: "error", code: "readonly", message: "Session not writable" });
        return;
      }
      if (
        generation != null &&
        String(sess.generation) !== String(generation)
      ) {
        client.send({
          type: "error",
          code: "stale_generation",
          message: "Generation changed",
        });
        return;
      }
      if (state.failDecide && data.type !== "message") {
        client.send({
          type: "error",
          code: "decide_failed",
          message: "Decision rejected by fixture",
        });
        return;
      }
      if (data.type === "tier") {
        const tier = data.tier === "high" ? "high" : data.tier === "standard" ? "standard" : null;
        if (!tier) {
          client.send({
            type: "error",
            code: "invalid_tier",
            message: "tier must be standard or high",
          });
          return;
        }
        sess.snapshot = {
          ...sess.snapshot,
          tier: { effective: tier, pending: null, activating: null },
        };
        broadcast(state, cardKey, { type: "snapshot", ...sess.snapshot });
        return;
      }
      if (data.type === "message") {
        const event = sdkEvent(`u-${Date.now()}`, "user.message", {
          content: String(data.text || ""),
        });
        sess.events.push(event);
        broadcast(state, cardKey, { type: "event", event });
        streamReply(
          state,
          cardKey,
          "Ack. Continuing with skill `brain` on the open change.",
        );
        return;
      }
      if (data.type === "permission") {
        const requestId = String(data.requestId || "");
        if (!requestExists(sess, requestId)) {
          client.send({
            type: "error",
            code: "unknown_request",
            message: "Unknown requestId",
          });
          return;
        }
        if (data.decision !== "allow" && data.decision !== "deny") {
          client.send({
            type: "error",
            code: "invalid_decision",
            message: "decision must be allow or deny",
          });
          return;
        }
        clearRequest(sess, requestId);
        // Card stays until next snapshot omits it — do not fake a resolve event.
        broadcast(state, cardKey, { type: "snapshot", ...sess.snapshot });
        return;
      }
      if (data.type === "userInput") {
        const requestId = String(data.requestId || "");
        if (!requestExists(sess, requestId)) {
          client.send({
            type: "error",
            code: "unknown_request",
            message: "Unknown requestId",
          });
          return;
        }
        clearRequest(sess, requestId);
        broadcast(state, cardKey, { type: "snapshot", ...sess.snapshot });
        return;
      }
      if (data.type === "elicitation") {
        const requestId = String(data.requestId || "");
        if (!requestExists(sess, requestId)) {
          client.send({
            type: "error",
            code: "unknown_request",
            message: "Unknown requestId",
          });
          return;
        }
        if (
          data.action !== "accept" &&
          data.action !== "decline" &&
          data.action !== "cancel"
        ) {
          client.send({
            type: "error",
            code: "invalid_action",
            message: "elicitation.action must be accept, decline, or cancel",
          });
          return;
        }
        clearRequest(sess, requestId);
        broadcast(state, cardKey, { type: "snapshot", ...sess.snapshot });
        return;
      }
      if (data.type === "plan") {
        const requestId = String(data.requestId || "");
        if (!requestExists(sess, requestId)) {
          client.send({
            type: "error",
            code: "unknown_request",
            message: "Unknown requestId",
          });
          return;
        }
        clearRequest(sess, requestId);
        broadcast(state, cardKey, { type: "snapshot", ...sess.snapshot });
      }
    });
    socket.on("close", () => {
      if (state.sockets.get(sockKey) === client) state.sockets.delete(sockKey);
    });
  });

  return { server, state };
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("server.mjs") || process.argv[1].endsWith("server.js"));

function seedDemoFixtureTree() {
  const skillsHome = path.join(TMP, "skills-home");
  const directSkill = path.join(skillsHome, "example");
  const nestedGithub = path.join(skillsHome, ".github", "skills", "brain");
  const projectDir = path.join(TMP, "projects", "proj-a");
  const projectSkill = path.join(projectDir, ".github", "skills", "example");
  for (const dir of [directSkill, nestedGithub, projectSkill]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(
    path.join(directSkill, "SKILL.md"),
    "---\ndescription: Fictional global skill\n---\n# example\n\nDemo body for the Orbit panel.\n",
  );
  fs.writeFileSync(
    path.join(nestedGithub, "SKILL.md"),
    "---\ndescription: Nested github skill\n---\n# brain\n\nFictional demo skill for Orbit scans.\n",
  );
  fs.writeFileSync(
    path.join(projectDir, "README.md"),
    "# Project A\n\nFictional demo project.\n",
  );
  fs.writeFileSync(
    path.join(projectSkill, "SKILL.md"),
    "---\ndescription: Fictional project skill\n---\n# example\n\nProject-local body.\n",
  );
}

if (isMain) {
  fs.mkdirSync(TMP, { recursive: true });
  seedDemoFixtureTree();
  const args = parseArgs(process.argv.slice(2));
  if (args.liveChat) {
    console.error(
      "Live chat requires an isolating sandbox; refuse to start without explicit host isolation beyond --workdir.",
    );
    process.exit(2);
  }
  const state = createState();
  state.orbit = defaultOrbitScan();
  if (args.writable) applyWritableDemo(state);
  const { server } = createDemoServer(state, { port: args.port });
  server.listen(args.port, "127.0.0.1", () => {
    const mode = args.writable ? "writable" : "read-only";
    console.log(
      `Jarvis demo listening on http://127.0.0.1:${args.port} (${mode})`,
    );
  });
}

export function createFixtureServer(state, opts) {
  return createDemoServer(state, opts);
}
