import fs from "node:fs";
import path from "node:path";
import { exists } from "../fsutil.mjs";
import { getPaths, taskDir } from "../paths.mjs";

export function readPrompt(phase) {
  const file = path.join(getPaths().PROMPTS_DIR, `${phase}.md`);
  if (!exists(file)) return `Run the ${phase} phase for this task.`;
  return fs.readFileSync(file, "utf8");
}

export function buildPrompt({ phase, key, cwd, extra = {} }) {
  const template = readPrompt(phase);
  const issue = extra.issue;
  const issueBlock = issue
    ? [
        "Jira issue:",
        `  key: ${issue.key ?? key}`,
        `  title: ${issue.title ?? ""}`,
        `  description: ${issue.description ?? ""}`,
        issue.comments?.length
          ? `  comments:\n${JSON.stringify(issue.comments, null, 2)}`
          : "  comments: []",
      ].join("\n")
    : "";

  return [
    template,
    "",
    `Task key: ${key}`,
    `Phase: ${phase}`,
    `Working directory: ${cwd}`,
    `Task artifacts directory: ${taskDir(key)}`,
    "",
    "Isolation: stay in the scratch / listed cwd. Do not change product-repo checkouts or create local git branches — the manager records intended branches only while Bitbucket is mocked.",
    issueBlock,
    extra.branches ? `Planned branches (record only):\n${JSON.stringify(extra.branches, null, 2)}` : "",
    extra.repos ? `Repos:\n${JSON.stringify(extra.repos, null, 2)}` : "",
    extra.humanReply
      ? `Human follow-up (from chat or Jira):\n${extra.humanReply}`
      : "",
    extra.reason ? `Reason for this run: ${extra.reason}` : "",
    extra.subtaskId
      ? `Subtask focus: ${extra.subtaskId}. Only implement this subtask. Write ${
          !extra.subtaskId || extra.subtaskId === "all"
            ? "implement.json"
            : `implement-${extra.subtaskId}.json`
        } when done.`
      : "",
    extra.comments
      ? `Review comments to address:\n${JSON.stringify(extra.comments, null, 2)}`
      : "",
    "",
    "Write result artifacts as JSON files under the task artifacts directory.",
    "Do not publish external comments yourself; leave proposal.json for the manager.",
  ]
    .filter(Boolean)
    .join("\n");
}
