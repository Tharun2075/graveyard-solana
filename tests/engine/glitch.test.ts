// One-day price glitches (engine/dataset.ts fixOneDayGlitches): a lone print 20x off both neighbours is replaced,
// a real step change (the price stays at its new level) is never touched.
import { describe, expect, it } from "vitest";
import { fixOneDayGlitches } from "../../engine/index.ts";

describe("fixOneDayGlitches", () => {
  it("replaces a one-day spike (zebec-network 2026-02-19 shape) by the neighbours' geometric mean", () => {
    const row = Float64Array.from([0.0021, 0.00202, 6.60021, 0.00214, 0.0022]);
    const hits = fixOneDayGlitches(row);
    expect(hits.map((h) => h.day)).toEqual([2]);
    expect(row[2]).toBeCloseTo(Math.sqrt(0.00202 * 0.00214), 12);
    expect([row[0], row[1], row[3], row[4]]).toEqual([0.0021, 0.00202, 0.00214, 0.0022]);
  });

  it("replaces a one-day crash print too", () => {
    const row = Float64Array.from([0.15, 0.149356, 9.99736e-10, 0.158111, 0.16]);
    expect(fixOneDayGlitches(row).map((h) => h.day)).toEqual([2]);
    expect(row[2]).toBeGreaterThan(0.14);
  });

  it("keeps a real step change, a 10x move, and a spike whose neighbours disagree", () => {
    const step = Float64Array.from([1, 1, 1, 50, 50, 50]);
    const tenX = Float64Array.from([1, 1, 10, 1, 1]);
    const apart = Float64Array.from([1, 1, 100, 3, 3]);
    const before = [step, tenX, apart].map((r) => Array.from(r));
    expect(fixOneDayGlitches(step)).toEqual([]);
    expect(fixOneDayGlitches(tenX)).toEqual([]);
    expect(fixOneDayGlitches(apart)).toEqual([]);
    expect([step, tenX, apart].map((r) => Array.from(r))).toEqual(before);
  });

  it("leaves gaps and back-to-back glitches alone", () => {
    const gap = Float64Array.from([1, NaN, 100, 1, 1]);
    const pair = Float64Array.from([1, 1, 100, 1, 100, 1, 1]);
    expect(fixOneDayGlitches(gap)).toEqual([]);
    expect(fixOneDayGlitches(pair)).toEqual([]);
  });
});
