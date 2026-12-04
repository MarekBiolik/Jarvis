# Fixture browser verify (manual)

Mode: `npm run serve:fixture` → `http://127.0.0.1:5212` (SDK config override). Separate process, in-memory state, no manager tick, no tracker/PR scans, no live agents.

Automated:

- `npm test`
- `npm run smoke:fixture`

## Checklist (not claimed against a live backend)

1. Board Watch shows two `PROJ-123` cards (`board/PROJ-123/api`, `board/PROJ-123/docs`); Mine stays empty (`assigned` is false; no phase remapping into Mine).
2. Each card opens a different session (`session-a` / `session-b`) without `/api/pipeline`.
3. History loads as `{ id, type, data }` events; “Load older” prepends without jumping the active session.
4. Send a message → `assistant.message_delta` stream ends on `assistant.message` with the same `id` + rendered diff/Markdown.
5. Nested decision `request` cards (permission / question / form / plan) answer on the painted `requestId`; form actions are `accept` / `decline` / `cancel`.
6. Force decision failure (`POST /api/fixture/decide-fail`) → card stays open with typed fields and error.
7. `POST /api/fixture/ws-drop` → disconnected + Reconnect re-fetches target (fresh `generation`) then restores `ready`.
8. Header session buttons switch archive transcript (history only, no socket) without mixing into the active session.
9. `POST /api/fixture/rotate-session` with `{ "key": "board/PROJ-123/api" }` changes active session id + generation on that card.
10. Switch cards mid-stream → old socket events ignored.
11. `POST /api/fixture/board-fail` → board error banner + Retry.
12. Create requires `X-Jarvis-Board: 1` and `tier` `standard` or `high`; buttons appear only when `workflow.create` / `workflow.resume` are true.

Helpers stay on the fixture origin only. Do not relax `Host`/`Origin`.
