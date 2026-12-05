/**
 * Format host-provided AI credits for the Sessions view.
 * UI never converts tokens to credits.
 */
export function formatCredits(value, { partial = false } = {}) {
  if (value == null) {
    return {
      text: "—",
      title: "brak danych",
      partial: false,
      missing: true,
    };
  }
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return { text: "—", title: "brak danych", partial: false, missing: true };
  }
  let text;
  if (n === 0) text = "0";
  else if (n > 0 && n < 0.001) text = "<0.001";
  else text = String(n);
  return {
    text,
    title: partial ? "Częściowe — nie wszystkie wywołania miały naliczenie" : "",
    partial: Boolean(partial),
    missing: false,
    label: partial ? "Częściowe" : null,
  };
}

export function sumCredits(entries) {
  let sum = 0;
  let known = 0;
  let partial = false;
  for (const entry of entries ?? []) {
    const value = entry?.value ?? entry?.credits?.value;
    const isPartial = Boolean(entry?.partial ?? entry?.credits?.partial);
    if (value == null) {
      partial = true;
      continue;
    }
    const n = Number(value);
    if (!Number.isFinite(n)) {
      partial = true;
      continue;
    }
    sum += n;
    known += 1;
    if (isPartial) partial = true;
  }
  if (known === 0) {
    return { value: null, partial: true, known: 0 };
  }
  return { value: sum, partial, known };
}
