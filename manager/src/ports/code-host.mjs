import { createFixtureCodeHost } from "./code-host/fixture.mjs";
import { createCodeHostRouter, normalizeHosts } from "./code-host/router.mjs";

/**
 * Build the code host port used by the phase machine.
 * Missing / empty defaults.codeHosts → fixture (simulation, no tokens).
 */
export function createCodeHostPort({
  reposConfig,
  fixtureOptions,
  adapters = {},
} = {}) {
  const hosts = normalizeHosts(reposConfig?.defaults?.codeHosts);
  if (hosts.length === 0) {
    return createFixtureCodeHost(fixtureOptions);
  }
  return createCodeHostRouter({ reposConfig, adapters });
}

export { createFixtureCodeHost } from "./code-host/fixture.mjs";
export { createCodeHostRouter } from "./code-host/router.mjs";
export { prBelongsToTask } from "./code-host/match.mjs";
