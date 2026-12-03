import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readJson, writeJson, ensureDir } from "./fsutil.mjs";

function homeDir() {
  return process.env.USERPROFILE || process.env.HOME || os.homedir();
}

export function defaultSettingsPath() {
  return path.join(homeDir(), ".jarvis", "sources.json");
}

/** JARVIS_SOURCES → ~/.jarvis/sources.json */
export function settingsPath() {
  const fromEnv = process.env.JARVIS_SOURCES?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  return defaultSettingsPath();
}

/** UI: Task (issue intake) + PR (code-host hooks). Migrates legacy jira/github/bitbucket. */
export function normalizeIntegrations(raw) {
  const src = raw ?? {};
  if ("task" in src || "pr" in src) {
    return { task: Boolean(src.task), pr: Boolean(src.pr) };
  }
  return {
    task: Boolean(src.jira || src.github),
    pr: Boolean(src.github || src.bitbucket),
  };
}

export function emptySettings() {
  return {
    skills: [],
    projects: [],
    maxBodyChars: 40000,
    integrations: {
      task: false,
      pr: false,
    },
  };
}

export function loadSettingsFile(file = settingsPath()) {
  if (!fs.existsSync(file)) return emptySettings();
  const raw = readJson(file, emptySettings());
  return normalizeSettings(raw);
}

export function normalizeSettings(raw) {
  const settings = structuredClone(raw ?? {});
  delete settings.core;
  // Recover accidental renames of the projects key (e.g. editor typo "1. ").
  if (!Array.isArray(settings.projects)) {
    for (const [key, value] of Object.entries(settings)) {
      if (
        key !== "skills" &&
        Array.isArray(value) &&
        value.some((item) => item && typeof item === "object" && item.path && item.id)
      ) {
        settings.projects = value;
        delete settings[key];
        break;
      }
    }
  }
  if (!Array.isArray(settings.skills)) settings.skills = [];
  if (!Array.isArray(settings.projects)) settings.projects = [];
  settings.integrations = normalizeIntegrations(settings.integrations);
  for (const proj of settings.projects) {
    if (proj.implement === undefined) proj.implement = true;
    else proj.implement = Boolean(proj.implement);
    if (!proj.baseBranch) proj.baseBranch = "main";
    if (proj.roots && !Array.isArray(proj.roots)) delete proj.roots;
  }
  return settings;
}

export function saveSettingsFile(settings, file = settingsPath()) {
  const normalized = normalizeSettings(settings);
  ensureDir(path.dirname(file));
  writeJson(file, normalized);
  return normalized;
}

/**
 * Projects with implement !== false become machine repos.
 * Optional roots[] add extra git checkouts under the same projectId.
 */
export function projectsToRepos(projects = []) {
  const repos = [];
  for (const proj of projects) {
    if (proj.implement === false) continue;
    if (!proj.id || !proj.path) continue;
    repos.push({
      id: proj.id,
      label: proj.label ?? proj.id,
      path: proj.path,
      baseBranch: proj.baseBranch ?? "main",
      projectId: proj.id,
      ciGates: proj.ciGates ?? [],
    });
    for (const root of proj.roots ?? []) {
      if (!root?.id || !root?.path) continue;
      repos.push({
        id: root.id,
        label: root.label ?? root.id,
        path: root.path,
        baseBranch: root.baseBranch ?? proj.baseBranch ?? "main",
        projectId: proj.id,
        ciGates: root.ciGates ?? [],
      });
    }
  }
  return repos;
}

/** Map Scans toggles → machine defaults lists (empty → fixture ports). */
export function integrationsToHostDefaults(integrations = {}) {
  const { task, pr } = normalizeIntegrations(integrations);
  const issueTrackers = [];
  const codeHosts = [];
  if (task) issueTrackers.push("jira", "github");
  if (pr) codeHosts.push("github", "bitbucket");
  return { issueTrackers, codeHosts };
}

/**
 * Merge repos.json defaults with projects from settings.
 * Explicit repos[] in repos.json (tests) wins over settings projects.
 */
export function buildReposConfig({
  reposFileConfig = {},
  settings = null,
} = {}) {
  const fileRepos = Array.isArray(reposFileConfig.repos) ? reposFileConfig.repos : [];
  const loadedSettings = settings ?? (fileRepos.length ? null : loadSettingsFile());
  const repos =
    fileRepos.length > 0
      ? fileRepos
      : projectsToRepos(loadedSettings?.projects ?? []);

  const fromIntegrations = loadedSettings
    ? integrationsToHostDefaults(loadedSettings.integrations)
    : { issueTrackers: [], codeHosts: [] };

  const defaults = {
    parallelRuns: 1,
    tickMinutes: 5,
    branchPrefix: "jarvis",
    ...(reposFileConfig.defaults ?? {}),
  };

  // Settings integrations override host lists when settings were loaded.
  if (loadedSettings) {
    defaults.issueTrackers = fromIntegrations.issueTrackers;
    defaults.codeHosts = fromIntegrations.codeHosts;
  }

  return { repos, defaults };
}

export function resolveDefaultProjectId(reposConfig, preferredId) {
  const repos = reposConfig?.repos ?? [];
  if (preferredId && repos.some((r) => (r.projectId ?? r.id) === preferredId)) {
    return preferredId;
  }
  const projectIds = [...new Set(repos.map((r) => r.projectId ?? r.id))];
  if (projectIds.length === 1) return projectIds[0];
  return preferredId ?? projectIds[0] ?? null;
}
