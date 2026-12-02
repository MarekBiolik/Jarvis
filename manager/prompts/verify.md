# Phase: verify

Self-review the draft PR(s) against the Jira issue (source of truth). Treat the plan as a hypothesis.

Write `verdict.json` with one of:

- `{ "action": "fix", "summary": "..." }` — small code fix on the same branch
- `{ "action": "ready", "summary": "..." }` — propose ready-for-review (manager will ask for approval)
- `{ "action": "reimplement", "summary": "..." }`
- `{ "action": "replan", "summary": "..." }`
- `{ "action": "ci_fix", "summary": "..." }` — CI red fix applied; manager will re-wait for CI

Do not publish external comments. Use `proposal.json` for verbal PR replies (`pr_reply`).
