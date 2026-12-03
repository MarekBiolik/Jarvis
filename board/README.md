# Jarvis Second Brain

Local Canvas 2D map of **skills and rules only** — how many you have and where they live.

## Settings (outside the repo)

User paths are **not** committed. One-time config:

```powershell
npm run setup
```

Creates `%USERPROFILE%\.jarvis\sources.json` (Unix: `~/.jarvis/sources.json`) from [`sources.template.json`](sources.template.json). Override path with env `JARVIS_SOURCES`.

Edit that file to add projects, then rebuild:

```json
{
  "id": "gymmanager",
  "label": "GymManager",
  "path": "E:/Work/GymManager",
  "color": "#ff6a2b",
  "implement": true,
  "baseBranch": "main"
}
```

`implement: false` keeps the project on the skill map only (Jarvis uses this until a separate release track). The manager loads implementable projects from this same file — no checkout list in `manager/repos.json`.

Repo keeps only the template + [`demo/data.js`](demo/data.js). Generated `data.js` / `usage.json` stay gitignored. Without a local `data.js`, the UI falls back to the demo brain.

## Run

```powershell
npm run open
```

`npm run open` refreshes transcript usage, rebuilds `data.js`, then opens the board. First build auto-runs setup if settings are missing.

Rebuild graph only:

```powershell
npm run build
```

Usage snapshot only:

```powershell
npm run usage
```

From repo root in PowerShell (no `&&`):

```powershell
cd board; npm run setup; npm run open
```

See [`TODO.md`](TODO.md) for the planned live hook tracker.

## Attribution

Renderer, layouts and physics come from [AbdulDevHub/Claude-Code-Second-Brain](https://github.com/AbdulDevHub/Claude-Code-Second-Brain) (MIT). See [`NOTICE`](NOTICE) and [`LICENSE`](LICENSE).
