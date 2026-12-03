// Scan skills and rules into one hub per app/where — color = place, not type.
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

const outPath = path.join(root, 'data.js');

const maxBody = sources.maxBodyChars || 40000;

const nodes = [];
const links = [];
const byId = new Map();
const skillByName = new Map();
const apps = []; // { id, label, color } — drives channel filters in the HUD

function addNode(n) {
  if (byId.has(n.id)) return byId.get(n.id);
  const node = {
    id: n.id,
    label: n.label,
    type: n.type,
    file: n.file,
    body: n.body || '',
    desc: n.desc || '',
    size: n.size || 0,
    mtime: n.mtime,
    sub: n.sub,
    project: n.project,
    app: n.app,
    tint: n.tint,
    active: n.active !== false,
  };
  nodes.push(node);
  byId.set(node.id, node);
  return node;
}

function addLink(source, target, kind = 'structure') {
  if (!source || !target || source === target) return;
  links.push({ source, target, kind });
}

function relDisplay(abs) {
  return path.resolve(abs).replace(/\\/g, '/');
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function frontmatterDesc(text) {
  if (!text.startsWith('---')) return '';
  const end = text.indexOf('\n---', 3);
  if (end < 0) return '';
  const block = text.slice(3, end);
  const m = block.match(/^description:\s*(.+)$/m);
  if (!m) return '';
  return m[1].replace(/^['"]|['"]$/g, '').trim();
}

function bodyFor(text) {
  if (!text) return '';
  return text.length > maxBody ? `${text.slice(0, maxBody)}\n\n… truncated …` : text;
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

function ensureHub({ id, label, color, desc, file }) {
  const hubId = `hub:${id}`;
  if (byId.has(hubId)) return hubId;
  addNode({
    id: hubId,
    label,
    type: 'hub',
    desc: desc || label,
    file,
    size: 0,
    body: '',
    app: id,
    tint: color,
    project: label,
  });
  addLink('core', hubId);
  apps.push({ id, label, color });
  return hubId;
}

const t0 = Date.now();

const coreFile = sources.core.file;
const coreText = fs.existsSync(coreFile) ? readText(coreFile) : '# Jarvis\n\nSkills and rules by app.';
const coreStat = fs.existsSync(coreFile) ? fs.statSync(coreFile) : null;
addNode({
  id: 'core',
  label: sources.core.label || 'Jarvis',
  type: 'core',
  file: coreFile && fs.existsSync(coreFile) ? relDisplay(coreFile) : undefined,
  body: bodyFor(coreText),
  desc: 'One wedge per app — color is where',
  size: coreText.length,
  mtime: coreStat ? coreStat.mtimeMs : Date.now(),
  tint: '#ffffff',
  app: 'core',
});

// ---------- global skill packs = apps ----------
for (const pack of sources.skills || []) {
  if (!fs.existsSync(pack.path)) continue;
  const color = pack.color || '#ffb347';
  const hubId = ensureHub({
    id: pack.id,
    label: pack.label,
    color,
    desc: `${pack.label} · ${relDisplay(pack.path)}`,
    file: relDisplay(pack.path),
  });

  let entries = [];
  try {
    entries = fs.readdirSync(pack.path, { withFileTypes: true });
  } catch {
    continue;
  }
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const skillDir = path.join(pack.path, ent.name);
    const skillMd = findSkillMd(skillDir);
    if (!skillMd) continue;
    const text = readText(skillMd);
    const st = fs.statSync(skillMd);
    const id = `skill:${pack.id}/${ent.name}`;
    addNode({
      id,
      label: ent.name,
      type: 'skill',
      sub: pack.id,
      file: relDisplay(skillMd),
      body: bodyFor(text),
      desc: frontmatterDesc(text) || `${pack.label} · ${relDisplay(skillMd)}`,
      size: st.size,
      mtime: st.mtimeMs,
      active: true,
      project: pack.label,
      app: pack.id,
      tint: color,
    });
    addLink(hubId, id);
    skillByName.set(ent.name.toLowerCase(), id);

    for (const extra of ['project-rules.md', 'RULES.md', 'rules.md']) {
      const rp = path.join(skillDir, extra);
      if (!fs.existsSync(rp)) continue;
      const rtext = readText(rp);
      const rst = fs.statSync(rp);
      const rid = `rule:skill/${pack.id}/${ent.name}/${extra}`;
      addNode({
        id: rid,
        label: `${ent.name} / ${extra}`,
        type: 'note',
        sub: 'skill-rule',
        project: pack.label,
        file: relDisplay(rp),
        body: bodyFor(rtext),
        desc: `Beside skill ${ent.name}`,
        size: rst.size,
        mtime: rst.mtimeMs,
        app: pack.id,
        tint: color,
      });
      addLink(hubId, rid);
      addLink(id, rid, 'link');
    }
  }
}

// ---------- projects = apps (skills + rules in one wedge) ----------
for (const proj of sources.projects || []) {
  if (!fs.existsSync(proj.path)) continue;

  const rulesDir = path.join(proj.path, '.cursor', 'rules');
  const localSkillsDir = path.join(proj.path, '.cursor', 'skills');
  const ruleFiles = [];
  const skillDirs = [];

  if (fs.existsSync(rulesDir)) {
    for (const ent of fs.readdirSync(rulesDir, { withFileTypes: true })) {
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (ext === '.mdc' || ext === '.md') ruleFiles.push(ent.name);
    }
  }
  if (fs.existsSync(localSkillsDir)) {
    for (const ent of fs.readdirSync(localSkillsDir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      if (findSkillMd(path.join(localSkillsDir, ent.name))) skillDirs.push(ent.name);
    }
  }
  if (!ruleFiles.length && !skillDirs.length) continue;

  const color = proj.color || '#ff8a3d';
  const hubId = ensureHub({
    id: proj.id,
    label: proj.label,
    color,
    desc: `${proj.label} · ${relDisplay(proj.path)}`,
    file: relDisplay(proj.path),
  });

  for (const name of ruleFiles) {
    const fp = path.join(rulesDir, name);
    const text = readText(fp);
    const st = fs.statSync(fp);
    const rid = `rule:${proj.id}/${name}`;
    addNode({
      id: rid,
      label: name,
      type: 'note',
      sub: 'project-rule',
      project: proj.label,
      file: relDisplay(fp),
      body: bodyFor(text),
      desc: `${proj.label} · ${relDisplay(fp)}`,
      size: st.size,
      mtime: st.mtimeMs,
      app: proj.id,
      tint: color,
    });
    addLink(hubId, rid);
  }

  for (const name of skillDirs) {
    const skillMd = findSkillMd(path.join(localSkillsDir, name));
    const text = readText(skillMd);
    const st = fs.statSync(skillMd);
    const lid = `skill:${proj.id}/${name}`;
    addNode({
      id: lid,
      label: name,
      type: 'skill',
      sub: 'project',
      project: proj.label,
      file: relDisplay(skillMd),
      body: bodyFor(text),
      desc: `Project skill · ${proj.label}`,
      size: st.size,
      mtime: st.mtimeMs,
      active: true,
      app: proj.id,
      tint: color,
    });
    addLink(hubId, lid);
    const globalId = skillByName.get(name.toLowerCase());
    if (globalId) addLink(globalId, lid, 'link');
  }
}

// Merge optional usage.json (from `npm run usage`) onto skill nodes.
const usagePath = path.resolve(root, (sources.usage && sources.usage.out) || 'usage.json');
let usageMeta = null;
if (fs.existsSync(usagePath)) {
  try {
    const usage = JSON.parse(fs.readFileSync(usagePath, 'utf8'));
    const rows = usage.skills || {};
    let matched = 0;
    for (const n of nodes) {
      if (n.type !== 'skill') continue;
      const row = rows[n.id] || rows[`skill:project/${n.app}/${n.label}`];
      if (!row) continue;
      n.usageCount = row.usageCount || 0;
      n.lastUsedAt = row.lastUsedAt || 0;
      matched++;
    }
    usageMeta = {
      generatedAt: usage.generatedAt || null,
      source: usage.source || 'transcripts',
      filesScanned: usage.filesScanned || 0,
      skillCount: usage.skillCount || Object.keys(rows).length,
      matched,
    };
  } catch (err) {
    console.warn(`usage.json unreadable: ${err.message}`);
  }
}

const skills = nodes.filter((n) => n.type === 'skill');
const rules = nodes.filter((n) => n.type === 'note');
const files = nodes.filter((n) => n.file).length;
const bytes = nodes.reduce((s, n) => s + (n.size || 0), 0);
const usedSkills = skills.filter((n) => (n.usageCount || 0) > 0).length;
const stats = {
  memories: 0,
  notes: rules.length,
  skills: { total: skills.length, active: skills.filter((n) => n.active !== false).length },
  mods: { total: 0, active: 0 },
  mcp: { total: 0, active: 0 },
  hooks: { total: 0, active: 0 },
  agents: 0,
  models: { total: 0, active: 0 },
  projects: apps.filter((a) => (sources.projects || []).some((p) => p.id === a.id)).length,
  apps: apps.length,
  connections: links.length,
  files,
  bytes,
  health: { checked: 0, clean: 0, flagged: 0, counts: {} },
  public: false,
  builtAt: Date.now(),
  buildMs: Date.now() - t0,
  usage: usageMeta
    ? { ...usageMeta, used: usedSkills, never: skills.length - usedSkills }
    : null,
};

const brain = { nodes, links, stats, health: [], apps };
fs.writeFileSync(outPath, `// Generated by board/scripts/scan.mjs on ${new Date().toISOString()}. Do not edit.\nwindow.BRAIN = ${JSON.stringify(brain)};\n`);
console.log(`Wrote ${outPath}`);
console.log(`  nodes=${nodes.length} links=${links.length} apps=${apps.length} skills=${skills.length} rules=${rules.length} in ${stats.buildMs}ms`);
console.log(`  apps: ${apps.map((a) => a.label).join(', ')}`);
if (usageMeta) console.log(`  usage: matched ${usageMeta.matched}/${skills.length} skills from ${usagePath.replace(/\\/g, '/')}`);
else console.log('  usage: none (run `npm run usage` first)');
