/**
 * Contract checker:
 * - Without --base: validate saved examples under contracts/examples/ (no network).
 * - With --base http://127.0.0.1:PORT: GET probe for enabled features, then examples.
 *
 * Never POSTs, opens WebSockets, or leaves loopback.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseLoopbackBase } from "./parse-loopback-base.mjs";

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

const rawBase = String(arg("base", "")).trim();
let base = "";
if (rawBase) {
  try {
    base = parseLoopbackBase(rawBase);
  } catch (err) {
    console.error(
      `contract:check --base must be http://127.0.0.1:PORT (${err.message})`,
    );
    process.exit(2);
  }
}

function loadSchema(name) {
  return JSON.parse(
    fs.readFileSync(path.join(ROOT, "contracts", "schemas", name), "utf8"),
  );
}

function loadJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
}

function typeOk(value, schema) {
  if (schema.type === "object") {
    return value && typeof value === "object" && !Array.isArray(value);
  }
  if (schema.type === "array") return Array.isArray(value);
  if (schema.type === "string") return typeof value === "string";
  if (schema.type === "integer") return Number.isInteger(value);
  if (schema.type === "number") return typeof value === "number";
  if (schema.type === "boolean") return typeof value === "boolean";
  if (schema.type === "null") return value === null;
  if (Array.isArray(schema.type)) {
    return schema.type.some((t) => typeOk(value, { type: t }));
  }
  return true;
}

function resolvePointer(doc, pointer) {
  if (!pointer || pointer === "#") return doc;
  if (!pointer.startsWith("#/")) return null;
  const parts = pointer.slice(2).split("/");
  let cur = doc;
  for (const part of parts) {
    if (!cur || typeof cur !== "object") return null;
    cur = cur[part];
  }
  return cur ?? null;
}

function resolveRef(rootSchema, ref) {
  if (!ref) return null;
  if (ref.startsWith("#")) {
    return { schema: resolvePointer(rootSchema, ref), root: rootSchema };
  }
  const hash = ref.indexOf("#");
  const filePart = hash >= 0 ? ref.slice(0, hash) : ref;
  const pointer = hash >= 0 ? ref.slice(hash) : "#";
  const fileName = path.basename(filePart);
  if (!fileName.endsWith(".schema.json") && !fileName.endsWith(".json")) {
    return null;
  }
  try {
    const other = loadSchema(fileName);
    return { schema: resolvePointer(other, pointer), root: other };
  } catch {
    return null;
  }
}

function validate(value, schema, trail = "$", rootSchema = schema) {
  const errs = [];
  if (!schema) return errs;

  if (schema.$ref) {
    const resolved = resolveRef(rootSchema, schema.$ref);
    if (!resolved?.schema) {
      errs.push(`${trail}: unresolved $ref ${schema.$ref}`);
      return errs;
    }
    return validate(value, resolved.schema, trail, resolved.root);
  }

  if (schema.oneOf) {
    const matched = schema.oneOf.some(
      (sub) => validate(value, sub, trail, rootSchema).length === 0,
    );
    if (!matched) errs.push(`${trail}: matched none of oneOf`);
    return errs;
  }

  if (schema.allOf) {
    const mergedProps = {};
    for (const sub of schema.allOf) {
      const piece = sub.$ref
        ? resolveRef(rootSchema, sub.$ref)?.schema
        : sub;
      Object.assign(mergedProps, piece?.properties ?? {});
    }
    for (const sub of schema.allOf) {
      let piece = sub.$ref ? resolveRef(rootSchema, sub.$ref)?.schema : sub;
      if (!piece) {
        errs.push(`${trail}: unresolved allOf member`);
        continue;
      }
      if (piece.additionalProperties === false) {
        piece = {
          ...piece,
          properties: { ...mergedProps, ...(piece.properties ?? {}) },
        };
      }
      errs.push(...validate(value, piece, trail, rootSchema));
    }
    return errs;
  }

  if (schema.const !== undefined && value !== schema.const) {
    errs.push(`${trail}: expected const ${JSON.stringify(schema.const)}`);
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errs.push(`${trail}: expected enum`);
  }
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
      if (key in value) {
        errs.push(...validate(value[key], sub, `${trail}.${key}`, rootSchema));
      }
    }
  }
  if (
    schema.additionalProperties === false &&
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    const allowed = new Set(Object.keys(schema.properties ?? {}));
    for (const key of Object.keys(value)) {
      if (!allowed.has(key)) errs.push(`${trail}: unexpected ${key}`);
    }
  }
  if (
    schema.additionalProperties &&
    typeof schema.additionalProperties === "object" &&
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    const known = new Set(Object.keys(schema.properties ?? {}));
    for (const [key, child] of Object.entries(value)) {
      if (known.has(key)) continue;
      errs.push(
        ...validate(
          child,
          schema.additionalProperties,
          `${trail}.${key}`,
          rootSchema,
        ),
      );
    }
  }
  if (schema.items && Array.isArray(value)) {
    value.forEach((item, i) => {
      errs.push(...validate(item, schema.items, `${trail}[${i}]`, rootSchema));
    });
  }
  return errs;
}

function checkExample(file, schemaName) {
  const schema = loadSchema(schemaName);
  const value = loadJson(path.join("contracts", "examples", file));
  const errs = validate(value, schema, "$", schema);
  if (errs.length) failures.push(`example ${file}: ${errs.join("; ")}`);
  else ok.push(`example ${file}`);
}

function validateExamples() {
  checkExample("shell-config.read-only.json", "shell-config.schema.json");
  checkExample("board.ok.json", "board.schema.json");
  checkExample("board-writable.ok.json", "board.schema.json");
  checkExample("board.error.json", "error.schema.json");
  checkExample("chat-target.ok.json", "chat-target.schema.json");
  checkExample("chat-history.ok.json", "chat-history.schema.json");
  checkExample("chat-ws-ready.json", "chat-event-envelope.schema.json");
  checkExample("chat-ws-snapshot.json", "chat-event-envelope.schema.json");
  checkExample("sessions.ok.json", "sessions.schema.json");
  checkExample("workbench.ok.json", "workbench.schema.json");
  checkExample("settings.ok.json", "settings.schema.json");
  checkExample("settings.422.json", "error.schema.json");
  checkExample("orbit.ok.json", "orbit.schema.json");
  checkExample("board-action.post.json", "board-action-body.schema.json");
  checkExample("board-action-execute.post.json", "board-action-body.schema.json");
  checkExample("board-form-action.post.json", "board-action-body.schema.json");
  checkExample("chat-session-create.post.json", "chat-session-write.schema.json");
  checkExample("chat-session-resume.post.json", "chat-session-write.schema.json");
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

async function probeHost() {
  const configSchema = loadSchema("shell-config.schema.json");
  const boardSchema = loadSchema("board.schema.json");
  const targetSchema = loadSchema("chat-target.schema.json");
  const historySchema = loadSchema("chat-history.schema.json");

  const config = await get("/shell-config.json");
  if (!config.res.ok || !config.json) {
    failures.push(`GET /shell-config.json → ${config.res.status}`);
  } else {
    const errs = validate(config.json, configSchema, "$", configSchema);
    if (errs.length) failures.push(`shell-config: ${errs.join("; ")}`);
    else ok.push("GET /shell-config.json");
  }

  const features = config.json?.features ?? {};

  if (features.board) {
    const board = await get("/api/board");
    if (!board.res.ok) failures.push(`GET /api/board → ${board.res.status}`);
    else {
      const errs = validate(board.json, boardSchema, "$", boardSchema);
      if (errs.length) failures.push(`board: ${errs.join("; ")}`);
      else ok.push("GET /api/board");

      if (features.chat) {
        const card = board.json?.cards?.[0];
        if (!card?.key) skips.push("chat target/history SKIP: no cards on board");
        else {
          const target = await get(
            `/api/chat/target?key=${encodeURIComponent(card.key)}`,
          );
          if (!target.res.ok) {
            failures.push(`GET /api/chat/target → ${target.res.status}`);
          } else {
            const terrs = validate(target.json, targetSchema, "$", targetSchema);
            if (terrs.length) failures.push(`target: ${terrs.join("; ")}`);
            else ok.push("GET /api/chat/target");
            const sessionId = target.json?.session?.id;
            if (!sessionId) skips.push("history SKIP: target has no session");
            else {
              const hist = await get(
                `/api/chat/history?key=${encodeURIComponent(card.key)}&session=${encodeURIComponent(sessionId)}`,
              );
              if (!hist.res.ok) {
                failures.push(`GET /api/chat/history → ${hist.res.status}`);
              } else {
                const herrs = validate(hist.json, historySchema, "$", historySchema);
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
      const errs = validate(sessions.json, sessionsSchema, "$", sessionsSchema);
      if (errs.length) failures.push(`sessions: ${errs.join("; ")}`);
      else ok.push("GET /api/sessions");
    }
  } else {
    skips.push("sessions SKIP: features.sessions false");
  }

  if (features.workbench) {
    const workbenchSchema = loadSchema("workbench.schema.json");
    const workbench = await get("/api/workbench");
    if (!workbench.res.ok) failures.push(`GET /api/workbench → ${workbench.res.status}`);
    else {
      const errs = validate(workbench.json, workbenchSchema, "$", workbenchSchema);
      if (errs.length) failures.push(`workbench: ${errs.join("; ")}`);
      else ok.push("GET /api/workbench");
    }
  } else {
    skips.push("workbench SKIP: features.workbench false");
  }

  if (features.settings) {
    const settingsSchema = loadSchema("settings.schema.json");
    const settings = await get("/api/settings");
    if (!settings.res.ok) failures.push(`GET /api/settings → ${settings.res.status}`);
    else {
      const errs = validate(settings.json, settingsSchema, "$", settingsSchema);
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
      const errs = validate(orbit.json, orbitSchema, "$", orbitSchema);
      if (errs.length) failures.push(`orbit: ${errs.join("; ")}`);
      else ok.push("GET /api/orbit");
    }
  } else {
    skips.push("orbit SKIP: features.orbit false");
  }
}

if (base) {
  console.log(`contract:check base=${base}`);
  await probeHost();
} else {
  console.log("contract:check examples-only (no --base)");
}

validateExamples();

for (const line of ok) console.log(` OK  ${line}`);
for (const line of skips) console.log(` SKIP ${line}`);
for (const line of failures) console.log(` FAIL ${line}`);
if (failures.length) process.exit(1);
console.log("contract:check OK");
