# Fixture browser verify (manual)

Mode: `npm run serve:fixture` → `http://127.0.0.1:5212` (SDK config override). Separate process, in-memory state, no manager tick, no tracker/PR scans, no live agents, no project-repo writes.

Automated:

- `npm test`
- `npm run smoke:fixture`

## Checklist (not claimed against a live backend)

1. Preview lane shows two `PROJ-123` cards in real Mine phases (`implement` / `verification`) with `assigned: null`, plus one `retained: true` card — not Watch-only placeholders. Mine (confirmed) stays empty. Cards show „przypisanie niesprawdzone”; no pause/write actions.
2. Each card opens a different session without `/api/pipeline`; `card.key` is unchanged.
3. History loads as `{ id, type, data }`; a long reply streams with **distinct** `event.id` per delta and final message; interleaved agents do not mix.
4. After connect, WS may replay HTTP events; duplicates by `event.id` do not double-paint.
5. “Load older” works on the active session and on archive (archive keeps `cursor`/`hasMore`, no generation, no socket); archive has at least two pages.
6. Decision cards answer only after `ready`, using the painted `requestId` + `sessionId`. Switch session (or rotate generation) with an open decision → prior action must not hit the new session.
7. Create / resume stay hidden on preview cards; flags require explicit `workflow.create` / `workflow.resume === true` when a source offers them.
8. `POST /api/fixture/decide-fail` → card stays open with typed fields and error.
9. `POST /api/fixture/ws-drop` → disconnected; Reconnect re-fetches target then `ready`.
10. `POST /api/fixture/board-fail` → board error banner + Retry.

Helpers stay on the fixture origin only. Do not relax `Host`/`Origin`.
