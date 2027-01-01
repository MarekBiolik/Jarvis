# Hosting the Jarvis shell

Integrators ship the **shell** product (static assets only) and implement the HTTP/WebSocket API defined in this directory. The shell never embeds your backend URL; everything is same-origin.

## Build from a pinned commit

1. Choose a **pinned SHA** from the Jarvis repo (record it in your deployment manifest).
2. Build static assets from that tree:

   ```bash
   git checkout <pinned-sha>
   # Produce shell/dist (your pipeline may copy shell/ → dist or run a bundler)
   ```

3. Deploy **`shell/dist`** as the site document root.

Do not serve a moving `main` tip in production without re-running contract checks when you upgrade.

## Same-origin layout

The browser must load UI, config, and API from **one origin** (scheme + host + port):

| Path | Served by |
| --- | --- |
| `/` | `shell/dist` (`index.html`, JS, CSS) |
| `/orbit/` | `shell/dist/orbit` (static Orbit map UI) |
| `/shell-config.json` | Host (runtime flags, paths, write header) |
| `/api/*` | Host (board, chat, sessions, workbench, settings, orbit) |

Example local origin: `http://127.0.0.1:8080` — static files and `/api/board` must both answer on that host.

Relative paths in `shell-config.json` → `paths` are resolved against the page origin. Do not point the shell at another domain for API calls.

## Host and Origin

Mutating routes (`POST` session create/resume, board card actions) must enforce:

- `Host` matches the intended deployment host (reject unknown virtual hosts).
- `Origin` (when present on CORS-qualified requests) matches the shell origin.
- Do **not** weaken these checks to ease local dev; use the same host in dev (`127.0.0.1`) instead of `*` wildcards.

## Write intent header

Session and board writes require an explicit header configured in `/shell-config.json`:

```json
{
  "writeIntent": {
    "name": "X-Board-Intent",
    "value": "1"
  }
}
```

Requests without the correct name/value pair are rejected before body handling. The shell sends this header on mutating HTTP only.
Hosts using a different chat write guard may supply `chatWriteIntent` with the
same `{name, value}` shape; when absent, chat uses `writeIntent`. Board and
settings continue to use `writeIntent`.

## Read-only profile

Serve [`examples/shell-config.read-only.json`](examples/shell-config.read-only.json) (or equivalent) when the host is preview-only:

- `readOnly: true` — UI hides/disables write actions; chat socket stays read-only. Notices still render (writes disabled).
- By default, Mine-phase cards with `assigned: null` (unverified) or `retained: true` appear in the Preview lane (no write actions). Retained and unverified stay visually distinct; neither gains writes by being rendered.
- Watch-phase cards (`analysis` / `review`) may still expose host-authorized actions without becoming Mine.
- `workflow.create` / `workflow.resume` should be `false` on target payloads for preview cards.

Optional: `allowSettingsWrite: true` is the only way Settings may write while `readOnly` is on. It does not unlock Board, Chat, or WebSocket writes.

Operational hosts may opt into `features.previewInMine: true` to place retained
and assignment-unverified cards in Mine. Their assignment indicators remain
visible, and the shell exposes only actions and chat capabilities explicitly
authorized by the host. Read-only and stale protections still apply.

## Board actions (additive)

Host-declared controls; the shell never invents actions from `auto_dispatch` and does not special-case action ids. The card switch reflects the exact host-declared toggle `state` for that opaque key (not HOLD text, label wording, or global dispatch).

| Method | Path | Notes |
| --- | --- | --- |
| `POST` | `/api/board/cards/:cardKey/actions/:actionId` | Card actions. Body may be `{}`, toggle `{ state }`, form fields, optional `requestId`, or preview `{ stage: "preview" }` / `{ stage: "execute", token }`. Success may include optional same-origin `chatUrl`. |
| `POST` | `/api/board/notices/:noticeId/actions/:actionId` | Notice row actions from `notices[]` on the board document (dispatch/intake/scan status + resume/scan-now as ordinary actions). |
| `POST` | `/api/board/actions/:actionId` | Board-level forms from `boardActions[]` (`fields[]`). May respond `422` with `error.fields`. |

Card action shape: `id`, `label`, `enabled`, `reason`, `kind` (`button` \| `toggle` with `state`), optional `confirm`, `flow: "preview"`, `fields[]` (`text` \| `select` \| `textarea` with optional `value`), and `requiresRequestId`. Without `previewInMine`, preview cards do not advertise writes; stale snapshots and `readOnly` hosts never advertise current write actions. See `examples/board-writable.ok.json`.

