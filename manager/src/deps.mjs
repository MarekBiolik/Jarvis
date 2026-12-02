import { createJiraPort } from "./ports/jira.mjs";
import { createCodeHostPort } from "./ports/code-host.mjs";
import { createSessionPort } from "./ports/session.mjs";
import { loadReposConfig } from "./git/branches.mjs";

export function createDeps(overrides = {}) {
  const reposConfig = overrides.reposConfig ?? loadReposConfig();
  const codeHost =
    overrides.codeHost ??
    createCodeHostPort({
      reposConfig,
      fixtureOptions: overrides.codeHostOptions ?? overrides.bitbucketOptions,
      adapters: overrides.codeHostAdapters ?? {},
    });
  return {
    jira: overrides.jira ?? createJiraPort(overrides.jiraOptions),
    codeHost,
    /** @deprecated use codeHost */
    bitbucket: overrides.bitbucket ?? codeHost,
    session: overrides.session ?? createSessionPort(overrides.sessionOptions),
    reposConfig,
  };
}
