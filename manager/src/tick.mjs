import { createDeps } from "./deps.mjs";
import { reconcileAssigned } from "./intake.mjs";
import { stepAll } from "./machine.mjs";

export async function runTick(deps = createDeps()) {
  const tracker = deps.issueTracker ?? deps.jira;
  const intakeResults = await reconcileAssigned(tracker, {
    reposConfig: deps.reposConfig,
  });
  const stepResults = await stepAll(deps);
  return { intakeResults, stepResults };
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("tick.mjs") || process.argv[1].endsWith("tick.js"));

if (isMain) {
  const result = await runTick();
  console.log(JSON.stringify(result, null, 2));
}
