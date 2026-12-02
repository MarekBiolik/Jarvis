import { createFixtureCodeHost } from "./code-host/fixture.mjs";
import { createCodeHostRouter, normalizeHosts } from "./code-host/router.mjs";
import { createGitHubCodeHostFactory } from "./code-host/github.mjs";
import { createBitbucketCodeHostFactory } from "./code-host/bitbucket.mjs";

/**
 * Build the code host port used by the phase machine.
 * Missing / empty defaults.codeHosts → fixture (simulation, no tokens).
 */
export function createCodeHostPort({
  reposConfig,
  fixtureOptions,
  adapters = {},
  env = process.env,
  fetchImpl,
  githubApiBase,
  bitbucketApiBase,
} = {}) {
  const hosts = normalizeHosts(reposConfig?.defaults?.codeHosts);
  if (hosts.length === 0) {
    return createFixtureCodeHost(fixtureOptions);
  }
  const resolved = {
    github: createGitHubCodeHostFactory({ env, fetchImpl, apiBase: githubApiBase }),
    bitbucket: createBitbucketCodeHostFactory({
      env,
      fetchImpl,
      apiBase: bitbucketApiBase,
    }),
    ...adapters,
  };
  return createCodeHostRouter({ reposConfig, adapters: resolved });
}

export { createFixtureCodeHost } from "./code-host/fixture.mjs";
export { createCodeHostRouter } from "./code-host/router.mjs";
export { prBelongsToTask } from "./code-host/match.mjs";
export { createGitHubCodeHost, createGitHubCodeHostFactory } from "./code-host/github.mjs";
export {
  createBitbucketCodeHost,
  createBitbucketCodeHostFactory,
} from "./code-host/bitbucket.mjs";
