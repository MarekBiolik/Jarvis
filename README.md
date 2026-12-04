# Jarvis

Local second-brain board for Cursor skills, project rules and selected workspaces, plus a task manager backend for Jira-assigned work.

## Task manager (backend)

Phase machine under [`manager/`](manager/): open → implement → verify → maintain. Tick/webhook without a model; sessions only when there is work. Jira/Bitbucket are mocks for now. See [`manager/README.md`](manager/README.md).

```powershell
cd manager
npm test
npm run mock:assign -- PROJ-1
npm run serve           # http://127.0.0.1:5211 shell: Run | Orbit
npm run serve:fixture   # http://127.0.0.1:5212 board/chat contract preview
```

Pipeline chat reads the ledger (`GET /api/pipeline`); the LED board reads `GET /api/subtasks`. Both go through swappable UI clients in `manager/ui/config.js` (`local` or `sdk`) — see [`manager/docs/board-chat-contract.md`](manager/docs/board-chat-contract.md). Fixtures are the default; optional live GitHub/Bitbucket Cloud and Jira Cloud/GitHub Issues via `repos.json` + env tokens. Simulation controls (or `/api/mock/...`) flip fixture CI and comments. Set `CURSOR_API_KEY` for live Cursor sessions.

## Second Brain board

Interactive map inspired by Rubric-style “second brain” demos. Visual engine adapted from [Claude-Code-Second-Brain](https://github.com/AbdulDevHub/Claude-Code-Second-Brain) (MIT).

```powershell
cd board
npm run setup   # once → %USERPROFILE%\.jarvis\sources.json
npm run open    # scan settings → data.js, then open in the browser
npm run build   # scan only
```

The map shows **skills and rules only**. Each wedge is an **app/where** with its own color. Paths live in local settings (not the repo); the repo only has `sources.template.json` + demo. `board/data.js` is generated locally and git-ignored.
