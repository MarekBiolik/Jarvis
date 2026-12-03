#!/usr/bin/env node
// One-time orbit settings: copy template → ~/.jarvis/sources.json (or JARVIS_SOURCES).
import { setupSources, settingsPath, TEMPLATE_PATH } from './lib/sources.mjs';

const force = process.argv.includes('--force');
const result = setupSources({ force });
const display = result.path.replace(/\\/g, '/');

if (result.created) {
  console.log(`Created ${display}`);
  console.log(`From template ${TEMPLATE_PATH.replace(/\\/g, '/')}`);
  console.log('Add projects under "projects", then: npm run build');
} else {
  console.log(`Settings already exist: ${display}`);
  console.log('Pass --force to overwrite from template (destroys local edits).');
}

console.log(`Active path: ${settingsPath().replace(/\\/g, '/')}`);
