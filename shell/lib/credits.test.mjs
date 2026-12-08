import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatCredits, sumCredits } from "./credits.js";

describe("credits formatting", () => {
  it("shows em dash for null", () => {
    const f = formatCredits(null);
    assert.equal(f.text, "—");
    assert.equal(f.missing, true);
  });

  it("shows zero only when host sent zero", () => {
    assert.equal(formatCredits(0).text, "0");
  });

  it("shows less-than for tiny positive values", () => {
    assert.equal(formatCredits(0.0004).text, "<0.001");
  });

  it("rounds credits and floating point totals for display", () => {
    const expected = (1.235).toLocaleString(undefined, {
      minimumFractionDigits: 2, maximumFractionDigits: 3,
    });
    assert.equal(formatCredits(1.23456789).text, expected);
    assert.equal(formatCredits(sumCredits([{ value: 0.1 }, { value: 0.2 }]).value).text,
      (0.3).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 }));
  });

  it("marks partial values", () => {
    const f = formatCredits(0.84, { partial: true });
    assert.equal(f.label, "Partial");
  });

  it("sums only known values and marks partial gaps", () => {
    const s = sumCredits([
      { value: 0.5, partial: false },
      { value: null },
      { value: 0.2, partial: true },
    ]);
    assert.equal(s.value, 0.7);
    assert.equal(s.partial, true);
  });

  it("has no sum when nothing is known", () => {
    const s = sumCredits([{ value: null }, { value: null }]);
    assert.equal(s.value, null);
  });
});
