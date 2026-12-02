import { createFixtureIssueTracker } from "./issue-tracker/fixture.mjs";
import {
  createIssueTrackerRouter,
  normalizeTrackers,
} from "./issue-tracker/router.mjs";
import { createJiraCloudIssueTrackerFactory } from "./issue-tracker/jira-cloud.mjs";

/**
 * Missing / empty defaults.issueTrackers → fixture.
 */
export function createIssueTrackerPort({
  reposConfig,
  fixtureOptions,
  adapters = {},
  env = process.env,
  fetchImpl,
  jiraApiBase,
} = {}) {
  const trackers = normalizeTrackers(reposConfig?.defaults?.issueTrackers);
  if (trackers.length === 0) {
    return createFixtureIssueTracker(fixtureOptions);
  }
  const resolved = {
    jira: createJiraCloudIssueTrackerFactory({
      env,
      fetchImpl,
      apiBase: jiraApiBase,
    }),
    ...adapters,
  };
  return createIssueTrackerRouter({ reposConfig, adapters: resolved });
}

export { createFixtureIssueTracker } from "./issue-tracker/fixture.mjs";
export { createIssueTrackerRouter, normalizeTrackers } from "./issue-tracker/router.mjs";
export {
  createJiraCloudIssueTracker,
  createJiraCloudIssueTrackerFactory,
} from "./issue-tracker/jira-cloud.mjs";
