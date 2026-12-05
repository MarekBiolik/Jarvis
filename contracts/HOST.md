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
| `/api/*` | Host (board, chat, sessions, settings, orbit) |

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

## Read-only profile

Serve [`examples/shell-config.read-only.json`](examples/shell-config.read-only.json) (or equivalent) when the host is preview-only:

- `readOnly: true` — UI hides write actions; chat socket stays read-only.
- Mine-phase cards with `assigned: null` or `retained: true` appear in the Preview lane (no pause/actions).
- `workflow.create` / `workflow.resume` should be `false` on target payloads for preview cards.

Optional: `allowSettingsWrite: true` is the only way Settings may write while `readOnly` is on. It does not unlock Board, Chat, or WebSocket writes.

## Sessions, Settings, Orbit

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/sessions` | Host-owned AI credits; UI formats `null` as `—` and never invents a sum of zero |
| `GET`/`PUT` | `/api/settings` | `skills` / `projects` as `{ id, label, path, color }`; `422` may include `error.fields` |
| `GET` | `/api/orbit` | Map payload for the Orbit iframe; failures must not silently fall back to a local fixture |

Offline scan helper: `npm run orbit-scan -- --sources <sources.json> --out <dir>`.

## Optional features (flags)

`shell-config.json` → `features` toggles top-level shell areas. Omit or set `false` to hide a surface:

| Flag | Surface |
| --- | --- |
| `board` | LED board |
| `chat` | Run chat |
| `sessions` | Session list |
| `settings` | Run settings |
| `orbit` | Orbit map link/embed |

Only enable flags your backend implements; the shell does not call disabled areas.

## Contract validation

Before promoting a pinned SHA, validate examples against schemas:

```bash
cd contracts
npm run contract:check
```

(`contract:check` is provided by the Jarvis monorepo tooling; it AJV-validates every file under `examples/` against its schema.)

Fix any drift between your live `/api` responses and the schemas before cutover.

## Contract version

`/shell-config.json` must include `"contractVersion": 1`. The shell refuses other versions. See [`CHANGELOG.md`](CHANGELOG.md) when v2 ships.