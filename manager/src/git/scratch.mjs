import fs from "node:fs";
import path from "node:path";
import { ensureDir } from "../fsutil.mjs";
import { scratchDir } from "../paths.mjs";

/**
 * Analysis isolation: a disposable working directory per task.
 * No product-repo commits. Sessions may write notes/logs here.
 */
export function ensureScratch(key) {
  const dir = scratchDir(key);
  ensureDir(dir);
  ensureDir(path.join(dir, "notes"));
  const marker = path.join(dir, "README.md");
  if (!fs.existsSync(marker)) {
    fs.writeFileSync(
      marker,
      `# Scratch for ${key}\n\nAnalysis-only. Do not commit product changes from here.\n`,
      "utf8",
    );
  }
  return dir;
}
