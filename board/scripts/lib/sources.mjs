import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BOARD_ROOT = path.resolve(__dirname, '..', '..');
export const JARVIS_ROOT = path.resolve(BOARD_ROOT, '..');
export const TEMPLATE_PATH = path.join(BOARD_ROOT, 'sources.template.json');

export function homeDir() {
  return process.env.USERPROFILE || process.env.HOME || os.homedir();
}

export function defaultSettingsPath() {
  return path.join(homeDir(), '.jarvis', 'sources.json');
}

/**
 * Resolve which settings file to use.
 * Order: JARVIS_SOURCES → ~/.jarvis/sources.json
 */
export function settingsPath() {
  const fromEnv = process.env.JARVIS_SOURCES?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  return defaultSettingsPath();
}

export function expandPath(value, { home = homeDir(), jarvisRoot = JARVIS_ROOT } = {}) {
  if (value == null || value === '') return value;
  let s = String(value).trim();

  s = s.replace(/%USERPROFILE%/gi, home);
  s = s.replace(/\$HOME\b/g, home);
  s = s.replace(/\$\{HOME\}/g, home);
  s = s.replace(/\$JARVIS_ROOT\b/g, jarvisRoot);
  s = s.replace(/\$\{JARVIS_ROOT\}/g, jarvisRoot);

  if (s.startsWith('~/') || s.startsWith('~\\')) {
    s = path.join(home, s.slice(2));
  } else if (s === '~') {
    s = home;
  }

  if (!path.isAbsolute(s)) {
    s = path.resolve(jarvisRoot, s);
  }

  return path.resolve(s);
}

function expandProjectPaths(proj) {
  if (proj.path) proj.path = expandPath(proj.path);
  if (Array.isArray(proj.roots)) {
    for (const root of proj.roots) {
      if (root?.path) root.path = expandPath(root.path);
    }
  }
}

function expandSources(raw) {
  const sources = structuredClone(raw);
  // Legacy `core` in settings is ignored; scan hardcodes Jarvis README.
  delete sources.core;
  for (const pack of sources.skills || []) {
    if (pack.path) pack.path = expandPath(pack.path);
  }
  for (const proj of sources.projects || []) {
    expandProjectPaths(proj);
  }
  if (sources.usage?.transcriptsRoot) {
    sources.usage.transcriptsRoot = expandPath(sources.usage.transcriptsRoot);
  }
  // usage.out stays relative to board/ when not absolute (clone-portable).
  if (sources.usage?.out && !path.isAbsolute(sources.usage.out)) {
    sources.usage.out = path.resolve(BOARD_ROOT, sources.usage.out);
  }
  return sources;
}

/** Expand only fields that belong in the on-disk settings file. */
export function materializeTemplate(raw) {
  const sources = structuredClone(raw);
  delete sources.core;
  for (const pack of sources.skills || []) {
    if (pack.path) pack.path = expandPath(pack.path);
  }
  for (const proj of sources.projects || []) {
    expandProjectPaths(proj);
  }
  if (sources.usage?.transcriptsRoot) {
    sources.usage.transcriptsRoot = expandPath(sources.usage.transcriptsRoot);
  }
  return sources;
}

export function settingsExist() {
  return fs.existsSync(settingsPath());
}

/**
 * Load and expand local orbit sources. Throws with setup hint when missing.
 */
export function loadSources() {
  const file = settingsPath();
  if (!fs.existsSync(file)) {
    const err = new Error(
      `Orbit settings not found at ${file.replace(/\\/g, '/')}.\n` +
        `Run: cd board && npm run setup\n` +
        `Then edit the file to add projects, and run npm run build.`,
    );
    err.code = 'JARVIS_SOURCES_MISSING';
    throw err;
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { sources: expandSources(raw), path: file };
}

/**
 * Idempotent: create ~/.jarvis/sources.json from template with $HOME expanded.
 * Does not overwrite an existing settings file.
 */
export function setupSources({ force = false } = {}) {
  const dest = settingsPath();
  if (fs.existsSync(dest) && !force) {
    return { created: false, path: dest };
  }
  if (!fs.existsSync(TEMPLATE_PATH)) {
    throw new Error(`Template missing: ${TEMPLATE_PATH}`);
  }
  const raw = JSON.parse(fs.readFileSync(TEMPLATE_PATH, 'utf8'));
  const expanded = materializeTemplate(raw);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, `${JSON.stringify(expanded, null, 2)}\n`, 'utf8');
  return { created: true, path: dest };
}
