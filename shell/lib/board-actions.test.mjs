import test from "node:test";
import assert from "node:assert/strict";
import {
  asAction,
  boardActionSubmitBody,
  canAutoSubmitBoardAction,
  compareByAgentState,
  fieldIsActive,
  isValidRequestId,
  makeRequestId,
  normalizeBoardPayload,
  sameOriginChatPath,
  visibleCardActions,
} from "./board-contract.js";

test("asAction maps pause legacy holdNext to toggle state", () => {
  const pause = asAction({
    id: "pause",
    label: "Pause",
    holdNext: true,
  });
  assert.equal(pause.kind, "toggle");
  assert.equal(pause.state, false);
  assert.equal(pause.holdNext, true);
});

test("asAction keeps confirm, preview flow, fields, requiresRequestId", () => {
  const action = asAction({
    id: "rerun",
    label: "Rerun",
    kind: "button",
    requiresRequestId: true,
    fields: [
      {
        name: "prompt",
        label: "Custom prompt",
        type: "textarea",
        value: "Summarize PROJ-300",
        required: true,
      },
    ],
  });
  assert.equal(action.requiresRequestId, true);
  assert.equal(action.fields[0].type, "textarea");
  assert.equal(action.fields[0].value, "Summarize PROJ-300");
});

test("normalizeBoardPayload keeps notices, boardActions, prGate, chatUrl", () => {
  const result = normalizeBoardPayload({
    columns: [{ id: "implement", label: "IMPLEMENT" }],
    generatedAt: "2025-04-21T12:00:00Z",
    cards: [
      {
        key: "board/PROJ-123/api",
        task: "PROJ-123",
        phase: "implement",
        assigned: true,
        pr: "https://example.com/repo-a/pull/17",
        prState: "OPEN",
        prGate: {
          kind: "ready",
          status: "pass",
          reasons: ["Required checks passed"],
          checkedAt: "2025-04-21T12:00:00Z",
          stale: false,
        },
        chatUrl: "/chat?key=board%2FPROJ-123%2Fapi",
        sessionHealth: "unknown",
        recoveryAttention: [{ id: "session-1", reason: "Question needs review" }],
        actions: [{ id: "pause", kind: "toggle", state: true, label: "Pause" }],
      },
    ],
    notices: [
      {
        id: "n1",
        level: "warning",
        message: "Tracker lag",
        actions: [{ id: "ack", label: "Ack", kind: "button" }],
      },
    ],
    boardActions: [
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
    ],
  });
  assert.equal(result.ok, true);
  assert.equal(result.payload.notices.length, 1);
  assert.equal(result.payload.boardActions[0].requiresRequestId, true);
  assert.equal(result.payload.boardActions[0].column, "analysis");
  assert.deepEqual(result.payload.boardActions[0].fields[1].when, {
    kind: "url",
  });
  assert.equal(fieldIsActive(result.payload.boardActions[0].fields[1], { kind: "url" }), true);
  assert.equal(fieldIsActive(result.payload.boardActions[0].fields[1], { kind: "jira" }), false);
  const card = result.payload.cards[0];
  assert.equal(card.prGate.kind, "ready");
  assert.equal(card.prGate.status, "pass");
  assert.equal(card.chatUrl, "/chat?key=board%2FPROJ-123%2Fapi");
  assert.equal(card.sessionHealth, "unknown");
  assert.deepEqual(card.recoveryAttention, [{ id: "session-1", reason: "Question needs review" }]);
});

test("implement PR checks remain distinct from ready and merge gates", () => {
  const result = normalizeBoardPayload({
    columns: [{ id: "implement", label: "Implement" }],
    cards: [{ key: "p/T-1/a", task: "T-1", phase: "implement",
      prGate: { kind: "checks", status: "pass", stale: false, reasons: [] } }],
  });
  assert.equal(result.payload.cards[0].prGate.kind, "checks");
  assert.equal(result.payload.cards[0].prGate.status, "pass");
});

test("stale prGate pass is normalized away from looking current", () => {
  const result = normalizeBoardPayload({
    columns: [{ id: "pr-maintain", label: "MAINTAIN" }],
    generatedAt: "2025-04-21T12:00:00Z",
    cards: [
      {
        key: "board/PROJ-200/retained",
        task: "PROJ-200",
        phase: "pr-maintain",
        assigned: false,
        retained: true,
        prGate: {
          kind: "ready",
          status: "pass",
          stale: true,
          reasons: ["Previously green"],
        },
      },
    ],
  });
  assert.equal(result.payload.cards[0].prGate.status, "unknown");
  assert.equal(result.payload.cards[0].prGate.stale, true);
});

