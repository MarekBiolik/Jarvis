# Fixture browser verify (manual)

Mode: `npm run serve:fixture` → `http://127.0.0.1:5212` (SDK config override). Separate process, in-memory state, no manager tick, no tracker/PR scans, no live agents.

Automated:

- `npm test`
- `npm run smoke:fixture`

## Checklist (not claimed against a live backend)

1. Board Watch shows two `PROJ-123` cards (`card-proj-123-a` / `card-proj-123-b`); Mine stays empty (no `assigned`).
2. Each card opens a different session without `/api/pipeline`.
3. History loads; “Load older” prepends without jumping the active session.
4. Send a message → long stream + rendered diff/Markdown.
5. Tool consent, question, typed form, and plan actions answer on the painted `requestId`.
6. Force decision failure (`POST /api/fixture/decide-fail`) → card stays open with error.
7. `POST /api/fixture/ws-drop` → disconnected + Reconnect restores `ready`.
8. Switch cards (or resume to bump generation) mid-stream → old socket events ignored.
9. `POST /api/fixture/board-fail` → board error banner + Retry.

Helpers stay on the fixture origin only.
