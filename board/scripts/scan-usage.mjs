// Manual heuristic: skill usage from Cursor agent transcripts (Read of SKILL.md).
// Not a hard counter — one hit per skill per transcript file. Run: npm run usage
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSources, setupSources, settingsExist } from './lib/sources.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

if (!settingsExist()) {
  const boot = setupSources();
  console.log(`Auto-setup orbit settings → ${boot.path.replace(/\\/g, '/')}`);
}

let sources;
try {
  ({ sources } = loadSources());
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const usageCfg = sources.usage || {};
const outPath = path.resolve(root, usageCfg.out || 'usage.json');
const projectsRoot = path.resolve(
  usageCfg.transcriptsRoot || path.join(process.env.USERPROFILE || process.env.HOME || '', '.cursor', 'projects'),
);

/** @type {Map<string, { id: string, name: string, scope: string, skillPath: string }>} */
const catalog = new Map();

function norm(p) {
  return path.resolve(p).replace(/\\/g, '/').toLowerCase();
}

function registerSkill(scope, name, skillMd) {
  const skillPath = norm(skillMd);
  const id = `skill:${scope}/${name}`;
  catalog.set(skillPath, { id, name, scope, skillPath });
  return id;
}

function findSkillMd(dir) {
  const direct = path.join(dir, 'SKILL.md');
  if (fs.existsSync(direct)) return direct;
  try {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const nested = path.join(dir, ent.name, 'SKILL.md');
      if (fs.existsSync(nested)) return nested;
    }
  } catch { /* ignore */ }
  return null;
}

function indexPack(scope, packPath) {
  if (!fs.existsSync(packPath)) return;
  let entries = [];
  try {
    entries = fs.readdirSync(packPath, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const skillMd = findSkillMd(path.join(packPath, ent.name));
    if (skillMd) registerSkill(scope, ent.name, skillMd);
  }
}

for (const pack of sources.skills || []) {
  indexPack(pack.id, pack.path);
}
for (const proj of sources.projects || []) {
  indexPack(proj.id, path.join(proj.path, '.cursor', 'skills'));
}

function resolveSkill(filePath) {
  if (!filePath || !/SKILL\.md$/i.test(filePath)) return null;
  const key = norm(filePath);
  const known = catalog.get(key);
  if (known) return known;

  const parts = key.split('/');
  const skillIdx = parts.lastIndexOf('skills');
  const cursorIdx = parts.lastIndexOf('skills-cursor');
  const idx = Math.max(skillIdx, cursorIdx);
  if (idx < 0 || idx + 1 >= parts.length) return null;
  const name = parts[idx + 1];
  if (!name || name === 'skill.md') return null;
  let scope = 'unknown';
  if (cursorIdx >= 0) scope = 'cursor';
  else if (skillIdx >= 0) {
    const before = parts[skillIdx - 1];
    if (before === '.cursor' && parts[skillIdx - 2]) scope = parts[skillIdx - 2];
    else scope = 'user';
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
    else if (ent.isFile() && ent.name.endsWith('.jsonl')) out.push(fp);
  }
}

function collectPaths(node, into) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectPaths(item, into);
    return;
  }
  if (typeof node.path === 'string') into.push(node.path);
  if (typeof node.file_path === 'string') into.push(node.file_path);
  if (node.input && typeof node.input === 'object') collectPaths(node.input, into);
  if (Array.isArray(node.content)) collectPaths(node.content, into);
  if (node.message) collectPaths(node.message, into);
  if (node.type === 'tool_use' && node.input) collectPaths(node.input, into);
}

const skills = new Map();
let filesScanned = 0;
let readHits = 0;
const t0 = Date.now();

let projectDirs = [];
try {
  projectDirs = fs.readdirSync(projectsRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
} catch (err) {
  console.error(`Cannot read transcripts root: ${projectsRoot}`);
  console.error(err.message);
  process.exit(1);
}

for (const proj of projectDirs) {
  const transcriptsDir = path.join(projectsRoot, proj.name, 'agent-transcripts');
  if (!fs.existsSync(transcriptsDir)) continue;
  const files = [];
  walkJsonl(transcriptsDir, files);
  for (const file of files) {
    filesScanned++;
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    if (!/SKILL\.md/i.test(text)) continue;
    const mtime = fs.statSync(file).mtimeMs;
    const seenInFile = new Set();
    for (const line of text.split('\n')) {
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
        const skill = resolveSkill(p);
        if (!skill) continue;
        readHits++;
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

const payload = {
  generatedAt: new Date().toISOString(),
  source: 'transcripts',
  method: 'Read path ending with SKILL.md; one count per skill per .jsonl transcript',
  transcriptsRoot: projectsRoot.replace(/\\/g, '/'),
  filesScanned,
  readHits,
  catalogSize: catalog.size,
  skillCount: skillRows.length,
  durationMs: Date.now() - t0,
  skills: byId,
};

fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

console.log(`usage → ${outPath.replace(/\\/g, '/')}`);
console.log(
  `scanned ${filesScanned} transcripts · ${readHits} SKILL.md path hits · ${skillRows.length} skills · ${payload.durationMs}ms`,
);
if (skillRows.length) {
  console.log('top:');
  for (const s of skillRows.slice(0, 10)) {
    const when = s.lastUsedAt ? new Date(s.lastUsedAt).toISOString().slice(0, 10) : '?';
    console.log(`  ${String(s.usageCount).padStart(3)}  ${s.id}  (${when})`);
  }
}