test("visibleCardActions hides Mine preview/retained/readOnly/stale but keeps Watch", () => {
  const card = {
    key: "board/PROJ-123/api",
    phase: "implement",
    assigned: true,
    retained: false,
    actions: [{ id: "pause", kind: "toggle", state: true }],
  };
  assert.equal(visibleCardActions(card).length, 1);
  assert.equal(visibleCardActions(card, { readOnly: true }).length, 0);
  assert.equal(visibleCardActions(card, { stale: true }).length, 0);
  assert.equal(visibleCardActions({ ...card, assigned: null }).length, 0);
  assert.equal(visibleCardActions({ ...card, retained: true }).length, 0);
  for (const candidate of [{ ...card, assigned: null }, { ...card, retained: true }]) {
    assert.equal(visibleCardActions(candidate, { previewInMine: true }).length, 1);
    assert.equal(visibleCardActions(candidate, { previewInMine: true, readOnly: true }).length, 0);
    assert.equal(visibleCardActions(candidate, { previewInMine: true, stale: true }).length, 0);
  }

  const watch = {
    key: "board/PROJ-300/watch",
    phase: "analysis",
    assigned: false,
    retained: false,
    actions: [{ id: "rerun", kind: "button", label: "Rerun" }],
  };
  assert.equal(visibleCardActions(watch).length, 1);
  assert.equal(visibleCardActions({ ...watch, assigned: null }).length, 1);
});

test("compareByAgentState orders error → waiting → working → idle → hold → off", () => {
  const cards = [
    { key: "idle", activity: { state: "idle" } },
    { key: "off", activity: { state: "off" } },
    { key: "error", activity: { state: "error" } },
    { key: "hold", activity: { state: "hold" } },
    { key: "waiting", activity: { state: "waiting" } },
    { key: "working", activity: { state: "working" } },
  ];
  assert.deepEqual(
    cards.sort(compareByAgentState).map((c) => c.key),
    ["error", "waiting", "working", "idle", "hold", "off"],
  );
});

test("sameOriginChatPath accepts local paths only", () => {
  const origin = "http://127.0.0.1:5212";
  assert.equal(
    sameOriginChatPath("/chat?key=board%2FPROJ-123%2Fapi", origin),
    "/chat?key=board%2FPROJ-123%2Fapi",
  );
  assert.equal(sameOriginChatPath("https://evil.example/chat", origin), null);
  assert.equal(sameOriginChatPath("//evil.example/chat", origin), null);
  assert.equal(sameOriginChatPath("http://example.com/x", origin), null);
  assert.equal(sameOriginChatPath("Open chat for PROJ-123", origin), null);
});

test("makeRequestId matches host contract", () => {
  const id = makeRequestId();
  assert.equal(isValidRequestId(id), true);
  assert.equal(isValidRequestId(""), false);
  assert.equal(isValidRequestId("bad id"), false);
});

test("canAutoSubmitBoardAction skips dialog only when required fields are filled", () => {
  const fields = [
    {
      name: "kind",
      required: true,
      options: [
        { id: "url", label: "URL" },
        { id: "pr", label: "PR" },
      ],
    },
    { name: "url", required: true, when: { kind: "url" } },
    { name: "repo", required: true, when: { kind: "pr" } },
    { name: "pr", required: true, when: { kind: "pr" } },
    { name: "prompt" },
  ];
  assert.equal(
    canAutoSubmitBoardAction({
      fields: fields.map((f) =>
        f.name === "kind"
          ? { ...f, value: "url" }
          : f.name === "url"
            ? { ...f, value: "https://example.com/pull/1" }
            : f,
      ),
    }),
    true,
  );
  assert.equal(
    canAutoSubmitBoardAction({
      fields: fields.map((f) =>
        f.name === "kind"
          ? { ...f, value: "pr" }
          : f.name === "pr"
            ? { ...f, value: "17" }
            : f,
      ),
    }),
    false,
  );
  assert.deepEqual(
    boardActionSubmitBody({
      fields: fields.map((f) =>
        f.name === "kind"
          ? { ...f, value: "url" }
          : f.name === "url"
            ? { ...f, value: "https://example.com/pull/1" }
            : f.name === "prompt"
              ? { ...f, value: "ignore me when empty path" }
              : f,
      ),
    }),
    {
      kind: "url",
      url: "https://example.com/pull/1",
      prompt: "ignore me when empty path",
    },
  );
});

test("normalizeBoardPayload keeps safe reconciliation items split by state", () => {
  const { payload } = normalizeBoardPayload({
    columns: [{ id: "open" }],
    cards: [],
    reconciliation: {
      items: [
        { task: "DEMO-4", key: "reconcile/DEMO-4/task", state: "decision", question: true, reason: "Pick routes", chatUrl: "/chat?key=reconcile%2FDEMO-4%2Ftask" },
        { task: "DEMO-3", key: "reconcile/DEMO-3/task", state: null, outcome: "applied" },
        { task: "DEMO-2", key: "reconcile/DEMO-2/task", state: "error", chatUrl: "https://evil.example/chat" },
        { task: "", key: "reconcile/x/task", state: "running" },
      ],
      recent: [{ task: "DEMO-1", key: "reconcile/DEMO-1/task", state: null, outcome: "in-sync" }],
      tasks: ["DEMO-4"],
    },
  });
  const { items, recent, tasks } = payload.reconciliation;
  assert.deepEqual(items.map((i) => [i.task, i.state, i.chatUrl, i.question]), [
    ["DEMO-4", "decision", "/chat?key=reconcile%2FDEMO-4%2Ftask", true],
    ["DEMO-2", "error", null, false],
  ]);
  assert.deepEqual(recent.map((i) => [i.task, i.outcome]), [["DEMO-1", "in-sync"]]);
  assert.deepEqual(tasks, ["DEMO-4"]);
  assert.deepEqual(normalizeBoardPayload({ cards: [] }).payload.reconciliation.items, []);
});