Board-level actions may set optional `column` to a Watch id (`analysis` \| `review`); the shell then mounts Add / Another inside that column instead of a top bar. Field objects may set optional `when: { <siblingName>: "<value>" }` so the form only shows and requires those fields for the selected input mode (e.g. Review: URL vs repo + PR #; Analysis/Jira: URL vs issue number). Shared fields such as an extra prompt omit `when`.

Optional card fields (additive): `prState`, `prGate` (`kind` `ready`\|`merge`\|`checks`, `status` `pass`\|`fail`\|`unknown`, optional `reasons`/`checkedAt`/`stale`), `chatUrl` (same-origin path only), `sessionHealth` (`offline`\|`unknown`). A passing `prGate.kind` of `checks` is labeled `PR checks passed`. The shell does not derive PR gate verdicts from phase, provider names, or PR URL. When built-in chat is enabled, a same-origin `/chat?key=…` handoff opens that key in the shell. Otherwise a valid `chatUrl` is opened as provided; built-in chat is used as a fallback only when enabled.

`recoveryAttention` optionally lists `{id, reason}` for conversations requiring review. Hosts should exclude ordinary live waiting sessions and preserve unresolved questions and uncertain delivery. `chatUrl` identifies the owning card when several cards share a conversation.

Optional board `reconciliation` `{items, recent, tasks?, error?}` lists task-level conversations that compare Jira, Brain, and PRs with the board. Omit the object when the host does not run reconciliation. `items` need attention (`state` `running` | `decision` | `data` | `error`) and the shell shows them in a strip under the Mine heading. `recent` are finished checks (`state` null, `outcome` `in-sync` | `applied`) and appear under Recent checks in the Mine Reconciliation menu. Each item has `task`, `key` (chat target of the task-level conversation), `state`, `reason`, and optional `chatUrl` (same-origin path only), `session`, `trigger`, `startedAt`, `finishedAt`, and `question`. `tasks` lists Jira keys the host accepts for a new check. `error` is an optional host message shown in the menu. A board-level action with id `reconcile` and a `task` field starts a check; Check again POSTs that action with the item's `task`. The shell uses English labels for states and outcomes; a host may still supply its own `action.label`. Read-only hosts may still publish `reconciliation` for display and must reject writes.

## Integrated chat

The host declares `workflow.create` and `workflow.resume` in the chat target
when the corresponding explicit actions are permitted. SDK sessions use the
configured `paths.history` and `paths.ws` paths and are fenced by session generation.
For legacy sessions the optional `paths.legacyWs` path supplies live events;
legacy history is limited to the bridge's recent events. The optional
`paths.recovery` path accepts recovery answers for the current host question.
Chat create, resume and recovery POSTs use `chatWriteIntent` when supplied.
SDK resume sends `{key, session, generation, requestId}` to `paths.resume` and
reopens the same saved conversation. Legacy resume uses optional `paths.legacyResume`
(falling back to `paths.resume` when omitted).
An unavailable SDK host should return `503` with the shared error envelope and
code `session_host_offline`, not relabel a registered SDK session as legacy.
Opening a card never creates or resumes a session automatically.

## Sessions, Settings, Orbit

Temporary optional automation settings: set `features.automation` only when the
host implements `GET /api/automation` and `POST /api/automation`. The GET result
contains `dispatch`, `intake`, and `pr` objects with boolean `available` and
`paused` and optional `error`; `dispatch` additionally has `dailyCap` and
`dailyCount`. POST accepts exactly one of `{operation:"dailyCap", value:<positive
integer>}`, `{operation:"dispatch"|"intake"|"pr", enabled:<boolean>}`, or a
manual run `{operation:"intake"|"pr", run:true}` (`dispatch` has no manual run).
The host validates availability, origin and write intent and returns the usual
error envelope on failure. `pr` controls the shared PR/discovery schedule.
Read-only hosts must reject writes. The shell drafts enabled/dailyCap edits in
Run Settings and POSTs changes on in-app dismissal, including when switching
to Orbit. A failed save retains the draft. Reopening displays cached values
while refreshing them without replacing local edits. Manual `run:true` stays
immediate. This is a draft integration surface, not a replacement for host-side
automation policy.

Hosts that also advertise `features.automationScanStart` accept
`{operation:"intake"|"pr", run:true, trackStart:true}` and return `202` with
`{ok:true, scanId:<string>}`. `GET /api/automation?scan=<scanId>` returns
`{state:"queued"|"started"}`. `started` means every worker requested by that
call has entered its manual cycle, not that it has finished or found results.
Unknown or expired IDs return `404`; a failed or partially rejected enqueue
must not return a success receipt. Old requests and hosts stay supported.

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/sessions` | Host-owned AI credits; UI formats `null` as `—` and never invents a sum of zero. Optional additive fields: `repository`, `calls`, association `project`/`subtask`, and `cache.read`/`cache.write` `{ value, partial }` (see `schemas/sessions.schema.json`). Existing hosts may omit them; the UI shows `—` / Unknown. Do not bump contractVersion. |
| `GET` | `/api/sessions?scope=tracked\|other` | Hosts that list `scopes` in Sessions support scoped reads; `scope` echoes the returned group. Default and `tracked` are the existing Sessions list. `other` contains only local Copilot sessions without an explicit Jarvis or Brain link, with no task associations and no more fields than tracked sessions. The groups never overlap, and `other` never affects Board, Workbench or tracked totals. Unknown or unsupported scopes return `400`. Hosts without `scopes` show a single list. |
| `POST` | `/api/analytics/collect` | Hosts that return `collectedAt` in Sessions support manual local analytics collection. Requires same-origin and Board write intent. Errors use the common error envelope. Read-only hosts omit `collectedAt` and reject writes. |
| `GET` | `/api/workbench` | Read-only project → task → subtask snapshot (checkouts, labs, recorded sessions, scratch branches, orphan candidates, unattributed labs). Enable only with `features.workbench`. Null scalars and failed probes render as Unknown; null collections are Unknown, distinct from `[]`. Orphan candidates are observations, not cleanup targets. Session status is recorded state; optional `lastModifiedAt` sorts the collapsed session list. Warnings are `{ source, message }`. See `schemas/workbench.schema.json`. Do not bump contractVersion. |
| `GET`/`PUT` | `/api/settings` | `skills` / `projects` as `{ id, label, path, color }`; `422` may include `error.fields` |
| `GET` | `/api/orbit` | Map payload for the Orbit iframe; failures must not silently fall back to a local fixture |

Offline scan helper: `npm run orbit-scan -- --sources <sources.json> --out <dir>`.

Skill discovery (offline scanner): a `skills` source path may be a flat pack (`*/SKILL.md`) and/or contain `.github/skills` / `.cursor/skills`. Projects discover their own `.github/skills` and `.cursor/skills`. Node ids stay unique across sources (`skill:<source>/<layout>/<name>`). Optional node fields `desc`, `body`, `file`, `project`, `size`, `color` (legacy `tint`), and `mtime` (SKILL.md modification time in Unix epoch milliseconds) feed the existing Orbit sheet. Project nodes use public type `project` and sit on structure edges from `core`; project skills link from their repository node, global skills from `core`. A project edge is enough for the UI to inherit repository color when a skill omits `color`. Do not invent dates when `mtime` is absent.

For `stats.usage.source: "copilot"`, optional skill `usageCount` counts recorded
invocations and `lastUsedAt` is the latest observed invocation in Unix epoch
milliseconds. Both may be incomplete when historical sources are unavailable;
zero or absent dates mean no observation, not proof of no use. Hosts may expose
collection errors in `stats.usageErrors` as an array of strings.

## Optional features (flags)

`shell-config.json` → `features` toggles top-level shell areas. Omit or set `false` to hide a surface:

| Flag | Surface |
| --- | --- |
| `board` | LED board |
| `chat` | Run chat |
| `sessions` | Session list |
| `workbench` | Read-only Workbench snapshot |
| `settings` | Run settings |
| `orbit` | Orbit map link/embed |
| `automation` | Draft operational settings in the Run settings panel |
| `automationScanStart` | Manual scan receipt (`202 {scanId}`) and `GET /api/automation?scan=` polling |

Only enable flags your backend implements; the shell does not call disabled areas.

## Contract validation

Two modes (GET / file checks only — never POST, WebSocket, or another origin):

```bash
# Saved examples under contracts/examples/ (writes, 422, WS frames)
npm run contract:check

# Live GET probe against a loopback host, then the same example check
npm run contract:check -- --base http://127.0.0.1:PORT
```

The GET probe covers `/shell-config.json` and enabled feature routes. It does not prove writes, WebSocket frames, or `--live-chat`. Those shapes are checked only as saved examples (e.g. `board-action.post.json`, `settings.422.json`, `chat-ws-*.json`).

Fix any drift between your live `/api` responses and the schemas before cutover.

## Contract version

`/shell-config.json` must include `"contractVersion": 1`. The shell refuses other versions. See [`CHANGELOG.md`](CHANGELOG.md) when v2 ships.