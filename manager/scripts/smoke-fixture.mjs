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
const keyA = "board/PROJ-123/api";
const keyB = "board/PROJ-123/docs";

try {
  const pipeline = await fetch(`${base}/api/pipeline`);
  check("pipeline unavailable", pipeline.status === 404);

  const board = await fetch(`${base}/api/subtasks`).then((r) => r.json());
  const twins = board.cards.filter((c) => c.task === "PROJ-123");
  check("two PROJ-123 cards", twins.length === 2);
  check(
    "opaque card keys",
    twins.every((c) => c.key.startsWith("board/")),
  );
  check(
    "fixture cards are unassigned",
    twins.every((c) => c.assigned !== true),
  );
  check(
    "no invented actions",
    twins.every((c) => Array.isArray(c.actions) && c.actions.length === 0),
  );

  const unsupported = await fetch(
    `${base}/api/board/cards/${encodeURIComponent(keyB)}/actions/pause`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
  );
  check("unsupported action does not write", unsupported.status === 400);

  const a = await fetch(
    `${base}/api/chat/target?key=${encodeURIComponent(keyA)}`,
  ).then((r) => r.json());
  const b = await fetch(
    `${base}/api/chat/target?key=${encodeURIComponent(keyB)}`,
  ).then((r) => r.json());
  check("distinct sessions", a.session.id !== b.session.id);
  check("session backend sdk", a.session?.backend === "sdk");
  check("session_host has no backend", a.session_host?.backend === undefined);
  check("generation present", a.session.generation != null);
  check("workflow.create explicit", a.workflow?.create === false);
  check("workflow.resume explicit", a.workflow?.resume === true);

  const history = await fetch(
    `${base}/api/chat/history?key=${encodeURIComponent(keyA)}&session=${encodeURIComponent(a.session.id)}&generation=${a.session.generation}`,
  ).then((r) => r.json());
  check("history events", Array.isArray(history.events) && history.events.length > 0);
  check("hasMore older", history.hasMore === true);
  check(
    "event shape id/type/data",
    history.events.every((e) => e.id && e.type && e.data),
  );
  check(
    "diff in transcript",
    history.events.some((m) => String(m.data?.content || "").includes("```diff")),
  );

  const older = await fetch(
    `${base}/api/chat/history?key=${encodeURIComponent(keyA)}&session=${encodeURIComponent(a.session.id)}&cursor=older`,
  ).then((r) => r.json());
  check("older page loads", (older.events ?? []).length > 0);

  const archive = await fetch(
    `${base}/api/chat/history?key=${encodeURIComponent(keyA)}&session=session-a-archive`,
  ).then((r) => r.json());
  check("archive uses archive id", (archive.events ?? []).some((e) => e.id === "arch-1"));

  const ro = await fetch(
    `${base}/api/chat/target?key=${encodeURIComponent("board/PROJ-200/default")}`,
  ).then((r) => r.json());
  check("readonly session", ro.session?.readOnly === true);
  check("readonly chat unavailable", ro.session?.chat_available === false);

  const createDenied = await fetch(`${base}/api/chat/session/create`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key: keyB, tier: "standard", requestId: "r1" }),
  });
  check("create requires X-Jarvis-Board", createDenied.status === 403);

  const badTier = await fetch(`${base}/api/chat/session/create`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Jarvis-Board": "1",
    },
    body: JSON.stringify({ key: keyB, tier: "default", requestId: "r1" }),
  });
  check("create rejects non standard/high tier", badTier.status === 400);

  const created = await fetch(`${base}/api/chat/session/create`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Jarvis-Board": "1",
    },
    body: JSON.stringify({ key: keyB, tier: "standard", requestId: "r1" }),
  }).then((r) => r.json());
  check("create with intent", Boolean(created.session?.id));

  const rotated = await fetch(`${base}/api/fixture/rotate-session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key: keyA }),
  }).then((r) => r.json());
  check("rotate-session bumps generation", rotated.session?.generation > a.session.generation);
  check("rotate-session changes id", rotated.session?.id !== a.session.id);

  await fetch(`${base}/api/fixture/board-fail`, { method: "POST", body: "{}" });
  const failed = await fetch(`${base}/api/subtasks`);
  check("board error visible", failed.status === 503);
  await fetch(`${base}/api/fixture/board-ok`, { method: "POST", body: "{}" });

  const config = await fetch(`${base}/config.js`).then((r) => r.text());
  check("fixture config is sdk mode", config.includes('SOURCE_MODE = "sdk"'));
  check("fixture write intent header", config.includes("X-Jarvis-Board"));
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
