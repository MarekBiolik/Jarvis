# Board TODO

## Done

- [x] Transcript usage scanner (manual) — `npm run usage` → `usage.json`
  - Heurystyka: `Read` / path kończący się na `SKILL.md` w `~/.cursor/projects/*/agent-transcripts/**/*.jsonl`
  - 1 hit = 1 skill × 1 plik transcriptu (nie lifetime Claude)

## Next

- [x] **HUD restyle** — ten sam board (3D / 2D / timeline / decks). Chrome: dark guide + akcent `#59CEF8`, nazwa **JARVIS**, logo celownik z wariantu B.
- [ ] **Hook usage tracker** — dokładniejsze „od teraz”, bez skanowania historii
  - Event: `preToolUse` / `beforeReadFile` (gdy path = `**/SKILL.md`)
  - Typ: **command** hook (lokalny skrypt, nie prompt → bez tokenów modelu)
  - Zachowanie: dopisz / upsert do `board/usage.json` (`usageCount++`, `lastUsedAt=now`)
  - Scope: user hook (`~/.cursor/hooks.json`) albo project Jarvis
  - Po wdrożeniu: transcripts = backfill / weryfikacja; hook = live counter
  - Nie mieszać z prompt-hookami (koszt tokenów)

- [x] Podpiąć `usage.json` pod deck Skills na boardzie (last used / never used badge)

- [ ] Opcjonalnie: merge transcript + hook w jednym `usage.json` (pola `fromTranscript` / `fromHook`)
