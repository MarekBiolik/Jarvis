# Jarvis Task Manager (backend)

Local phase machine for tracker-assigned work (fixture by default; optional Jira Cloud and/or GitHub Issues). Code hosts default to a fixture; optional GitHub and/or Bitbucket Cloud via `repos.json`. No model in the tick loop — sessions start only when there is real work.

## Phases

1. **open** — analyze → `plan.json` or clarify (+ approved Jira comment)
2. **implement** — one session per plan subtask (or a single `all` session) on `jarvis/<KEY>/<subtask>` → draft PRs (no reviewers). Usage attributes tokens to that subtask.
3. **verify** — self-review / CI; ready-for-review needs approval
4. **maintain** — rebase & CI fixes freely; comment replies & merge need approval
5. **merged** — all PRs merged; terminal phase (formerly called `done`)

External writes (Jira comments, PR replies, mark ready, merge) go through `pendingApprovals`.

Verify/Maintain wait for terminal CI before addressing review comments. Red CI / rebase runs immediately the other way.

## Run

```powershell
cd manager
npm test
npm run mock:assign -- PROJ-1
npm run tick
npm run serve   # http://127.0.0.1:5211  shell: Run (board · chat · sessions) | Orbit (map · usage)
npm run serve:fixture   # http://127.0.0.1:5212  same shell, fixture board/chat only
```

Useful endpoints: `GET /api/pipeline` (queue / local chat), `GET /api/subtasks` (board), `GET /api/board`, `GET /api/usage`, `GET /api/usage/:key`, `POST /api/intake`, `POST /api/tick`, `POST /api/approvals/:key/:id/accept`, `POST /api/tasks/:key/message`.

Chat is a thin session seam: a message resumes the latest agent when one exists, otherwise it stores a follow-up and the next tick continues the current phase. The shared Run chat view talks only to a board client and a chat client; Simulation stays behind Debug for the local adapter.

### Swap board / chat source (integrator)

Views and CSS stay untouched. Change only [`ui/config.js`](ui/config.js):

1. Set `SOURCE_MODE` to `"local"` (default manager ledger) or `"sdk"` (session SDK contract).
2. Point `BOARD_PATHS` / `SDK_PATHS` at same-origin routes under the shell origin (HTTP target/history/create/resume and WS `session-ws`).
3. Set `WRITE_INTENT` to `{ name: "X-Jarvis-Board", value: "1" }` (or the header your gateway expects) for create/resume writes. Do not relax `Host`/`Origin` and do not put machine-specific hosts here.
4. Match [`docs/board-chat-contract.md`](docs/board-chat-contract.md).

`npm run serve:fixture` serves the same UI on **127.0.0.1:5212** with an in-memory SDK fixture (no tick, no tracker/PR scans, no live agents). It overrides `/config.js` to `SOURCE_MODE = "sdk"` and the `X-Jarvis-Board` write header. Fixture board cards use unchecked assignment (`assigned: null`) and a `retained` card in real Mine phases under a read-only Preview lane. Headless check: `npm run smoke:fixture`. Manual checklist: [`docs/fixture-browser-verify.md`](docs/fixture-browser-verify.md). Real assigned-board reads that skip tracker ownership are out of scope here.

Mock helpers (fixtures only): `POST /api/mock/prs/:id/ci`, `.../comment`, `.../behind`, `.../approved`, `POST /api/mock/issues/:key/comment`.

Without live scans, fixtures under `fixtures/` drive the machine (Simulation UI). In Run settings, **Scans → Task** (Jira + GitHub Issues) and **PR** (GitHub + Bitbucket PRs) map to `issueTrackers` / `codeHosts` in `~/.jarvis/sources.json` (`integrations.task` / `integrations.pr`). Provide env tokens for live Cloud APIs (`GITHUB_TOKEN`, `BITBUCKET_TOKEN`, `JIRA_BASE_URL` + `JIRA_EMAIL` + `JIRA_API_TOKEN`). GitHub Issues also needs `defaults.githubIssues` in `repos.json` (`{ owner, repo }` or `{ repoId }`). Implementable repos come from `projects` with `implement: true` in sources (Run icon on a project) — `repos.json` keeps machine defaults only (`tickMinutes`, `branchPrefix`, session). Branches are ledger records with planned worktree paths; sessions still use scratch until live git is wired. Set `CURSOR_API_KEY` for live Cursor sessions; without it, tick records a deferred launch. `npm run serve` ticks on `defaults.tickMinutes`.

## Usage

Live sessions write `tasks/<KEY>/usage.json` (token counts per phase/session/model). Compare flows by tokens. Cost stays in the provider unit and is never mixed across providers:

- **Cursor** — cents (`chargedCents`, often `0` on included plan usage); may land on a later tick after billing catches up.
- **Copilot** — AI credits from `totalNanoAiu / 1e9` (1 credit = $0.01), filled from `session.usage.getMetrics` after turn idle. Per-call `assistant.usage` events carry models (including sub-agents); the event `cost` field is a premium multiplier, not credits.

Pipeline cards expose a usage summary; `GET /api/usage/:key` returns the full rollup.

### Session provider

In `repos.json`:

```json
"defaults": {
  "session": { "provider": "cursor", "model": "composer-2.5" }
}
```

Set `"provider": "copilot"` and a Copilot model id (e.g. `"gpt-5.4"`) to launch phase sessions via `@microsoft/copilot-sdk`. Copilot auth: `COPILOT_GITHUB_TOKEN` / `GITHUB_TOKEN`, or `COPILOT_USE_LOGGED_IN=1` for the signed-in CLI user. Without auth (or without `CURSOR_API_KEY` for Cursor), tick records a deferred launch and spends no tokens.
