import { createIssueTrackerPort } from "./ports/issue-tracker.mjs";
import { createCodeHostPort } from "./ports/code-host.mjs";
import { createSessionPort } from "./ports/session.mjs";
import { loadReposConfig } from "./git/branches.mjs";

export function createDeps(overrides = {}) {
  const reposConfig = overrides.reposConfig ?? loadReposConfig();
  const issueTracker =
    overrides.issueTracker ??
    overrides.jira ??
    createIssueTrackerPort({
      reposConfig,
      fixtureOptions: overrides.issueTrackerOptions ?? overrides.jiraOptions,
      adapters: overrides.issueTrackerAdapters ?? {},
    });
  const codeHost =
    overrides.codeHost ??
    createCodeHostPort({
      reposConfig,
      fixtureOptions: overrides.codeHostOptions ?? overrides.bitbucketOptions,
      adapters: overrides.codeHostAdapters ?? {},
    });
  const sessionDefaults = reposConfig.defaults?.session ?? {};
  const sessionOptions = {
    provider: sessionDefaults.provider ?? "cursor",
    modelId: sessionDefaults.model,
    githubToken: sessionDefaults.githubToken,
    useLoggedInUser: sessionDefaults.useLoggedInUser,
    ...(overrides.sessionOptions ?? {}),
  };
  return {
    issueTracker,
    /** @deprecated use issueTracker */
    jira: issueTracker,
    codeHost,
    /** @deprecated use codeHost */
    bitbucket: overrides.bitbucket ?? codeHost,
    session: overrides.session ?? createSessionPort(sessionOptions),
    reposConfig,
  };
}
