# Jarvis shell

## Domain

See root `README.md`, `contracts/HOST.md`, and `contracts/CHANGELOG.md`.

## Workflow

- Build: `npm run build` → `shell/dist` + `shell-manifest.json`
- Demo: `npm run demo -- --port 5212`
- Contract probe (GET only): `npm run contract:check -- --base http://127.0.0.1:PORT`
- Orbit scan: `npm run orbit-scan -- --sources <sources.json> --out <dir>`

Legacy manager core is under tag `legacy-manager` only.
