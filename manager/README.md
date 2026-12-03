# Jarvis Task Manager (backend)

Local phase machine for tracker-assigned work (fixture by default; optional Jira Cloud and/or GitHub Issues). Code hosts default to a fixture; optional GitHub and/or Bitbucket Cloud via `repos.json`. No model in the tick loop — sessions start only when there is real work.

## Phases

1. **open** — analyze → `plan.json` or clarify (+ approved Jira comment)
2. **implement** — code/tests on `jarvis/<KEY>/<subtask>` → draft PRs (no reviewers)
3. **verify** — self-review / CI; ready-for-review needs approval
4. **maintain** — rebase & CI fixes freely; comment replies & merge need approval

External writes (Jira comments, PR replies, mark ready, merge) go through `pendingApprovals`.

Verify/Maintain wait for terminal CI before addressing review comments. Red CI / rebase runs immediately the other way.

## Run

```powershell
cd manager
npm test
npm run mock:assign -- PROJ-1
npm run tick
npm run serve   # http://127.0.0.1:5211  pipeline; /orbit/ is the skill map
```

Useful endpoints: `GET /api/pipeline` (chat UI), `GET /api/board`, `GET /api/usage`, `GET /api/usage/:key`, `POST /api/intake`, `POST /api/tick`, `POST /api/approvals/:key/:id/accept`, `POST /api/tasks/:key/message`.

Mock helpers (fixtures only): `POST /api/mock/prs/:id/ci`, `.../comment`, `.../behind`, `.../approved`, `POST /api/mock/issues/:key/comment`.

Without `defaults.codeHosts` / `defaults.issueTrackers`, fixtures under `fixtures/` drive the machine (Simulation UI). To enable live Cloud APIs, set those lists in `repos.json` and provide env tokens (`GITHUB_TOKEN`, `BITBUCKET_TOKEN`, `JIRA_BASE_URL` + `JIRA_EMAIL` + `JIRA_API_TOKEN`). GitHub Issues also needs `defaults.githubIssues` (`{ owner, repo }` or `{ repoId }`). Branches are ledger records only — no local checkout. Set `CURSOR_API_KEY` to launch real local Cursor SDK sessions; without it, tick records a deferred launch and spends no tokens. `npm run serve` ticks on an interval from `repos.json` (`defaults.tickMinutes`).

## Usage

Live Cursor sessions write `tasks/<KEY>/usage.json` (token counts per phase/session/model). Compare flows by tokens; Cursor cost is stored in cents (`chargedCents`, often `0` on included plan usage) and may land on a later tick after billing catches up. Pipeline cards expose a usage summary; `GET /api/usage/:key` returns the full rollup.
