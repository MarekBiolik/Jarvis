/**
 * Heuristic skill usage from Cursor agent transcripts (Read of SKILL.md).
 * One hit per skill per .jsonl transcript. Not a hard counter.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

function norm(p) {
  return path.resolve(p).replace(/\\/g, "/").toLowerCase();
}

function findSkillMd(dir) {
  const direct = path.join(dir, "SKILL.md");
  if (fs.existsSync(direct)) return direct;
  try {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const nested = path.join(dir, ent.name, "SKILL.md");
      if (fs.existsSync(nested)) return nested;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function indexPack(catalog, scope, packPath) {
  if (!packPath || !fs.existsSync(packPath)) return;
  let entries = [];
  try {
    entries = fs.readdirSync(packPath, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
    const skillMd = findSkillMd(path.join(packPath, ent.name));
    if (!skillMd) continue;
    const skillPath = norm(skillMd);
    catalog.set(skillPath, {
      id: `skill:${scope}/${ent.name}`,
      name: ent.name,
      scope,
      skillPath,
    });
  }
}

function resolveSkill(catalog, filePath) {
  if (!filePath || !/SKILL\.md$/i.test(filePath)) return null;
  const key = norm(filePath);
  const known = catalog.get(key);
  if (known) return known;

  const parts = key.split("/");
  const skillIdx = parts.lastIndexOf("skills");
  const cursorIdx = parts.lastIndexOf("skills-cursor");
  const idx = Math.max(skillIdx, cursorIdx);
  if (idx < 0 || idx + 1 >= parts.length) return null;
  const name = parts[idx + 1];
  if (!name || name === "skill.md") return null;
  let scope = "unknown";
  if (cursorIdx >= 0) scope = "cursor";
  else if (skillIdx >= 0) {
    const before = parts[skillIdx - 1];
    if (before === ".cursor" && parts[skillIdx - 2]) scope = parts[skillIdx - 2];
    else scope = "user";
  }
  return { id: `skill:${scope}/${name}`, name, scope, skillPath: key };
}

function walkJsonl(dir, out) {
  if (!fs.existsSync(dir)) return;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    const fp = path.join(dir, ent.name);
    if (ent.isDirectory()) walkJsonl(fp, out);
    else if (ent.isFile() && ent.name.endsWith(".jsonl")) out.push(fp);
  }
}

function collectPaths(node, into) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectPaths(item, into);
    return;
  }
  if (typeof node.path === "string") into.push(node.path);
  if (typeof node.file_path === "string") into.push(node.file_path);
  if (node.input && typeof node.input === "object") collectPaths(node.input, into);
  if (Array.isArray(node.content)) collectPaths(node.content, into);
  if (node.message) collectPaths(node.message, into);
  if (node.type === "tool_use" && node.input) collectPaths(node.input, into);
}

/**
 * @param {{
 *   skills?: Array<{ id?: string, path?: string }>,
 *   projects?: Array<{ id?: string, path?: string }>,
 *   transcriptsRoot?: string,
 * }} [opts]
 */
