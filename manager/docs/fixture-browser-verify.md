# Fixture browser verify (manual)

Automated coverage:

- `npm test` — contract, adapters, stale responses, draft/scroll policy helpers
- `node scripts/smoke-fixture.mjs` — fixture HTTP/WS contract without a browser

## Browser gap

The plan also asks for a live check in the browser on `http://127.0.0.1:5212`:

1. Board shows two `PROJ-123` cards with different chats
2. Live stream + rendered diff
3. Tool consent + agent question answers land on the right session
4. Disconnect / reconnect banner
5. Switching cards mid-reply ignores the old stream
6. Board error banner + Retry after `/api/fixture/board-fail`

That pass was **not completed in-agent**: the IDE browser tool aborted / hung on navigate to the fixture origin, so the session was interrupted rather than blocked on product code.

## What to click locally

```powershell
cd manager
npm run serve:fixture
# open http://127.0.0.1:5212/board then Chat
```

Optional helpers on the fixture server:

- `POST /api/fixture/board-fail` — force board error banner
- `POST /api/fixture/board-ok` — restore board
- `POST /api/fixture/ws-drop` with `{ "cardKey": "card-proj-123-a" }` — drop the socket

Nothing here requires the real manager ledger, tracker scans, or live agent sessions.
