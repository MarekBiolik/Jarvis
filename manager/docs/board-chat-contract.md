# Board & chat client contract

Views (`board.js`, `chat.js`) never call backend URLs. They consume clients created by [`../ui/config.js`](../ui/config.js).

## Modes

| `SOURCE_MODE` | Board | Chat |
| --- | --- | --- |
| `local` (default) | `GET /api/subtasks` + explicit card `actions` from ledger | Local pipeline / message / workflow approvals |
| `sdk` | Same board document shape | Session SDK target / history / `session-ws` |

Fixture (`npm run serve:fixture`) overrides `/config.js` to `SOURCE_MODE = "sdk"`.

## Identifiers

| Id | Meaning |
| --- | --- |
| `card.key` | Opaque stable board card id. Passed unchanged into chat (`key=`). Never parse it. |
| `task` | Parent ticket id for display only (e.g. `PROJ-123`). Several cards may share one task. |
| `session` | Session id from target (`session.id`). Archives use their own id, not the active one. |
| `generation` | Backend generation counter for the active SDK session. |
| `requestId` | Pending decision id from the painted card. Never replace with a newer model id while answering. |

## Board document

`GET /api/subtasks` returns `{ columns, cards, generatedAt }`.

- Missing `actions` → no card actions (empty list after normalize). Never invent pause from `auto_dispatch`.
- `assigned: true` marks a confirmed Mine card (local ledger). Unassigned cards never sit in Mine; the view places them on Watch.
- Phase aliases (`verify` → `verification`, `maintain` → `pr-maintain`) are normalized in the client adapter.

Errors:

```json
{ "error": { "code": "board_unavailable", "message": "Board source failed" } }
```

## SDK chat operations (same origin)

| Operation | Contract |
| --- | --- |
| Target | `GET /api/chat/target?key=` → `{ card, session, session_host, workflow? }` |
| History | `GET /api/chat/history?key=&session=&cursor=&limit=` → `{ events, cursor, hasMore }` |
| Socket | `/api/chat/session-ws?key=&session=&generation=` |
| Create | `POST /api/chat/session/create` `{ key, tier, requestId }` |
| Resume | `POST /api/agent/resume` `{ key, session }` |

`session` on target may be `null`. Host `backend` must be SDK; other backends show unavailable (no legacy socket in this stage).

### WebSocket frames

Server → client: `ready` (ready only after this), `snapshot`, `{ type: "event", event }`, `error`.

Client → server (only when ready + writable session):

- `message` `{ text }`
- `permission` `{ requestId, decision }`
- `userInput` `{ requestId, answer, wasFreeform }`
- `elicitation` `{ requestId, action, content }`
- `plan` `{ requestId, approved, selectedAction, feedback }`

Snapshot fields map to the one chat view: `busy`, `userInput`, `elicitation`, `permissions`, `plans`, `plan`. Form field types: `text`, `number`, `boolean`, `choice`, `multi`.

### Write intent header

Mutating HTTP (`create`, `resume`) sends `WRITE_INTENT` from config (fixture default `x-jarvis-intent: fixture`). Integrators set the name/value their gateway expects. Do not weaken `Host`/`Origin` checks and do not put install-specific hosts in config.

## Local manager mapping

Local mode keeps:

- Board: `GET /api/subtasks` (ledger emits `assigned: true` + pause `actions`)
- Pause: `POST /api/tasks/:task/hold` only when the card lists that action
- Chat: `GET /api/pipeline`, `POST /api/tasks/:task/message`, workflow accept/reject

Local workflow approvals are not tool consent.

## Integrator swap

1. Edit [`../ui/config.js`](../ui/config.js): `SOURCE_MODE`, `SDK_PATHS`, `BOARD_PATHS`, `WRITE_INTENT`.
2. Serve those relative paths under the shell origin (reverse proxy). Do not hard-code host/port.
3. Leave `board.js` / `chat.js` / CSS alone.
4. Real assigned-board reads that skip tracker ownership checks are **out of scope** for this repo task.
