# Board & chat client contract

Views (`board.js`, `chat.js`) never call backend URLs. They consume clients created by [`../ui/config.js`](../ui/config.js).

## Identifiers

| Id | Meaning |
| --- | --- |
| `card.key` | Opaque stable board card id. Used for selection, chat targeting, and card actions. Never parse it. |
| `task` | Parent ticket id for display (e.g. `PROJ-123`). Several cards may share one task. |
| `sessionId` | Chat session id resolved by the chat client from `card.key`. |
| `requestId` | Pending decision id. Every decision response must include `sessionId` + `requestId`. |

## Board document

`GET` board path (local: `/api/subtasks`) returns:

```json
{
  "columns": [
    { "id": "open", "label": "OPEN" },
    { "id": "implement", "label": "IMPLEMENT" },
    { "id": "verification", "label": "VERIFY" },
    { "id": "pr-maintain", "label": "MAINTAIN" },
    { "id": "merged", "label": "MERGED" }
  ],
  "cards": [
    {
      "key": "card-proj-123-a",
      "task": "PROJ-123",
      "title": "Export history CSV",
      "subtask": "api",
      "phase": "implement",
      "project": "proj-a",
      "repository": "repo-a",
      "jira_url": "https://example.test/browse/PROJ-123",
      "pr": null,
      "activity": { "state": "waiting", "since": "2026-02-01T10:00:00.000Z", "reason": "Needs input" },
      "sessions": [{ "id": "sess-a", "provider": "cursor" }],
      "kind": "other",
      "task_subtask_count": 2,
      "actions": [
        { "id": "pause", "label": "Pause", "enabled": true, "holdNext": false }
      ],
      "updatedAt": "2026-02-01T10:00:00.000Z"
    }
  ],
  "generatedAt": "2026-02-01T10:00:00.000Z"
}
```

Optional card fields: `jira_url`, `pr`, `activity.reason`, `sessions`, `kind`, `actions`, `hold`, `auto_dispatch` (local adapter only — used to invent a pause action when `actions` is omitted).

Phase aliases (`verify` → `verification`, `maintain` → `pr-maintain`) are normalized in the client adapter, not in the view.

### Actions

- Send an action only to the card’s source via `boardClient.runAction(cardKey, actionId)`.
- Missing action → hide control.
- `enabled: false` → disable with `reason`.
- Unsupported action → no write; return `{ ok: false, wrote: false }`.

### Errors

```json
{ "error": { "code": "board_unavailable", "message": "Board source failed" } }
```

A failed board fetch must surface as an error state. It must never be coerced into `{ cards: [] }`.

## Chat operations

All paths are relative to the shell origin.

| Operation | HTTP | Notes |
| --- | --- | --- |
| Read target | `GET /api/chat/target?cardKey=` | Returns target metadata, session stub, decisions, capabilities |
| Read history | `GET /api/chat/history?cardKey=&cursor=` | Page of messages; `olderCursor` when more exist |
| Send message | `POST /api/chat/message` | `{ cardKey, sessionId, text }` |
| Respond to decision | `POST /api/chat/decide` | `{ cardKey, sessionId, requestId, accept, text?, choice?, fields? }` |
| Create session | `POST /api/chat/sessions` | `{ cardKey }` — only on user action |
| Resume session | `POST /api/chat/sessions/resume` | `{ cardKey, sessionId }` — only on user action |

### WebSocket `/api/chat/ws?cardKey=`

Events:

- `ready` — connection accepted
- `snapshot` — session state migration (`session`, `messages`, `decisions`, `capabilities`)
- `transcript.append` — full message
- `transcript.stream` / `transcript.stream_end` — token streaming
- `decision` / `decision.resolved`
- `error` — `{ code, message }`

After card/session change, clients bump a generation token and ignore late events from the previous connection.

### Decision kinds

`workflow_approval`, `tool_consent`, `agent_question`, `form`, `plan`.

Workflow approval is distinct from tool consent. A failed decide leaves the card open and keeps `requestId` focused.

## Local manager mapping

Default `SOURCE_MODE = "local"` maps to existing routes only:

- Board: `GET /api/subtasks`
- Pause: `POST /api/tasks/:task/hold`
- Chat transcript / approvals: `GET /api/pipeline`
- Message: `POST /api/tasks/:task/message`
- Workflow accept/reject: `POST /api/approvals/:task/:id/accept|reject`

Local mode does not fake streaming, tool consent, forms, or plan cards. Those appear on the fixture HTTP source through the same view.
