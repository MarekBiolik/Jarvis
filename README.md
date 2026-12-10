# Jarvis shell

Standalone UI product: Board, Chat, Sessions, Workbench, Settings, and Orbit. Hosts plug in through a versioned HTTP/WS contract and serve the same `shell/dist` build — no front-end edits and no copying UI into the host repo.

## Quick start

```powershell
npm run build
npm run demo -- --port 5212
```

Open `http://127.0.0.1:5212`. Demo listens on loopback only, uses fictional fixtures, and does not call production services.

Use `npm run demo -- --port 5212 --writable` to preview the Board's host-declared
controls. Cards keep the same width: the agent display has its own row, with
the switch and PR gate below it and any other actions on a wrapping row.

Second local host (same build, different board payload):

```powershell
npm run demo:second-host
npm run contract:check -- --base http://127.0.0.1:5213
```

## Layout

| Path | Role |
| --- | --- |
| `shell/` | Static front (source). Build output: `shell/dist` + `shell-manifest.json` |
| `contracts/` | Schemas, examples, `HOST.md`, changelog |
| `demo/` | Contract demo host |
| `tools/orbit/` | Offline `orbit-scan` CLI |

Legacy task-manager backend is archived at tag `legacy-manager` and is not required to run the shell.

## Contract

See [`contracts/HOST.md`](contracts/HOST.md) and [`contracts/CHANGELOG.md`](contracts/CHANGELOG.md). Runtime config is `GET /shell-config.json` (`contractVersion: 1`).
