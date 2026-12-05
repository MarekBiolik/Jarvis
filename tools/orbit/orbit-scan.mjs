#!/usr/bin/env node
/**
 * Offline Orbit scanner: discovers skills and project summaries under explicit roots.
 * No network. Writes only under --out. Ignores symlinks that escape the source root.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAX_FILES = 500;
const MAX_BYTES = 200_000;

function parseArgs(argv) {
  const out = { sources: null, outDir: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--sources") out.sources = argv[++i];
    else if (a === "--out") out.outDir = argv[++i];
  }
  return out;
}

function isInside(root, candidate) {
  const rel = path.relative(path.resolve(root), path.resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function safeStat(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

function readSkill(file, root) {
  const st = safeStat(file);
  if (!st || !st.isFile() || st.isSymbolicLink()) return null;
  if (!isInside(root, file)) return null;
  if (st.size > MAX_BYTES) return null;
  const text = fs.readFileSync(file, "utf8");
  const title =
    text.match(/^#\s+(.+)$/m)?.[1]?.trim() ||
    path.basename(path.dirname(file));
  return {
    id: path.basename(path.dirname(file)),
    label: title,
    type: "skill",
    path: file,
  };
}

function discoverSkills(root) {
  const found = [];
  const patterns = [
    path.join(root, ".github", "skills"),
    path.join(root, ".cursor", "skills"),
  ];
  for (const base of patterns) {
    const st = safeStat(base);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) continue;
    if (!isInside(root, base)) continue;
    for (const name of fs.readdirSync(base)) {
      if (found.length >= MAX_FILES) break;
      const skillMd = path.join(base, name, "SKILL.md");
      const skill = readSkill(skillMd, root);
      if (skill) found.push(skill);
    }
  }
  return found;
}

/** Build Orbit payload from a sources object (skills/projects lists). */
export function buildOrbitPayload(sources = {}) {
  const nodes = [{ id: "core", label: "Jarvis", type: "core" }];
  const edges = [];
  let count = 0;

  for (const skillRoot of sources.skills ?? []) {
    const root = String(skillRoot.path || "");
    if (!root || !fs.existsSync(root)) continue;
    for (const skill of discoverSkills(root)) {
      if (count >= MAX_FILES) break;
      const id = `skill-${skill.id}`;
      nodes.push({ id, label: skill.label, type: "skill", path: skill.path });
      edges.push({ from: "core", to: id });
      count += 1;
    }
  }

  for (const project of sources.projects ?? []) {
    const id = `project-${project.id || project.label}`;
    nodes.push({
      id,
      label: project.label || project.id,
      type: "project",
      path: project.path,
      color: project.color,
    });
    edges.push({ from: "core", to: id });
  }

  return {
    generatedAt: new Date().toISOString(),
    nodes,
    edges,
  };
}

function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (!args.sources || !args.outDir) {
    console.error("Usage: orbit-scan --sources <sources.json> --out <dir>");
    process.exit(2);
  }
  const sources = JSON.parse(fs.readFileSync(args.sources, "utf8"));
  const result = buildOrbitPayload(sources);
  fs.mkdirSync(args.outDir, { recursive: true });
  const outFile = path.join(args.outDir, "orbit.json");
  if (!isInside(args.outDir, outFile)) {
    throw new Error("Refusing to write outside --out");
  }
  fs.writeFileSync(outFile, JSON.stringify(result, null, 2) + "\n");
  console.log(`Wrote ${outFile} (${result.nodes.length} nodes)`);
  return result;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) main();

export { main as orbitScan, discoverSkills };
