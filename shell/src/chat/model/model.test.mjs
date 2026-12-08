import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  eventsToMessages,
  mergeEventsById,
} from "./index.js";
import { decisionsFromSnapshot } from "../../../lib/sdk-chat-map.js";
import { lanesThread } from "../../../lib/chat-lanes.js";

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

  it("keeps successive assistant messages as separate turns", () => {
    const messages = eventsToMessages([
      { id: "u1", type: "user.message", data: { content: "one" } },
      { id: "a1", type: "assistant.message", data: { content: "first" } },
      { id: "u2", type: "user.message", data: { content: "two" } },
      { id: "a2", type: "assistant.message", data: { content: "second" } },
    ]);
    assert.deepEqual(
      messages.map((m) => m.text),
      ["one", "first", "two", "second"],
    );
  });

  it("dedupes replay by event.id including deltas", () => {
    const live = [
      { id: "d1", type: "assistant.message_delta", data: { deltaContent: "A" } },
      { id: "d1", type: "assistant.message_delta", data: { deltaContent: "A" } },
      { id: "f1", type: "assistant.message", data: { content: "A" } },
    ];
    assert.equal(mergeEventsById([], live).length, 2);
  });

  it("omits empty messages while retaining streamed text when a final is empty", () => {
    const messages = eventsToMessages([
      { id: "empty-user", type: "user.message", data: { content: "" } },
      { id: "empty-final", type: "assistant.message", data: { content: "" } },
      { id: "delta", type: "assistant.message_delta", data: { deltaContent: "Visible" } },
      { id: "final", type: "assistant.message", data: { content: "" } },
      { id: "empty-delta", type: "assistant.message_delta", data: { deltaContent: "  " } },
    ]);
    assert.deepEqual(messages.map((message) => message.text), ["Visible"]);
  });

  it("shows recorded questions after completion and escapes their content", () => {
    const messages = eventsToMessages([
      { id: "start", type: "tool.execution_start", agentId: "sub",
        data: { toolCallId: "call", toolName: "ask_user", question: "Choose **one** <option>?" } },
      { id: "done", type: "tool.execution_complete", agentId: "sub",
        data: { toolCallId: "call", error: false } },
    ]);
    assert.equal(messages[0].tool.status, "ok");
    const html = lanesThread(messages, null);
    assert.match(html, /Agent · sub · Question · ok/);
    assert.match(html, /Choose <strong>one<\/strong> &lt;option&gt;\?/);
    assert.doesNotMatch(html, /<option>/);
  });

  it("renders a verified answer as a user message in order, even before older history loads", () => {
    const start = { id: "start", type: "tool.execution_start",
      data: { toolCallId: "call", toolName: "ask_user", question: "Choose?" } };
    const done = { id: "done", type: "tool.execution_complete",
      data: { toolCallId: "call", answer: "Choice: <first>" } };
    const next = { id: "next", type: "assistant.message", data: { content: "Continuing." } };
    assert.equal(eventsToMessages([done, next]).find((m) => m.role === "user").text, "Choice: <first>");
    const messages = eventsToMessages(mergeEventsById([start], [done, next, done]));
    assert.deepEqual(messages.map((m) => m.role), ["tool", "user", "agent"]);
    assert.match(lanesThread(messages, null), /Choice: &lt;first&gt;/);
    assert.equal(messages.filter((m) => m.role === "user").length, 1);
    assert.equal(eventsToMessages([{ ...done, data: { ...done.data, error: true } }])
      .some((m) => m.role === "user"), false);
  });

  it("preserves labeled form choices, arrays and unsupported types", () => {
    const [decision] = decisionsFromSnapshot({
      elicitation: [{ requestId: "form", request: { requestedSchema: {
        required: ["choice"],
        properties: {
          choice: { type: "string", oneOf: [{ const: "a", title: "Option A" }] },
          many: { type: "array", items: { anyOf: [{ const: "b", title: "Option B" }] } },
          whole: { type: "integer" },
          unknown: { type: "object" },
        },
      } } }],
    }, "session");
    assert.deepEqual(decision.fields.map((field) => field.type), ["choice", "multi", "integer", "unsupported"]);
    assert.equal(decision.fields[0].required, true);
    assert.deepEqual(decision.fields[0].options, [{ id: "a", label: "Option A" }]);
    assert.deepEqual(decision.fields[1].options, [{ id: "b", label: "Option B" }]);
  });
});
