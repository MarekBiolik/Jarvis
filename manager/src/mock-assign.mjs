import { createDeps } from "./deps.mjs";
import { intakeEvent } from "./intake.mjs";
import { stepTask } from "./machine.mjs";

const key = process.argv[2];
if (!key) {
  console.error("Usage: npm run mock:assign -- PROJ-1");
  process.exit(1);
}

const deps = createDeps();
const tracker = deps.issueTracker ?? deps.jira;
const issue = await tracker.get(key);
if (!issue) {
  console.error(`No fixture issue ${key}. Add it to fixtures/jira.json first.`);
  process.exit(1);
}

const intake = intakeEvent(
  {
    type: "assigned",
    key: issue.key,
    title: issue.title,
    version: issue.version,
    tracker: issue.tracker,
  },
  { issueTracker: tracker },
);

const stepped = await stepTask(key, deps);
console.log(JSON.stringify({ intake, stepped }, null, 2));
