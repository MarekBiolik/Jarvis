/** Stable source id helpers for Settings (skills / projects). */

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

/** Turn a display name into a unique-slug candidate matching [A-Za-z0-9_-]{1,80}. */
export function slugifySourceId(name) {
  const raw = String(name ?? "")
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-+/g, "-");
  const base = raw.slice(0, 80);
  return ID_RE.test(base) ? base : "source";
}

/** Pick an unused id from a slug base, avoiding every id already in `used`. */
export function uniqueSourceId(base, used) {
  const taken = used instanceof Set ? used : new Set(used || []);
  let candidate = String(base || "source").slice(0, 80);
  if (!ID_RE.test(candidate)) candidate = "source";
  if (!taken.has(candidate)) return candidate;
  let n = 2;
  while (n < 10000) {
    const suffix = `-${n}`;
    const next = `${candidate.slice(0, Math.max(1, 80 - suffix.length))}${suffix}`;
    if (!taken.has(next)) return next;
    n += 1;
  }
  return `${candidate.slice(0, 70)}-${Date.now().toString(36)}`.slice(0, 80);
}
