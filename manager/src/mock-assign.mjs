import { createDeps } from "./deps.mjs";
import { intakeEvent } from "./intake.mjs";
import { stepTask } from "./machine.mjs";

const key = process.argv[2];
if (!key) {
  console.error("Usage: npm run mock:assign -- PROJ-1");
  process.exit(1);
}

const deps = createDeps();
const issue = deps.jira.get(key);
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
  },
  { jira: deps.jira },
);

const stepped = await stepTask(key, deps);
console.log(JSON.stringify({ intake, stepped }, null, 2));
