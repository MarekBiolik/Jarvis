---
name: jarvis-sessions
description: >
  Refine the Jarvis Copilot sessions ledger (project → task → phase → subtask →
  session). Use when editing manager/ui/sessions.html, sessions.css, sessions.js,
  or diagnosing that hierarchy on another machine.
---

# Jarvis sessions view

Ledger UI for browsing Copilot phase sessions. Pipeline chat and Orbit stay out of scope unless nav chrome must stay in sync.

## Hierarchy

Ledger has no project entity. **Project** = issue-key prefix (`PROJ` from `PROJ-12`).

| Level | Source | Notes |
| --- | --- | --- |
| Project | key prefix | Filter / group only |
| Task | ledger task (`key`, `title`, `phase`) | |
| Phase | `open` → `implement` → `verify` → `maintain` | Task-level for open/verify/maintain |
| Subtask | `task.subtasks` from plan | **Implement only**; missing list → synthetic `all` |
| Session | `task.runs[]` | One run per launch; retries / `ci_red` add more runs |

Repos come from implementable `projects` in `~/.jarvis/sources.json` (machine defaults stay in `manager/repos.json`). They are **session metadata**, not a nav level.

Session fields that matter in the UI: `id` / `agentId`, `phase`, `subtaskId`, `provider`, `modelId`, `status`, usage credits (Copilot).

## Location

Winning layout is the **Ledger** (dense grouped table + detail rail), inside the Run pane of the Jarvis shell.

- Shell: [`manager/ui/index.html`](../../../manager/ui/index.html) + [`manager/ui/shell.js`](../../../manager/ui/shell.js)
- Styles: [`manager/ui/sessions.css`](../../../manager/ui/sessions.css) + shared [`manager/ui/app.css`](../../../manager/ui/app.css)
- Logic / fixture: [`manager/ui/sessions.js`](../../../manager/ui/sessions.js)
- Serve: `cd manager && npm run serve` → Run → Sessions, or `http://127.0.0.1:5211/sessions`

Filters: project, phase, status, search. Group by project / task / phase. Selecting a row fills the detail rail.

## Visual tokens

Match Pipeline chrome. Pull from `app.css` / `board/css/style.css`:

- bg `#161616`, accent `#59CEF8`
- fonts Saira / Roboto / Roboto Mono
- mode pills, kickers, spinning mark
- Prefer flat ledger surface over nested card stacks, dashed callouts, or floating prototype bars

## How to refine

1. Keep the hierarchy above; do not invent a parallel tree.
2. Polish the Ledger against the fixture; leave Pipeline (`/`) and Orbit (`/orbit/`) alone except shared nav.
3. Fixture-only until a real `GET` shape is wired — no tick, no ledger writes from this page.
