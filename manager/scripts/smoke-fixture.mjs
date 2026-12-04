/**
 * Headless smoke for the fixture UI contract (no browser).
 * Covers the verification items that do not require DOM interaction.
 */
import { createFixtureServer } from "../src/fixture-ui-server.mjs";

const failures = [];
function check(name, cond, detail = "") {
  if (!cond) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
}

const { server, state } = createFixtureServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

try {
  const pipeline = await fetch(`${base}/api/pipeline`);
  check("pipeline unavailable", pipeline.status === 404);

  const board = await fetch(`${base}/api/subtasks`).then((r) => r.json());
  const twins = board.cards.filter((c) => c.task === "PROJ-123");
  check("two PROJ-123 cards", twins.length === 2);
  check("opaque card keys", twins.every((c) => c.key.startsWith("card-")));
  check(
    "card without pause action",
    Array.isArray(board.cards.find((c) => c.key === "card-proj-123-b")?.actions) &&
      board.cards.find((c) => c.key === "card-proj-123-b").actions.length === 0,
  );

  const unsupported = await fetch(
    `${base}/api/board/cards/card-proj-123-b/actions/pause`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
  );
  check("unsupported action does not write", unsupported.status === 400);
  check(
    "unsupported action left card idle",
    state.cards.find((c) => c.key === "card-proj-123-b").activity.state === "idle",
  );

  const a = await fetch(`${base}/api/chat/target?cardKey=card-proj-123-a`).then((r) => r.json());
  const b = await fetch(`${base}/api/chat/target?cardKey=card-proj-123-b`).then((r) => r.json());
  check("distinct sessions", a.session.id !== b.session.id);
  check("tool consent present", a.decisions.some((d) => d.kind === "tool_consent"));
  check("agent question present", a.decisions.some((d) => d.kind === "agent_question"));
  check("form present", a.decisions.some((d) => d.kind === "form"));
  check("plan present", a.decisions.some((d) => d.kind === "plan"));

  const history = await fetch(`${base}/api/chat/history?cardKey=card-proj-123-a`).then((r) =>
    r.json(),
  );
  check("history has messages", history.messages.length > 0);
  check("older page cursor", history.olderCursor === "older");
  check(
    "diff in transcript",
    history.messages.some((m) => String(m.text).includes("```diff")),
  );

  const older = await fetch(
    `${base}/api/chat/history?cardKey=card-proj-123-a&cursor=older`,
  ).then((r) => r.json());
  check("older page loads", (older.messages ?? []).length > 0);

  const ro = await fetch(`${base}/api/chat/target?cardKey=card-readonly`).then((r) => r.json());
  check("readonly session", ro.session?.readOnly === true);

  await fetch(`${base}/api/fixture/board-fail`, { method: "POST", body: "{}" });
  const failed = await fetch(`${base}/api/subtasks`);
  check("board error visible", failed.status === 503);
  const failedBody = await failed.json();
  check("board error shape", failedBody.error?.code === "board_unavailable");
  await fetch(`${base}/api/fixture/board-ok`, { method: "POST", body: "{}" });

  const shell = await fetch(`${base}/`);
  const html = await shell.text();
  check("shell html", shell.ok && html.includes("JARVIS"));
  const config = await fetch(`${base}/config.js`).then((r) => r.text());
  check("fixture config is http mode", config.includes('SOURCE_MODE = "http"'));
  check("chat module served", (await fetch(`${base}/chat.js`)).ok);
  check("config module served", (await fetch(`${base}/config.js`)).ok);
} finally {
  server.close();
}

if (failures.length) {
  console.error("smoke-fixture FAILED:");
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
console.log("smoke-fixture OK");
