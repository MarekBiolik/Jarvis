import { readJson, writeJson } from "../fsutil.mjs";
import { getPaths } from "../paths.mjs";

function defaultFixture() {
  return getPaths().JIRA_FIXTURE;
}

function load(fixturePath) {
  return readJson(fixturePath, { assignee: "me", issues: {} });
}

function save(data, fixturePath) {
  writeJson(fixturePath, data);
}

export function createJiraPort({ fixturePath } = {}) {
  fixturePath = fixturePath ?? defaultFixture();
  return {
    listAssigned() {
      const data = load(fixturePath);
      return Object.values(data.issues).filter((issue) => issue.assignee === data.assignee);
    },

    get(key) {
      const data = load(fixturePath);
      return data.issues[key] ?? null;
    },

    comment(key, body) {
      const data = load(fixturePath);
      const issue = data.issues[key];
      if (!issue) throw new Error(`Jira issue not found: ${key}`);
      const entry = {
        id: `c-${Date.now()}`,
        body,
        author: "jarvis",
        createdAt: new Date().toISOString(),
      };
      issue.comments = issue.comments ?? [];
      issue.comments.push(entry);
      save(data, fixturePath);
      return entry;
    },

    /** Test/helper: add a human reply under the issue. */
    addHumanComment(key, body) {
      const data = load(fixturePath);
      const issue = data.issues[key];
      if (!issue) throw new Error(`Jira issue not found: ${key}`);
      const entry = {
        id: `c-${Date.now()}`,
        body,
        author: "human",
        createdAt: new Date().toISOString(),
      };
      issue.comments = issue.comments ?? [];
      issue.comments.push(entry);
      save(data, fixturePath);
      return entry;
    },

    upsertIssue(issue) {
      const data = load(fixturePath);
      data.issues[issue.key] = {
        comments: [],
        assignee: data.assignee,
        status: "To Do",
        version: "1",
        ...data.issues[issue.key],
        ...issue,
      };
      save(data, fixturePath);
      return data.issues[issue.key];
    },
  };
}
