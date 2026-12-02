# Phase: open

Analyze the assigned Jira task and produce either:

1. `plan.json` (+ optional `plan.md`) — full plan: implementation, unit tests, system tests, repos involved, optional subtasks
2. OR `clarify.json` with questions for the human

Always ask the human first (AskQuestion when interactive). If they do not know, write `proposal.json` with kind `jira_comment` containing a draft Jira comment. Do **not** post to Jira yourself.

Work only in the scratch directory. Do not commit or push product-repo changes from analysis. Throwaway logs/notes are fine.

Read existing skills as needed (`to-spec`, `interview`, `research`). Choose depth yourself.
