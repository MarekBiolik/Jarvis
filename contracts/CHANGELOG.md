# Contract changelog

## 1.x (additive, same contractVersion)

- Board card `prGate.kind` may be `checks` in addition to `ready` and `merge`.
  A passing checks gate is labeled `PR checks passed`.
- Optional board `reconciliation` `{items, recent, tasks?, error?}` lists
  task-level reconciliation conversations. The shell shows `items`
  (`running` | `decision` | `data` | `error`) in a strip under the Mine heading
  and `recent` (finished, `outcome` `in-sync` | `applied`) in the Mine
  "Reconciliation" menu. A host board action with id `reconcile` and a `task` field
  starts a check; items open their conversation through `chatUrl`.
- Optional Sessions `scope` / `scopes` (`tracked` | `other`) support a second
  read-only ledger group for local sessions without a Jarvis or Brain link.
  Unknown scopes return `400`. Hosts without `scopes` keep a single list.
- Optional Sessions `collectedAt` and `POST /api/analytics/collect` support
  manual local analytics collection (Board write intent). Read-only hosts omit
  `collectedAt` and reject the write.
- Orbit skills may include optional `usageCount` and `lastUsedAt`. When
  `stats.usage.source` is `copilot`, absent dates mean not observed (not never
  used); hosts may expose `stats.usageErrors` string arrays.
- SDK resume writes optionally carry `generation` and `requestId`; hosts use them
  for fencing and idempotency. Optional `paths.legacyResume` separates legacy resume
  from SDK resume. `session_host_offline` errors retain the saved conversation identity.
- Optional card `recoveryAttention` `[{id, reason}]` lists conversations requiring
  review (not ordinary live waiting).
- Optional `chatWriteIntent`, `paths.legacyWs`, and `paths.recovery` support hosts
  with separate chat write guards, legacy live sessions and recovery questions.
- Optional `features.previewInMine` puts retained and unverified cards in Mine
  and exposes their host-authorized controls.
- Optional `features.automation` enables draft `/api/automation` settings for a
  host-owned daily launch budget and paused/resumed schedules. The shell drafts
  enabled/dailyCap edits in Run settings and POSTs them on in-app dismissal,
  including when switching to Orbit. A failed save retains the draft. Reopening
  shows cached values and refreshes without replacing local edits. Manual run
  POSTs are allowed for `intake` and `pr` only (`{ operation, run: true }`).
- Optional `features.automationScanStart` enables a manual scan receipt and
  status polling. `started` confirms entry into the requested worker cycles,
  not scan completion.
- Board card `actions[]` may declare `kind` (`button` | `toggle`), `state` (toggles), optional `confirm`, `flow: "preview"` (preview → execute with token), optional `fields[]` (same as board actions, including `textarea` + initial `value`), and `requiresRequestId`. The shell does not interpret action ids; `pause` is an ordinary toggle. Toggle UI uses exact host `state` for the opaque key.
- Optional card fields: `prState`, `prGate` (`ready`|`merge`|`checks` × `pass`|`fail`|`unknown`, optional `reasons`/`checkedAt`/`stale`), `chatUrl` (same-origin path), `sessionHealth` (`offline`|`unknown`), `worktree`, `agent` (chat status bar).
- Chat target card may include the same optional `worktree` / `agent` labels for the session footer.
- Optional `notices[]` on `GET /api/board` with `POST /api/board/notices/:id/actions/:actionId`.
- Optional `boardActions[]` with `fields[]` (`text` | `select` | `textarea`) and `POST /api/board/actions/:actionId` (may return `422` with `error.fields`); optional `requiresRequestId`.
- Optional `boardActions[].column` binds an action to a Watch column (`analysis` | `review`) so the shell mounts Add / Another there. Optional `fields[].when` shows/requires a field only when sibling values match (e.g. URL vs Jira #, or URL vs repo + PR #).
- Optional shell-config paths: `noticeAction`, `boardFormAction`.
- Orbit nodes may include optional `desc`, `body`, `file`, `project`, `size`, `color` (legacy `tint`), and `mtime` (SKILL.md file mtime in Unix epoch ms) for the existing Orbit sheet. Skill ids stay unique across sources (`skill:<source>/<layout>/<name>`). Structure edges bind project skills to repository nodes; hosts may omit the new fields.
- Sessions ledger may include optional `repository`, `calls`, association `project`/`subtask`, and `cache.read`/`cache.write` `{ value, partial }`. Hosts may omit them; existing token fields stay for older consumers.
- Optional `features.workbench` enables read-only `GET /api/workbench` (projects → tasks → subtasks, checkouts, labs, recorded sessions, scratch branches, orphan candidates, unattributed labs). Warnings are `{ source, message }`. Null probes stay Unknown. Recorded sessions may include optional `lastModifiedAt`. Do not bump contractVersion.
- No `contractVersion` bump — hosts may omit the new fields.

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