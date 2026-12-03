import { spawn } from "node:child_process";
import path from "node:path";
import { PACKAGE_ROOT } from "./paths.mjs";

const ORBIT_ROOT = path.resolve(PACKAGE_ROOT, "..", "board");
const SCAN = path.join(ORBIT_ROOT, "scripts", "scan.mjs");

/** Rescan skills/projects into board/data.js after sources.json changes. */
export function rebuildOrbitMap() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCAN], {
      cwd: ORBIT_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `orbit scan exited ${code}`));
    });
  });
}
