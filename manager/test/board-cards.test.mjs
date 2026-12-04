import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cardsFromTask,
  mapPhaseToBoard,
  subtasksPayload,
} from "../src/board-cards.mjs";

describe("board-cards projector", () => {
  it("maps ledger phases to Observer board ids", () => {
    assert.equal(mapPhaseToBoard("verify"), "verification");
    assert.equal(mapPhaseToBoard("maintain"), "pr-maintain");
    assert.equal(mapPhaseToBoard("implement"), "implement");
  });

  it("emits one synthetic card when task has no subtasks", () => {
    const cards = cardsFromTask({
      key: "PROJ-1",
      title: "Export",
      phase: "open",
      projectId: "lumen",
      holdNext: false,
      subtasks: [],
      prs: [],
      runs: [],
      pendingApprovals: [],
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    assert.equal(cards.length, 1);
    assert.equal(cards[0].key, "PROJ-1:default");
    assert.equal(cards[0].task, "PROJ-1");
    assert.equal(cards[0].subtask, "default");
    assert.equal(cards[0].phase, "open");
    assert.equal(cards[0].project, "lumen");
    assert.equal(cards[0].repository, "lumen");
    assert.equal(cards[0].task_subtask_count, 1);
    assert.equal(cards[0].activity.state, "idle");
    assert.equal(cards[0].auto_dispatch.enabled, true);
    assert.equal(cards[0].assigned, true);
    assert.equal(cards[0].actions[0].id, "pause");
    assert.equal(cards[0].actions[0].holdNext, false);
  });

  it("emits one card per subtask with repo and PR url", () => {
    const cards = cardsFromTask({
      key: "PROJ-2",
      title: "Split work",
      phase: "verify",
      projectId: "lumen",
      holdNext: false,
      subtasks: [
        { id: "api", title: "API", status: "done", repoIds: ["lumen"] },
        { id: "ui", title: "UI", status: "pending", repoIds: ["web"] },
      ],
      prs: [
        {
          id: "github:lumen:12",
          repoId: "lumen",
          url: "https://github.com/acme/lumen/pull/12",
          merged: false,
        },
        {
          id: "github:web:9",
          repoId: "web",
          url: "https://github.com/acme/web/pull/9",
          merged: false,
        },
      ],
      runs: [],
      pendingApprovals: [],
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    assert.equal(cards.length, 2);
    assert.equal(cards[0].key, "PROJ-2:api");
    assert.equal(cards[0].phase, "verification");
    assert.equal(cards[0].repository, "lumen");
    assert.equal(cards[0].pr, "https://github.com/acme/lumen/pull/12");
    assert.equal(cards[1].key, "PROJ-2:ui");
    assert.equal(cards[1].repository, "web");
    assert.equal(cards[1].pr, "https://github.com/acme/web/pull/9");
  });

  it("maps holdNext to hold activity and auto_dispatch off", () => {
    const [card] = cardsFromTask({
      key: "PROJ-3",
      title: "Paused",
      phase: "implement",
      projectId: "lumen",
      holdNext: true,
      subtasks: [{ id: "all", title: "all", status: "pending", repoIds: ["lumen"] }],
      prs: [],
      runs: [],
      pendingApprovals: [],
      updatedAt: "2026-01-03T00:00:00.000Z",
    });
    assert.equal(card.activity.state, "hold");
    assert.ok(card.hold);
    assert.equal(card.auto_dispatch.enabled, false);
  });

  it("subtasksPayload flattens cards across tasks", () => {
    const payload = subtasksPayload([
      {
        key: "A-1",
        title: "One",
        phase: "maintain",
        projectId: "a",
        holdNext: false,
        subtasks: [],
        prs: [],
        runs: [],
        pendingApprovals: [],
      },
      {
        key: "B-2",
        title: "Two",
        phase: "open",
        projectId: "b",
        holdNext: false,
        subtasks: [
          { id: "x", title: "X", status: "pending", repoIds: [] },
          { id: "y", title: "Y", status: "pending", repoIds: [] },
        ],
        prs: [],
        runs: [],
        pendingApprovals: [],
      },
    ]);
    assert.equal(payload.columns[2].id, "verification");
    assert.equal(payload.columns[3].id, "pr-maintain");
    assert.equal(payload.cards.length, 3);
    assert.equal(payload.cards[0].phase, "pr-maintain");
    assert.ok(payload.cards.every((c) => c.key.includes(":")));
  });
});
