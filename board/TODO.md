# Board TODO

## Done

- [x] Transcript usage scanner (manual) — `npm run usage` → `usage.json`
  - Heuristic: `Read` / path ending in `SKILL.md` under `~/.cursor/projects/*/agent-transcripts/**/*.jsonl`
  - 1 hit = 1 skill × 1 transcript file (not lifetime Claude usage)

## Next

- [x] **HUD restyle** — same board (3D / 2D / timeline / decks). Chrome: dark guide + accent `#59CEF8`, **JARVIS** name, crosshair logo from variant B.
- [ ] **Hook usage tracker** — more accurate "from now on", without scanning history
  - Event: `preToolUse` / `beforeReadFile` (when path = `**/SKILL.md`)
  - Type: **command** hook (local script, not a prompt → no model tokens)
  - Behavior: append / upsert `board/usage.json` (`usageCount++`, `lastUsedAt=now`)
  - Scope: user hook (`~/.cursor/hooks.json`) or Jarvis project
  - After ship: transcripts = backfill / verification; hook = live counter
  - Do not mix with prompt-hooks (token cost)

- [x] Wire `usage.json` into the Skills deck on the board (last used / never used badge)

- [ ] Optional: merge transcript + hook into one `usage.json` (`fromTranscript` / `fromHook` fields)
