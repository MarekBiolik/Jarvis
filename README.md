# Jarvis

Local second-brain board for Cursor skills, project rules and selected workspaces.

## Second Brain board

Interactive map inspired by Rubric-style "second brain" demos. Visual engine adapted from [Claude-Code-Second-Brain](https://github.com/AbdulDevHub/Claude-Code-Second-Brain) (MIT).

```bash
cd board
npm run open    # scan sources.json → data.js, then open in the browser
npm run build   # scan only
```

The map shows **skills and rules only**. Each wedge on the outer ring is an **app/where** with its own color (UltronSkills, GymManager, Budget, Testownik…).

Edit `board/sources.json` to add paths and colors. `board/data.js` is generated locally and git-ignored.
