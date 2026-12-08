import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHELL = path.join(ROOT, "shell");

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (name === "dist" || name === "node_modules") continue;
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe("shell isolation", () => {
  it("does not import demo, tools, or manager", () => {
    const offenders = [];
    for (const file of walk(SHELL)) {
      if (!/\.(js|mjs|css|html)$/.test(file)) continue;
      const text = fs.readFileSync(file, "utf8");
      if (
        text.includes("from \"../demo") ||
        text.includes("from \"../../demo") ||
        text.includes("from \"../manager") ||
        text.includes("from \"../../manager") ||
        text.includes("from \"../tools") ||
        text.includes("/manager/") ||
        text.includes("demo/server")
      ) {
        offenders.push(path.relative(ROOT, file));
      }
    }
    assert.deepEqual(offenders, []);
  });
});
