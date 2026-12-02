import { createJiraPort } from "./ports/jira.mjs";
import { createBitbucketPort } from "./ports/bitbucket.mjs";
import { createSessionPort } from "./ports/session.mjs";
import { loadReposConfig } from "./git/branches.mjs";

export function createDeps(overrides = {}) {
  const reposConfig = overrides.reposConfig ?? loadReposConfig();
  return {
    jira: overrides.jira ?? createJiraPort(overrides.jiraOptions),
    bitbucket: overrides.bitbucket ?? createBitbucketPort(overrides.bitbucketOptions),
    session: overrides.session ?? createSessionPort(overrides.sessionOptions),
    reposConfig,
  };
}
