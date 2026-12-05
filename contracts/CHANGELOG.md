# Contract changelog

## 1 (initial)

- **contractVersion** `1` — first published shell host contract.
- Runtime config at `/shell-config.json` (see `schemas/shell-config.schema.json`).
- Board read model: `GET /api/board` → columns, cards, `generatedAt` (see `schemas/board.schema.json`).
- Shared error envelope: `{ error: { code, message } }` (see `schemas/error.schema.json`).
- SDK chat seam: target, history, WebSocket envelopes (see `schemas/chat-*.schema.json`).
- Sessions ledger: `GET /api/sessions` (see `schemas/sessions.schema.json`).
- Settings: `GET/PUT /api/settings` (see `schemas/settings.schema.json`); writes need intent header and are blocked under `readOnly` unless `allowSettingsWrite: true`.
- Orbit map: `GET /api/orbit` (see `schemas/orbit.schema.json`); offline scan via `tools/orbit/orbit-scan.mjs`.
- Examples under `examples/` are fictional fixtures only (`PROJ-123`, `proj-a`, `repo-a`, etc.).