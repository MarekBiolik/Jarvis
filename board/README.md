# Jarvis Second Brain

Local Canvas 2D map of **skills and rules only** — how many you have and where they live.

## Run

```powershell
npm run open
```

`npm run open` refreshes transcript usage, rebuilds `data.js`, then opens the board. Skills deck shows uses / last used.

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
cd board; npm run open
```

See [`TODO.md`](TODO.md) for the planned live hook tracker.

Add another project in [`sources.json`](sources.json).

## Attribution

Renderer, layouts and physics come from [AbdulDevHub/Claude-Code-Second-Brain](https://github.com/AbdulDevHub/Claude-Code-Second-Brain) (MIT). See [`NOTICE`](NOTICE) and [`LICENSE`](LICENSE).
