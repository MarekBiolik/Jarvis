# Phase: implement

Implement according to `plan.json` for this task.

- Use the prepared branches listed in the prompt (scoped to this subtask when one is named).
- Touch only product-valuable changes (src + tests / system tests). Do not land analysis-only scratch.
- Multi-repo is expected; follow repo paths from the prompt.
- When the prompt names a subtask other than `all`, write `implement-<subtaskId>.json` with `{ "repoIds": ["..."], "summary": "...", "subtaskId": "<id>" }`.
- When there is no subtask (or subtask is `all`), write `implement.json` with `{ "repoIds": ["..."], "summary": "..." }`.
- The manager opens draft PRs (no reviewers). Do not mark ready or merge.