export function scanSkillUsage(opts = {}) {
  const transcriptsRoot = path.resolve(
    opts.transcriptsRoot ||
      path.join(os.homedir() || process.env.USERPROFILE || process.env.HOME || "", ".cursor", "projects"),
  );

  /** @type {Map<string, { id: string, name: string, scope: string, skillPath: string }>} */
  const catalog = new Map();
  for (const pack of opts.skills || []) {
    if (pack?.path) indexPack(catalog, pack.id || "skills", pack.path);
  }
  for (const proj of opts.projects || []) {
    if (!proj?.path) continue;
    const scope = proj.id || "project";
    indexPack(catalog, scope, path.join(proj.path, ".cursor", "skills"));
    indexPack(catalog, scope, path.join(proj.path, ".github", "skills"));
  }

  const skills = new Map();
  let filesScanned = 0;
  let readHits = 0;
  const t0 = Date.now();

  let projectDirs = [];
  try {
    projectDirs = fs
      .readdirSync(transcriptsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory());
  } catch (err) {
    const error = new Error(
      `Cannot read transcripts root: ${transcriptsRoot} (${err.message})`,
    );
    error.code = "transcripts_unavailable";
    throw error;
  }

  for (const proj of projectDirs) {
    const transcriptsDir = path.join(transcriptsRoot, proj.name, "agent-transcripts");
    if (!fs.existsSync(transcriptsDir)) continue;
    const files = [];
    walkJsonl(transcriptsDir, files);
    for (const file of files) {
      filesScanned += 1;
      let text = "";
      try {
        text = fs.readFileSync(file, "utf8");
      } catch {
        continue;
      }
      if (!/SKILL\.md/i.test(text)) continue;
      const mtime = fs.statSync(file).mtimeMs;
      const seenInFile = new Set();
      for (const line of text.split("\n")) {
        if (!line || !/SKILL\.md/i.test(line)) continue;
        let obj;
        try {
          obj = JSON.parse(line);
        } catch {
          continue;
        }
        const paths = [];
        collectPaths(obj, paths);
        for (const p of paths) {
          const skill = resolveSkill(catalog, p);
          if (!skill) continue;
          readHits += 1;
          if (seenInFile.has(skill.id)) continue;
          seenInFile.add(skill.id);
          let row = skills.get(skill.id);
          if (!row) {
            row = {
              id: skill.id,
              name: skill.name,
              scope: skill.scope,
              skillPath: skill.skillPath,
              usageCount: 0,
              lastUsedAt: 0,
              transcripts: new Set(),
            };
            skills.set(skill.id, row);
          }
          row.usageCount += 1;
          row.transcripts.add(file);
          if (mtime > row.lastUsedAt) row.lastUsedAt = mtime;
        }
      }
    }
  }

  const skillRows = [...skills.values()]
    .map(({ transcripts, ...rest }) => ({
      ...rest,
      transcriptCount: transcripts.size,
    }))
    .sort((a, b) => b.usageCount - a.usageCount || a.id.localeCompare(b.id));

  const byId = Object.fromEntries(
    skillRows.map((s) => [
      s.id,
      {
        name: s.name,
        scope: s.scope,
        skillPath: s.skillPath,
        usageCount: s.usageCount,
        lastUsedAt: s.lastUsedAt,
        transcriptCount: s.transcriptCount,
      },
    ]),
  );

  return {
    generatedAt: new Date().toISOString(),
    source: "transcripts",
    method:
      "Read path ending with SKILL.md; one count per skill per .jsonl transcript",
    transcriptsRoot: transcriptsRoot.replace(/\\/g, "/"),
    filesScanned,
    readHits,
    catalogSize: catalog.size,
    skillCount: skillRows.length,
    durationMs: Date.now() - t0,
    skills: byId,
  };
}

function matchUsageRow(node, rows) {
  if (!node || !rows) return null;
  if (rows[node.id]) return rows[node.id];
  const label = String(node.label || "").toLowerCase();
  if (!label) return null;
  const hits = Object.entries(rows)
    .filter(([id, row]) => {
      if (String(row?.name || "").toLowerCase() === label) return true;
      return id.toLowerCase().endsWith(`/${label}`);
    })
    .map(([, row]) => row);
  if (!hits.length) return null;
  hits.sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0));
  return hits[0];
}

/** Merge usage rows onto orbit skill nodes (mutates and returns orbit). */
export function applySkillUsage(orbit, usagePayload) {
  if (!orbit || typeof orbit !== "object") return orbit;
  const rows = usagePayload?.skills || {};
  let matched = 0;
  const nodes = Array.isArray(orbit.nodes) ? orbit.nodes : [];
  for (const n of nodes) {
    if (n.type !== "skill") continue;
    const row = matchUsageRow(n, rows);
    if (!row) {
      n.usageCount = 0;
      n.lastUsedAt = 0;
      continue;
    }
    n.usageCount = row.usageCount || 0;
    n.lastUsedAt = row.lastUsedAt || 0;
    matched += 1;
  }
  const used = nodes.filter(
    (n) => n.type === "skill" && (n.usageCount || 0) > 0,
  ).length;
  orbit.stats = {
    ...(orbit.stats && typeof orbit.stats === "object" ? orbit.stats : {}),
    usage: {
      generatedAt: usagePayload?.generatedAt || null,
      source: usagePayload?.source || "transcripts",
      filesScanned: usagePayload?.filesScanned || 0,
      skillCount: usagePayload?.skillCount || Object.keys(rows).length,
      matched,
      used,
    },
  };
  return orbit;
}
