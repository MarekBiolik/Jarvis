// Manual heuristic: skill usage from Cursor agent transcripts (Read of SKILL.md).
// Not a hard counter — one hit per skill per transcript file. Run: npm run usage
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadSources, setupSources, settingsExist } from "./lib/sources.mjs";
import {
  scanSkillUsage,
} from "../../tools/orbit/skill-usage.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

function main() {
  if (!settingsExist()) {
    const boot = setupSources();
    console.log(`Auto-setup orbit settings → ${boot.path.replace(/\\/g, "/")}`);
  }

  let sources;
  try {
    ({ sources } = loadSources());
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  const usageCfg = sources.usage || {};
  const outPath = path.resolve(root, usageCfg.out || "usage.json");
  const payload = scanSkillUsage({
    skills: sources.skills || [],
    projects: sources.projects || [],
    transcriptsRoot: usageCfg.transcriptsRoot,
  });

  fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  console.log(`usage → ${outPath.replace(/\\/g, "/")}`);
  console.log(
    `scanned ${payload.filesScanned} transcripts · ${payload.readHits} SKILL.md path hits · ${payload.skillCount} skills · ${payload.durationMs}ms`,
  );
  const top = Object.entries(payload.skills || {})
    .map(([id, s]) => ({ id, ...s }))
    .sort((a, b) => b.usageCount - a.usageCount || a.id.localeCompare(b.id));
  if (top.length) {
    console.log("top:");
    for (const s of top.slice(0, 10)) {
      const when = s.lastUsedAt
        ? new Date(s.lastUsedAt).toISOString().slice(0, 10)
        : "?";
      console.log(`  ${String(s.usageCount).padStart(3)}  ${s.id}  (${when})`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}
