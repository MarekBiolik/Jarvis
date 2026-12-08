/**
 * Build shell/dist: copy static modules, hash CSS linked from index.html,
 * write shell-manifest.json with contractVersion + full source commit SHA.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "shell");
const DIST = path.join(ROOT, "shell", "dist");
const ORBIT_SRC = path.join(ROOT, "board");

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (name === "dist" || name === "node_modules") continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function rmrf(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function hashFile(file) {
  const h = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  return h.slice(0, 10);
}

function gitCommit() {
  try {
    return execSync("git rev-parse HEAD", { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

rmrf(DIST);
fs.mkdirSync(DIST, { recursive: true });

const files = walk(SRC).filter((f) => !f.includes(`${path.sep}dist${path.sep}`));
for (const file of files) {
  const rel = path.relative(SRC, file);
  copyFile(file, path.join(DIST, rel));
}

const FONT_FILES = [
  ["@fontsource/roboto", "roboto-latin-400-normal.woff2"],
  ["@fontsource/roboto", "roboto-latin-500-normal.woff2"],
  ["@fontsource/roboto", "roboto-latin-700-normal.woff2"],
  ["@fontsource/roboto-mono", "roboto-mono-latin-400-normal.woff2"],
  ["@fontsource/roboto-mono", "roboto-mono-latin-500-normal.woff2"],
  ["@fontsource/roboto-mono", "roboto-mono-latin-600-normal.woff2"],
  ["@fontsource/saira", "saira-latin-500-normal.woff2"],
  ["@fontsource/saira", "saira-latin-600-normal.woff2"],
  ["@fontsource/saira", "saira-latin-700-normal.woff2"],
  ["@fontsource/orbitron", "orbitron-latin-500-normal.woff2"],
];

function copyFonts(destDir) {
  for (const [pkg, file] of FONT_FILES) {
    const from = path.join(ROOT, "node_modules", pkg, "files", file);
    if (!fs.existsSync(from)) {
      throw new Error(`Missing font file ${pkg}/files/${file}; run npm install`);
    }
    copyFile(from, path.join(destDir, file));
  }
}

copyFonts(path.join(DIST, "fonts"));

// Bundle Orbit static front (no data.js) under dist/orbit
if (fs.existsSync(ORBIT_SRC)) {
  for (const rel of [
    "index.html",
    "css/style.css",
    "css/fonts.css",
    "js",
    "vendor",
    "NOTICE",
    "LICENSE",
  ]) {
    const from = path.join(ORBIT_SRC, rel);
    if (!fs.existsSync(from)) continue;
    const st = fs.statSync(from);
    if (st.isDirectory()) {
      for (const f of walk(from)) {
        copyFile(f, path.join(DIST, "orbit", path.relative(ORBIT_SRC, f)));
      }
    } else {
      copyFile(from, path.join(DIST, "orbit", rel));
    }
  }
  copyFonts(path.join(DIST, "orbit", "fonts"));
  // Stub data.js so legacy script tags don't break; Orbit should fetch /api/orbit.
  fs.writeFileSync(
    path.join(DIST, "orbit", "data.js"),
    "window.BRAIN = window.BRAIN || { nodes: [], edges: [] };\n",
  );
}

let index = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
const cssLinks = [...index.matchAll(/href="\/([^"]+\.css)"/g)];
for (const m of cssLinks) {
  const rel = m[1];
  const full = path.join(DIST, rel);
  if (!fs.existsSync(full)) continue;
  const hashed = `${rel.replace(/\.css$/, "")}.${hashFile(full)}.css`;
  fs.renameSync(full, path.join(DIST, hashed));
  index = index.replaceAll(`/${rel}`, `/${hashed}`);
}

// Hash entry scripts that are not ES module graphs? Keep modules unhashed so imports work.
fs.writeFileSync(path.join(DIST, "index.html"), index);

const manifest = {
  contractVersion: 1,
  commit: gitCommit(),
};
fs.writeFileSync(
  path.join(DIST, "shell-manifest.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);

console.log(`Built shell/dist (commit ${manifest.commit})`);
