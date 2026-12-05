// Hero numbers come from STRATEGY-RESULTS.json: the default row's $10,000 end values and the computed max-cut row,
// chosen only among the 40 pre-declared rows.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cutWords, DEFAULT_OPTS, findRow, maxCutRow, moneyGap, preDeclared } from "../../src/model.ts";
import type { GridRow } from "../../src/model.ts";

const results = JSON.parse(readFileSync(join(import.meta.dirname, "../../STRATEGY-RESULTS.json"), "utf8")) as { rows: GridRow[] };
const rows = results.rows;

describe("hero numbers = STRATEGY-RESULTS.json", () => {
  it("default row: $10,000 end values and the end-value cut", () => {
    const r = findRow(rows, DEFAULT_OPTS, "listed")!;
    expect(r.row).toBe(21);
    const g = moneyGap(r.survivors, r.all);
    expect(g.survivorsUsd).toBeCloseTo(10_000 * (1 + r.survivors), 6);
    expect(g.allUsd).toBeCloseTo(10_000 * (1 + r.all), 6);
    expect(g.cut).toBeCloseTo(r.endRatio, 9);
    expect(cutWords(g.cut)).toBe(`${Math.round(-r.endRatio * 100)}% less`);
  });

  it("max-cut row: the most negative end ratio among the 40 pre-declared rows", () => {
    const declared = rows.filter((r) => r.row <= 40);
    expect(preDeclared(rows).map((r) => r.row)).toEqual(declared.map((r) => r.row));
    const worst = declared.reduce((a, b) => (b.endRatio < a.endRatio ? b : a));
    const m = maxCutRow(rows)!;
    expect(m.row).toBe(worst.row);
    expect(moneyGap(m.survivors, m.all).cut).toBeCloseTo(worst.endRatio, 9);
    // rows added after results never win, even if their cut is bigger
    expect(rows.filter((r) => r.added).every((r) => r.row > 40)).toBe(true);
  });

  it("cutWords says more when the dead coins raise the ending balance", () => {
    expect(cutWords(moneyGap(0.6527, 0.9921).cut)).toBe("21% more");
  });

});
