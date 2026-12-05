/**
 * GET-only contract probe against a host base URL.
 * Usage: npm run contract:check -- --base http://127.0.0.1:PORT
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];
const skips = [];
const ok = [];

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0) return process.argv[i + 1];
  const pref = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (pref) return pref.slice(name.length + 3);
  return fallback;
}

const base = String(arg("base", "")).replace(/\/$/, "");
if (!base || !base.startsWith("http://127.0.0.1")) {
  console.error("contract:check requires --base http://127.0.0.1:PORT");
  process.exit(2);
}

function loadSchema(name) {
  return JSON.parse(
    fs.readFileSync(path.join(ROOT, "contracts", "schemas", name), "utf8"),
  );
}

function typeOk(value, schema) {
  if (schema.type === "object") return value && typeof value === "object" && !Array.isArray(value);
  if (schema.type === "array") return Array.isArray(value);
  if (schema.type === "string") return typeof value === "string";
  if (schema.type === "integer") return Number.isInteger(value);
  if (schema.type === "number") return typeof value === "number";
  if (schema.type === "boolean") return typeof value === "boolean";
  if (schema.type === "null") return value === null;
  if (Array.isArray(schema.type)) return schema.type.some((t) => typeOk(value, { type: t }));
  return true;
}

function validate(value, schema, trail = "$") {
  const errs = [];
  if (!schema) return errs;
  if (schema.type && !typeOk(value, schema)) {
    errs.push(`${trail}: expected ${schema.type}`);
    return errs;
  }
  if (schema.required && value && typeof value === "object") {
    for (const key of schema.required) {
      if (!(key in value)) errs.push(`${trail}: missing ${key}`);
    }
  }
  if (schema.properties && value && typeof value === "object") {
    for (const [key, sub] of Object.entries(schema.properties)) {
      if (key in value) errs.push(...validate(value[key], sub, `${trail}.${key}`));
    }
  }
  if (schema.items && Array.isArray(value) && value[0] !== undefined) {
    errs.push(...validate(value[0], schema.items, `${trail}[0]`));
  }
  return errs;
}

async function get(pathname) {
  const res = await fetch(`${base}${pathname}`);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }
  return { res, json, text };
}

const configSchema = loadSchema("shell-config.schema.json");
const boardSchema = loadSchema("board.schema.json");
const targetSchema = loadSchema("chat-target.schema.json");
const historySchema = loadSchema("chat-history.schema.json");

const config = await get("/shell-config.json");
if (!config.res.ok || !config.json) {
  failures.push(`GET /shell-config.json → ${config.res.status}`);
} else {
  const errs = validate(config.json, configSchema);
  if (errs.length) failures.push(`shell-config: ${errs.join("; ")}`);
  else ok.push("GET /shell-config.json");
}

const features = config.json?.features ?? {};

if (features.board) {
  const board = await get("/api/board");
  if (!board.res.ok) failures.push(`GET /api/board → ${board.res.status}`);
  else {
    const errs = validate(board.json, boardSchema);
    if (errs.length) failures.push(`board: ${errs.join("; ")}`);
    else ok.push("GET /api/board");

    if (features.chat) {
      const card = board.json?.cards?.[0];
      if (!card?.key) skips.push("chat target/history SKIP: no cards on board");
      else {
        const target = await get(`/api/chat/target?key=${encodeURIComponent(card.key)}`);
        if (!target.res.ok) failures.push(`GET /api/chat/target → ${target.res.status}`);
        else {
          const terrs = validate(target.json, targetSchema);
          if (terrs.length) failures.push(`target: ${terrs.join("; ")}`);
          else ok.push("GET /api/chat/target");
          const sessionId = target.json?.session?.id;
          if (!sessionId) skips.push("history SKIP: target has no session");
          else {
            const hist = await get(
              `/api/chat/history?key=${encodeURIComponent(card.key)}&session=${encodeURIComponent(sessionId)}`,
            );
            if (!hist.res.ok) failures.push(`GET /api/chat/history → ${hist.res.status}`);
            else {
              const herrs = validate(hist.json, historySchema);
              if (herrs.length) failures.push(`history: ${herrs.join("; ")}`);
              else ok.push("GET /api/chat/history");
            }
          }
        }
      }
    } else {
      skips.push("chat SKIP: features.chat false");
    }
  }
} else {
  skips.push("board SKIP: features.board false");
}

if (features.sessions) {
  const sessionsSchema = loadSchema("sessions.schema.json");
  const sessions = await get("/api/sessions");
  if (!sessions.res.ok) failures.push(`GET /api/sessions → ${sessions.res.status}`);
  else {
    const errs = validate(sessions.json, sessionsSchema);
    if (errs.length) failures.push(`sessions: ${errs.join("; ")}`);
    else ok.push("GET /api/sessions");
  }
} else {
  skips.push("sessions SKIP: features.sessions false");
}

if (features.settings) {
  const settingsSchema = loadSchema("settings.schema.json");
  const settings = await get("/api/settings");
  if (!settings.res.ok) failures.push(`GET /api/settings → ${settings.res.status}`);
  else {
    const errs = validate(settings.json, settingsSchema);
    if (errs.length) failures.push(`settings: ${errs.join("; ")}`);
    else ok.push("GET /api/settings");
  }
} else {
  skips.push("settings SKIP: features.settings false");
}

if (features.orbit) {
  const orbitSchema = loadSchema("orbit.schema.json");
  const orbit = await get("/api/orbit");
  if (!orbit.res.ok) failures.push(`GET /api/orbit → ${orbit.res.status}`);
  else {
    const errs = validate(orbit.json, orbitSchema);
    if (errs.length) failures.push(`orbit: ${errs.join("; ")}`);
    else ok.push("GET /api/orbit");
  }
} else {
  skips.push("orbit SKIP: features.orbit false");
}

console.log(`contract:check base=${base}`);
for (const line of ok) console.log(` OK  ${line}`);
for (const line of skips) console.log(` SKIP ${line}`);
for (const line of failures) console.log(` FAIL ${line}`);
if (failures.length) process.exit(1);
console.log("contract:check OK");
