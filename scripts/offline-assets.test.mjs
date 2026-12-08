import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "shell", "dist");

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function externalRefs(text) {
  const hits = [];
  const patterns = [
    /(?:href|src)=["'](https?:\/\/[^"']+)["']/gi,
    /url\(\s*["']?(https?:\/\/[^"')]+)["']?\s*\)/gi,
    /@import\s+["'](https?:\/\/[^"']+)["']/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(text))) hits.push(m[1]);
  }
  return hits;
}

test("shell/dist has no external network asset references", () => {
  execSync("node scripts/build-shell.mjs", { cwd: ROOT, stdio: "pipe" });
  assert.ok(fs.existsSync(DIST), "shell/dist missing after build");
  const offenders = [];
  for (const file of walk(DIST)) {
    const ext = path.extname(file).toLowerCase();
    if (![".html", ".css", ".js", ".mjs"].includes(ext)) continue;
    const text = fs.readFileSync(file, "utf8");
    for (const hit of externalRefs(text)) {
      // User-click credit links in Orbit footer are allowed; runtime fetch assets are not.
      if (hit.includes("github.com/AbdulDevHub/Claude-Code-Second-Brain")) continue;
      offenders.push(`${path.relative(DIST, file)} → ${hit}`);
    }
  }
  assert.deepEqual(offenders, [], offenders.join("\n"));
});
