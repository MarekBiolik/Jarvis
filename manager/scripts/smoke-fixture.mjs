/**
 * Headless smoke for the fixture SDK contract (no browser, no live backend).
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
    "fixture cards are unassigned",
    twins.every((c) => c.assigned !== true),
  );
  check(
    "no invented actions",
    twins.every((c) => Array.isArray(c.actions) && c.actions.length === 0),
  );

  const unsupported = await fetch(
    `${base}/api/board/cards/card-proj-123-b/actions/pause`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
  );
  check("unsupported action does not write", unsupported.status === 400);

  const a = await fetch(`${base}/api/chat/target?key=card-proj-123-a`).then((r) => r.json());
  const b = await fetch(`${base}/api/chat/target?key=card-proj-123-b`).then((r) => r.json());
  check("distinct sessions", a.session.id !== b.session.id);
  check("sdk host", a.session_host?.backend === "sdk");
  check("generation present", a.session.generation != null);

  const history = await fetch(
    `${base}/api/chat/history?key=card-proj-123-a&session=${encodeURIComponent(a.session.id)}&generation=${a.session.generation}`,
  ).then((r) => r.json());
  check("history events", Array.isArray(history.events) && history.events.length > 0);
  check("hasMore older", history.hasMore === true);
  check(
    "diff in transcript",
    history.events.some((m) => String(m.text || "").includes("```diff")),
  );

  const older = await fetch(
    `${base}/api/chat/history?key=card-proj-123-a&session=${encodeURIComponent(a.session.id)}&cursor=older`,
  ).then((r) => r.json());
  check("older page loads", (older.events ?? []).length > 0);

  const archive = await fetch(
    `${base}/api/chat/history?key=card-proj-123-a&session=sess-a-archive`,
  ).then((r) => r.json());
  check("archive uses archive id", (archive.events ?? []).some((e) => e.id === "arch-1"));

  const ro = await fetch(`${base}/api/chat/target?key=card-readonly`).then((r) => r.json());
  check("readonly session", ro.session?.readOnly === true);

  const createDenied = await fetch(`${base}/api/chat/session/create`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key: "card-proj-123-b", tier: "default", requestId: "r1" }),
  });
  check("create requires intent header", createDenied.status === 403);

  const created = await fetch(`${base}/api/chat/session/create`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-jarvis-intent": "fixture",
    },
    body: JSON.stringify({ key: "card-proj-123-b", tier: "default", requestId: "r1" }),
  }).then((r) => r.json());
  check("create with intent", Boolean(created.session?.id));

  await fetch(`${base}/api/fixture/board-fail`, { method: "POST", body: "{}" });
  const failed = await fetch(`${base}/api/subtasks`);
  check("board error visible", failed.status === 503);
  await fetch(`${base}/api/fixture/board-ok`, { method: "POST", body: "{}" });

  const config = await fetch(`${base}/config.js`).then((r) => r.text());
  check("fixture config is sdk mode", config.includes('SOURCE_MODE = "sdk"'));
  check("shell html", (await fetch(`${base}/`)).ok);
  check("sdk client module", (await fetch(`${base}/clients/sdk-chat.js`)).ok);
  check("state in memory only", state.cards.length >= 2);
} finally {
  server.close();
}

if (failures.length) {
  console.error("smoke-fixture FAILED:");
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
console.log("smoke-fixture OK");
