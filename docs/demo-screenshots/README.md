# Demo screenshots

Captured from `npm run demo` on loopback with fictional fixtures only
(`PROJ-123`, `proj-a`, `repo-a`, `brain`, `/tmp/example-*`).

| File | View | Theme |
| --- | --- | --- |
| `board-dark.png` / `board-light.png` | Board (default read-only) | dark / light |
| `board-actions-dark.png` / `board-actions-light.png` | Board with actions (`npm run demo -- --writable`) | dark / light |
| `chat-dark.png` / `chat-light.png` | Chat archive | dark / light |
| `sessions-dark.png` / `sessions-light.png` | Sessions + credits | dark / light |
| `settings-dark.png` / `settings-light.png` | Settings overlay | dark / light |
| `orbit-dark.png` / `orbit-light.png` | Orbit map | dark / light |

Light theme uses `html[data-theme="light"]` (shell chrome tokens). Orbit iframe
keeps its own dark map canvas.

Writable board shots show a Mine-lane toggle, confirm button, preview→execute
control, a notice with Ack, and an Add watch board form — all on fictional
`PROJ-123` / `proj-a` / `repo-a` fixtures. Default demo stays `readOnly: true`.

## Checked in this slice

- Cold Start does not call `/api/pipeline`; task count comes from Board cards.
- Orbit iframe loads only when `features.orbit` is true.
- `npm run contract:check` (examples) and GET probe against demo.

## Not covered by GET `contract:check`

- Board action POST and session create/resume (examples only).
- Settings `422` with `error.fields` (example only).
- WebSocket frames (examples only).
- Demo `--live-chat` (refused without host isolation beyond `--workdir`).
