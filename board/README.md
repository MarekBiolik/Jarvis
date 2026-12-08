# Orbit static UI

Source for the Orbit iframe bundled into `shell/dist/orbit` by `npm run build`.

Map data comes from the host `GET /api/orbit`. There is no local `data.js` in the product path and no legacy `/api/usage` panel.

Offline scanning: `npm run orbit-scan -- --sources <sources.json> --out <dir>`.
