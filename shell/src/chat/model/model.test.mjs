import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  eventsToMessages,
  mergeEventsById,
} from "./index.js";

describe("chat model", () => {
  it("composes deltas with distinct event ids per agent", () => {
    const events = [
      { id: "evt-11", type: "assistant.message_delta", data: { deltaContent: "Pier" } },
      { id: "evt-12", type: "assistant.message_delta", data: { deltaContent: "wszy" } },
      {
        id: "evt-sub-1",
        type: "assistant.message_delta",
        agentId: "sub",
        data: { deltaContent: "Other" },
      },
      { id: "evt-13", type: "assistant.message", data: { content: "Pierwszy" } },
    ];
    const merged = mergeEventsById([], events);
    assert.equal(merged.length, 4);
    const messages = eventsToMessages(merged);
    assert.equal(messages.find((m) => m.text === "Pierwszy")?.role, "agent");
    assert.equal(messages.some((m) => m.streaming && m.text === "Other"), true);
  });

  it("updates tools across pages by agentId+toolCallId", () => {
    const page1 = [
      {
        id: "t-start",
        type: "tool.execution_start",
        agentId: "sub",
        data: { toolCallId: "call-1", toolName: "pr" },
      },
    ];
    const page2 = [
      {
        id: "t-done",
        type: "tool.execution_complete",
        agentId: "sub",
        data: { toolCallId: "call-1", result: "opened" },
      },
    ];
    const messages = eventsToMessages(mergeEventsById(page1, page2));
    const tool = messages.find((m) => m.role === "tool");
    assert.equal(tool?.tool?.status, "ok");
    assert.equal(tool?.text, "opened");
  });

  it("dedupes replay by event.id including deltas", () => {
    const live = [
      { id: "d1", type: "assistant.message_delta", data: { deltaContent: "A" } },
      { id: "d1", type: "assistant.message_delta", data: { deltaContent: "A" } },
      { id: "f1", type: "assistant.message", data: { content: "A" } },
    ];
    assert.equal(mergeEventsById([], live).length, 2);
  });
});
