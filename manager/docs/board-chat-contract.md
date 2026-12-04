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
| `event.id` | Identifies a **raw event**, not a transcript bubble or stream. Deltas and the final message each have their own id. |

## Board document

`GET /api/subtasks` returns `{ columns, cards, generatedAt }`.

Assignment on each card:

| Value | Meaning |
| --- | --- |
| `assigned: true` | Confirmed Mine |
| `assigned: false` | Confirmed not assigned |
| `assigned: null` or omitted | Assignment unchecked |
| `retained: true` | Kept locally without current assignment (`retained` never invents `assigned: true`) |

Board lanes:

- **Mine** — mine-phase cards with `assigned === true` and not retained
- **Preview** (read-only board) — mine-phase cards with `assigned === null` or `retained === true`; marked „przypisanie niesprawdzone”; no write actions (pause etc.)
- **Watch** — `analysis` / `review`
- Mine-phase + `assigned === false` (and not retained) stays off the board

Phases `open` / `implement` / `verification` / `pr-maintain` / `merged` are never remapped to Watch. Missing `actions` → empty list. Phase aliases (`verify` → `verification`, `maintain` → `pr-maintain`) normalize in the adapter.

A separate source that serves real cards without ownership scans is **out of scope** here.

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

`session` may be `null`. Transport uses `session.backend === "sdk"` only. `session_host` may list archive ids under `sessions` and must not carry `backend`.

`workflow.create` / `workflow.resume` require an **explicit** `true` from the source or adapter. They are not present on every production target; missing flags do not enable the operation. Preview / retained cards keep both off regardless of flags.

Events (HTTP history, older pages, and `{ type: "event", event }`) share `{ id, type, data, agentId? }`. Deduplicate and merge **raw events** by `event.id` (including deltas). Compose the live answer per `agentId` (absent = main agent); a final `assistant.message` replaces that agent's partial stream only. Tools update in place by `(agentId, toolCallId)` across pages. Do not dedupe using transcript bubble ids.

### WebSocket frames

Server → client: `ready` (`sessionId`, `historyTruncated`, `historyCursor`), flat `snapshot`, `{ type: "event", event }`, `error`.

Client → server only when ready + writable session + matching socket session/generation:

- `message` `{ text }`
- `permission` `{ requestId, decision: "allow"|"deny" }`
- `userInput` `{ requestId, answer, wasFreeform }`
- `elicitation` `{ requestId, action: "accept"|"decline"|"cancel", content }`
- `plan` `{ requestId, approved, selectedAction, feedback }` — `feedback` is `""` when empty

`respondDecision` uses `sessionId` from the painted card. It must match the active session and the open socket (including generation). Do not substitute a session id discovered only in the current model.

Archive history keeps backend `cursor` / `hasMore`, uses the same `key` + archive session id, never sends active `generation`, never opens WS. When `chat_available` is false, a history fetch error surfaces as an error — not an empty transcript.

### Write intent header

Mutating HTTP (`create`, `resume`) sends `WRITE_INTENT` from config (default `X-Jarvis-Board: 1`). Do not weaken `Host`/`Origin` checks and do not put install-specific hosts in config.

## Local manager mapping

Local mode keeps ledger `assigned: true` + pause `actions`, pipeline chat, and workflow approvals. SDK mode never calls `/api/pipeline`.

## Integrator swap

1. Edit [`../ui/config.js`](../ui/config.js): `SOURCE_MODE`, `SDK_PATHS`, `BOARD_PATHS`, `WRITE_INTENT`.
2. Serve those relative paths under the shell origin.
3. Leave `board.js` / `chat.js` / CSS alone aside from the shared preview marker.
