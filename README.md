# Jarvis

Local second-brain board for Cursor skills, project rules and selected workspaces, plus a task manager backend for Jira-assigned work.

## Task manager (backend)

Phase machine under [`manager/`](manager/): open → implement → verify → maintain. Tick/webhook without a model; sessions only when there is work. Jira/Bitbucket are mocks for now. See [`manager/README.md`](manager/README.md).

```powershell
cd manager
npm test
npm run mock:assign -- PROJ-1
npm run serve    # http://127.0.0.1:5211 chat pipeline from ledger; /orbit/ skill map
```

Pipeline chat reads the ledger (`GET /api/pipeline`). Fixtures are the default; optional live GitHub/Bitbucket Cloud and Jira Cloud/GitHub Issues via `repos.json` + env tokens. Simulation controls (or `/api/mock/...`) flip fixture CI and comments. Set `CURSOR_API_KEY` for live Cursor sessions.

## Second Brain board

Interactive map inspired by Rubric-style “second brain” demos. Visual engine adapted from [Claude-Code-Second-Brain](https://github.com/AbdulDevHub/Claude-Code-Second-Brain) (MIT).

```bash
cd board
npm run open    # scan sources.json → data.js, then open in the browser
npm run build   # scan only
```

The map shows **skills and rules only**. Each wedge on the outer ring is an **app/where** with its own color (UltronSkills, GymManager, Budget, Testownik…).

Edit `board/sources.json` to add paths and colors. `board/data.js` is generated locally and git-ignored.
