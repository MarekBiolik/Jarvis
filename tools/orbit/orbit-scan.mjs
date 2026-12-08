#!/usr/bin/env node
/**
 * Offline Orbit scanner: discovers skills under explicit roots.
 * No network. Writes only under --out.
 * Rejects paths that escape the source root via symlink/junction (realpath).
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

/** Resolved path containment — follows symlinks/junctions. */
function isInsideReal(rootReal, candidate) {
  let candidateReal;
  try {
    candidateReal = fs.realpathSync(candidate);
  } catch (err) {
    if (err?.code === "ENOENT") return false;
    throw err;
  }
  const rel = path.relative(rootReal, candidateReal);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function resolveRootReal(root) {
  try {
    return fs.realpathSync(root);
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
}

function frontmatterDesc(text) {
  if (!text.startsWith("---")) return "";
  const end = text.indexOf("\n---", 3);
  if (end < 0) return "";
  const block = text.slice(3, end);
  const m = block.match(/^description:\s*(.+)$/m);
  if (!m) return "";
  return m[1].replace(/^['"]|['"]$/g, "").trim();
}

function readLimited(file, maxBytes) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(maxBytes + 1);
    const n = fs.readSync(fd, buf, 0, maxBytes + 1, 0);
    const truncated = n > maxBytes;
    const text = buf.slice(0, Math.min(n, maxBytes)).toString("utf8");
    return { text, truncated, bytesRead: Math.min(n, maxBytes) };
  } finally {
    fs.closeSync(fd);
  }
}

function bodyFor(text, truncated) {
  if (!text) return "";
  if (truncated) return `${text}\n\n… truncated …`;
  return text;
}

/**
 * Read one SKILL.md under a source root. Returns null when absent or out of scope.
 * Throws on unexpected I/O errors (not ENOENT).
 */
function readSkill(file, rootReal, { name, layout, sourceId }) {
  let st;
  try {
    st = fs.lstatSync(file);
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
  if (st.isSymbolicLink()) return null;
  if (!st.isFile()) return null;
  if (!isInsideReal(rootReal, file)) return null;

  let size = st.size;
  try {
    size = fs.statSync(file).size;
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }

  const { text, truncated, bytesRead } = readLimited(file, MAX_BYTES);
  const heading = text.match(/^#\s+(.+)$/m)?.[1]?.trim() || "";
  const desc = frontmatterDesc(text) || heading || name;
  const display = file.replace(/\\/g, "/");
  return {
    id: `skill:${sourceId}/${layout}/${name}`,
    label: name,
    type: "skill",
    path: display,
    file: display,
    desc,
    body: bodyFor(text, truncated),
    size: truncated ? bytesRead : size,
    // File mtime in Unix epoch milliseconds — not build time or scan time.
    mtime: Math.trunc(st.mtimeMs),
    layout,
    sourceId,
  };
}

/**
 * List skill directories under base. ENOENT → empty. Other errors throw.
 * Intermediate directories that realpath outside rootReal are skipped.
 */
function listSkillDirs(base, rootReal) {
  let entries;
  try {
    entries = fs.readdirSync(base, { withFileTypes: true });
  } catch (err) {
    if (err?.code === "ENOENT") return [];
    throw err;
  }
  if (!isInsideReal(rootReal, base)) return [];

  const dirs = [];
  for (const ent of entries) {
    if (ent.name.startsWith(".")) continue;
    const child = path.join(base, ent.name);
    let childSt;
    try {
      childSt = fs.lstatSync(child);
    } catch (err) {
      if (err?.code === "ENOENT") continue;
      throw err;
    }
    // Directory or symlink-to-directory: only accept if realpath stays in root.
    const looksDir = childSt.isDirectory() || childSt.isSymbolicLink();
    if (!looksDir) continue;
    if (!isInsideReal(rootReal, child)) continue;
    let realSt;
    try {
      realSt = fs.statSync(child);
    } catch (err) {
      if (err?.code === "ENOENT") continue;
      throw err;
    }
    if (!realSt.isDirectory()) continue;
    dirs.push({ name: ent.name, path: child });
  }
  return dirs;
}

const ALL_LAYOUTS = ["direct", "github", "cursor"];
/** Project roots only emit nested skill trees — never direct children of the repo. */
const PROJECT_LAYOUTS = ["github", "cursor"];

function layoutBase(root, layout) {
  if (layout === "direct") return root;
  if (layout === "github") return path.join(root, ".github", "skills");
  if (layout === "cursor") return path.join(root, ".cursor", "skills");
  return null;
}

/**
 * Discover skills under a root.
 * - direct: root/<name>/SKILL.md
 * - github: root/.github/skills/<name>/SKILL.md
 * - cursor: root/.cursor/skills/<name>/SKILL.md
 *
 * `layouts` limits which trees are scanned (and thus which consume `limit`).
 */
function discoverSkills(
  root,
  { sourceId, limit, project, layouts = ALL_LAYOUTS } = {},
) {
  const rootReal = resolveRootReal(root);
  if (!rootReal) return [];

  const found = [];
  for (const layout of layouts) {
    if (found.length >= limit) break;
    const base = layoutBase(root, layout);
    if (!base) continue;
    // For nested layouts, missing tree is fine; for direct, base always exists if root does.
    if (layout !== "direct") {
      try {
        fs.lstatSync(base);
      } catch (err) {
        if (err?.code === "ENOENT") continue;
        throw err;
      }
    }
    for (const dir of listSkillDirs(base, rootReal)) {
      if (found.length >= limit) break;
      const skillMd = path.join(dir.path, "SKILL.md");
      const skill = readSkill(skillMd, rootReal, {
        name: dir.name,
        layout,
        sourceId,
      });
      if (!skill) continue;
      if (project) skill.project = project;
      found.push(skill);
    }
  }
  return found;
}

function assertReadableDir(root, label) {
  let st;
  try {
    st = fs.lstatSync(root);
  } catch (err) {
    if (err?.code === "ENOENT") return false;
    throw err;
  }
  if (st.isSymbolicLink()) {
    // Follow once — must resolve to a directory inside itself as root.
    let real;
    try {
      real = fs.realpathSync(root);
      st = fs.statSync(real);
    } catch (err) {
      if (err?.code === "ENOENT") return false;
      throw err;
    }
  }
  if (!st.isDirectory()) {
    throw new Error(`Orbit source ${label} is not a directory: ${root}`);
  }
  return true;
}

/** Build Orbit payload from a sources object (skills/projects lists). */
export function buildOrbitPayload(sources = {}) {
  const nodes = [{ id: "core", label: "Jarvis", type: "core" }];
  const edges = [];
  const seen = new Set(["core"]);
  let count = 0;
  const remaining = () => Math.max(0, MAX_FILES - count);

  for (const skillRoot of sources.skills ?? []) {
    const root = String(skillRoot.path || "");
    const sourceId = String(skillRoot.id || skillRoot.label || "skills");
    if (!root) continue;
    if (!assertReadableDir(root, `skills:${sourceId}`)) continue;
    for (const skill of discoverSkills(root, {
      sourceId,
      limit: remaining(),
    })) {
      if (seen.has(skill.id)) continue;
      seen.add(skill.id);
      const node = {
        id: skill.id,
        label: skill.label,
        type: "skill",
        path: skill.path,
        file: skill.file,
        desc: skill.desc,
        body: skill.body,
        size: skill.size,
        mtime: skill.mtime,
      };
      // Preserve the global skill source color on the emitted skill when supplied.
      if (skillRoot.color) node.color = skillRoot.color;
      nodes.push(node);
      edges.push({ from: "core", to: skill.id });
      count += 1;
    }
  }

  for (const project of sources.projects ?? []) {
    const projectId = String(project.id || project.label || "project");
    const id = `project-${projectId}`;
    const label = project.label || project.id || projectId;
    if (!seen.has(id)) {
      seen.add(id);
      nodes.push({
        id,
        label,
        type: "project",
        path: project.path,
        color: project.color,
      });
      edges.push({ from: "core", to: id });
    }

    const root = String(project.path || "");
    if (!root) continue;
    if (!assertReadableDir(root, `project:${projectId}`)) continue;
    for (const skill of discoverSkills(root, {
      sourceId: projectId,
      limit: remaining(),
      project: label,
      layouts: PROJECT_LAYOUTS,
    })) {
      if (seen.has(skill.id)) continue;
      seen.add(skill.id);
      const node = {
        id: skill.id,
        label: skill.label,
        type: "skill",
        path: skill.path,
        file: skill.file,
        desc: skill.desc,
        body: skill.body,
        size: skill.size,
        mtime: skill.mtime,
        project: label,
      };
      // Optional: older hosts can omit skill color and inherit via the project edge.
      if (project.color) node.color = project.color;
      nodes.push(node);
      edges.push({ from: id, to: skill.id });
      count += 1;
    }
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

export {
  main as orbitScan,
  discoverSkills,
  MAX_FILES,
  MAX_BYTES,
  PROJECT_LAYOUTS,
  ALL_LAYOUTS,
};
