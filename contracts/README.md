# Jarvis shell contract (v1)

Normative schemas and examples for hosting the **shell** static UI (`shell/dist`) against your own `/api` on the **same origin**.

| Artifact | Purpose |
| --- | --- |
| [`HOST.md`](HOST.md) | Build pin, static + API layout, security, read-only profile |
| [`CHANGELOG.md`](CHANGELOG.md) | Version history keyed by `contractVersion` |
| [`schemas/shell-config.schema.json`](schemas/shell-config.schema.json) | `/shell-config.json` consumed at shell load |
| [`schemas/board.schema.json`](schemas/board.schema.json) | `GET /api/board` success body |
| [`schemas/error.schema.json`](schemas/error.schema.json) | HTTP error bodies |
| [`schemas/chat-target.schema.json`](schemas/chat-target.schema.json) | `GET /api/chat/target` |
| [`schemas/chat-history.schema.json`](schemas/chat-history.schema.json) | `GET /api/chat/history` |
| [`schemas/chat-event-envelope.schema.json`](schemas/chat-event-envelope.schema.json) | Shared event shape + WebSocket frames |
| [`schemas/sessions.schema.json`](schemas/sessions.schema.json) | `GET /api/sessions` |
| [`schemas/workbench.schema.json`](schemas/workbench.schema.json) | `GET /api/workbench` |
| [`schemas/settings.schema.json`](schemas/settings.schema.json) | `GET/PUT /api/settings` |
| [`schemas/orbit.schema.json`](schemas/orbit.schema.json) | `GET /api/orbit` |
| [`schemas/board-action-body.schema.json`](schemas/board-action-body.schema.json) | Board action POST body |
| [`schemas/chat-session-write.schema.json`](schemas/chat-session-write.schema.json) | Session create/resume POST body |

## Examples

| File | Validates against |
| --- | --- |
| [`examples/shell-config.read-only.json`](examples/shell-config.read-only.json) | `shell-config` |
| [`examples/board.ok.json`](examples/board.ok.json) | `board` |
| [`examples/board.error.json`](examples/board.error.json) | `error` |
| [`examples/board-action.post.json`](examples/board-action.post.json) | `board-action-body` |
| [`examples/chat-target.ok.json`](examples/chat-target.ok.json) | `chat-target` |
| [`examples/chat-history.ok.json`](examples/chat-history.ok.json) | `chat-history` |
| [`examples/chat-session-create.post.json`](examples/chat-session-create.post.json) | `chat-session-write` |
| [`examples/chat-session-resume.post.json`](examples/chat-session-resume.post.json) | `chat-session-write` |
| [`examples/chat-ws-ready.json`](examples/chat-ws-ready.json) | `chat-event-envelope` (server → client) |
| [`examples/chat-ws-snapshot.json`](examples/chat-ws-snapshot.json) | `chat-event-envelope` (server → client) |
| [`examples/sessions.ok.json`](examples/sessions.ok.json) | `sessions` |
| [`examples/workbench.ok.json`](examples/workbench.ok.json) | `workbench` |
| [`examples/settings.ok.json`](examples/settings.ok.json) | `settings` |
| [`examples/settings.422.json`](examples/settings.422.json) | `error` (with `fields`) |
| [`examples/orbit.ok.json`](examples/orbit.ok.json) | `orbit` |

Shell source implements contract **1** (`shell/config.js` → `SUPPORTED_CONTRACT_VERSION`).