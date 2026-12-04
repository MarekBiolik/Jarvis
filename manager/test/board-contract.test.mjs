import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BOARD_COLUMN_IDS,
  normalizeBoardPayload,
  mapPhaseAlias,
} from "../ui/lib/board-contract.js";

describe("board contract", () => {
  it("maps ledger phase aliases in the adapter layer", () => {
    assert.equal(mapPhaseAlias("verify"), "verification");
    assert.equal(mapPhaseAlias("maintain"), "pr-maintain");
    assert.equal(mapPhaseAlias("verification"), "verification");
    assert.equal(mapPhaseAlias("open"), "open");
  });

  it("keeps opaque card.key and rejects cards without a key", () => {
    const result = normalizeBoardPayload({
      columns: BOARD_COLUMN_IDS.map((id) => ({ id, label: id })),
      cards: [
        {
          key: "card-proj-123-a",
          task: "PROJ-123",
          title: "Split work",
          phase: "verify",
          project: "proj-a",
          repository: "repo-a",
        },
        {
          task: "PROJ-123",
          title: "Missing key",
          phase: "open",
        },
      ],
    });
    assert.equal(result.ok, true);
    assert.equal(result.payload.cards.length, 1);
    assert.equal(result.payload.cards[0].key, "card-proj-123-a");
    assert.equal(result.payload.cards[0].phase, "verification");
    assert.equal(result.payload.cards[0].task, "PROJ-123");
  });

  it("does not treat a fetch failure as an empty board", () => {
    const result = normalizeBoardPayload(null, {
      fetchError: { code: "board_unavailable", message: "subtasks failed" },
    });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, "board_unavailable");
    assert.deepEqual(result.payload, null);
  });

  it("accepts a successful empty card list", () => {
    const result = normalizeBoardPayload({
      columns: [],
      cards: [],
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.payload.cards, []);
  });
});
