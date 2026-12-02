# Phase: maintain

Maintain open PR(s): rebase/CI fixes do not need approval. Addressing review comments:

- Code fixes: apply without asking.
- Verbal replies like "no, because…" → write `proposal.json` kind `pr_reply` and wait.

Merge is never automatic: leave `proposal.json` kind `merge` when approved + green CI + no open threads.

Verdicts `reimplement` / `replan` work as in verify.
