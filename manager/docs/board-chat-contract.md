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
| `card.key` | Opaque stable board card id (e.g. `board/PROJ-123/api`). Passed unchanged into chat (`key=`). Never parse it. |
| `task` | Parent ticket id for display only (e.g. `PROJ-123`). Several cards may share one task. |
| `session` | Session id from target (`session.id`). Archives use their own id, not the active one. |
| `generation` | Backend generation counter for the active SDK session. |
| `requestId` | Pending decision id from the painted card. Never replace with a newer model id while answering. |

## Board document

`GET /api/subtasks` returns `{ columns, cards, generatedAt }`.

- Missing `actions` → no card actions (empty list after normalize). Never invent pause from `auto_dispatch`.
- `assigned: true` is the only Mine confirmation. Unassigned cards with Mine phases are not shown on Mine; Watch phases (`analysis` / `review`) stay on Watch. The view does not remap unassigned Mine phases.
- Phase aliases (`verify` → `verification`, `maintain` → `pr-maintain`) are normalized in the client adapter.

Errors:

```json
{ "error": { "code": "board_unavailable", "message": "Board source failed" } }
```

## SDK chat operations (same origin)

Paths are relative to the shell origin (fixture: `http://127.0.0.1:5212`).

| Operation | Contract |
| --- | --- |
| Target | `GET /api/chat/target?key=` → `{ card, session, session_host, workflow? }` |
| History | `GET /api/chat/history?key=&session=&cursor=&limit=` → `{ events, cursor, hasMore }` |
| Socket | `/api/chat/session-ws?key=&session=&generation=` |
| Create | `POST /api/chat/session/create` `{ key, tier, requestId }` — `tier` is `standard` or `high` |
| Resume | `POST /api/agent/resume` `{ key, session }` |

`session` on target may be `null`. Transport uses `session.backend === "sdk"` only. `session_host` may list archive session ids under `sessions` and must not carry `backend`. Other backends show unavailable (no legacy socket). Missing session or `chat_available: false` does not open a socket. Create / resume buttons appear only when `workflow.create` / `workflow.resume` are explicitly `true`.

Events (HTTP history and `{ type: "event", event }`) share one shape: `{ id, type, data, agentId? }` — e.g. `user.message` / `assistant.message` (`data.content`), `assistant.message_delta` (`data.deltaContent`), `tool.execution_start` / `tool.execution_complete` (`data.toolCallId`), `session.error` (`data.message`).

### WebSocket frames

Server → client:

- `ready` — `{ sessionId, historyTruncated, historyCursor }` (writable only after this)
- `snapshot` — flat fields on the frame (`busy`, `permissions`, `userInput`, `elicitation`, `plans`, `plan`), not a nested `snapshot` object
- `{ type: "event", event }`
- `error`

Client → server (only when ready + writable session + matching generation):

- `message` `{ text }`
- `permission` `{ requestId, decision: "allow"|"deny" }`
- `userInput` `{ requestId, answer, wasFreeform }`
- `elicitation` `{ requestId, action: "accept"|"decline"|"cancel", content }` — `content` is an object (may be `{}`)
- `plan` `{ requestId, approved, selectedAction, feedback }` — `feedback` is `""` when there are no notes

Decision items in the snapshot are `{ requestId, request }`. Read only `request`:

- permission: `kind`, optional `fileName` / `fullCommandText` / `intention` / `url` / `diff`
- userInput: `question`, `choices`, `allowFreeform`
- elicitation: `message`, `requestedSchema.properties`, optional `required`
- plans[]: `summary`, `planContent`, `actions`, `recommendedAction`
- `snapshot.plan` is plan text or `null` (not a decision card)

Cards stay open until a later snapshot omits them. Writes use the painted `requestId` and session; errors keep the card and typed fields.

### Write intent header

Mutating HTTP (`create`, `resume`) sends `WRITE_INTENT` from config (default `X-Jarvis-Board: 1`). Integrators set the name/value their gateway expects. Do not weaken `Host`/`Origin` checks and do not put install-specific hosts in config.

## Local manager mapping

Local mode keeps:

- Board: `GET /api/subtasks` (ledger emits `assigned: true` + pause `actions`)
- Pause: `POST /api/tasks/:task/hold` only when the card lists that action
- Chat: `GET /api/pipeline`, `POST /api/tasks/:task/message`, workflow accept/reject

Local workflow approvals are not tool consent. SDK mode never calls `/api/pipeline`.

## Integrator swap

1. Edit [`../ui/config.js`](../ui/config.js): `SOURCE_MODE`, `SDK_PATHS`, `BOARD_PATHS`, `WRITE_INTENT`.
2. Serve those relative paths under the shell origin (reverse proxy). Do not hard-code host/port.
3. Leave `board.js` / `chat.js` / CSS alone.
4. Real assigned-board reads that skip tracker ownership checks are **out of scope** for this repo task.
