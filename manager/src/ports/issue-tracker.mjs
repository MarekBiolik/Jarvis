import { createFixtureIssueTracker } from "./issue-tracker/fixture.mjs";
import {
  createIssueTrackerRouter,
  normalizeTrackers,
} from "./issue-tracker/router.mjs";

/**
 * Missing / empty defaults.issueTrackers → fixture.
 */
export function createIssueTrackerPort({
  reposConfig,
  fixtureOptions,
  adapters = {},
} = {}) {
  const trackers = normalizeTrackers(reposConfig?.defaults?.issueTrackers);
  if (trackers.length === 0) {
    return createFixtureIssueTracker(fixtureOptions);
  }
  return createIssueTrackerRouter({ reposConfig, adapters });
}

export { createFixtureIssueTracker } from "./issue-tracker/fixture.mjs";
export { createIssueTrackerRouter, normalizeTrackers } from "./issue-tracker/router.mjs";
