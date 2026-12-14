// "Try your own rule": the default inputs reproduce pre-declared row 39 to the cent; any other cost, frequency or
// date range is not a grid row and is labelled "your rule, not pre-declared".
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { loadDataset } from "../../engine/index.ts";
import type { Dataset, RawDataset } from "../../engine/index.ts";
import { computeCustom, DEFAULT_CUSTOM, gridRowFor, isDefaultCustom, START_USD } from "../../src/model.ts";
import type { CustomResult, GridRow } from "../../src/model.ts";

const root = join(import.meta.dirname, "../..");
const readJson = <T>(f: string): T => JSON.parse(readFileSync(join(root, f), "utf8")) as T;

let ds: Dataset;
let rows: GridRow[];
let def: CustomResult;

beforeAll(() => {
  const raw: RawDataset = {
    version: readJson("public/data/version.json"),
    universe: readJson("public/data/universe.json"),
    ranks: readJson("public/data/ranks.json"),
    prices: readJson("public/data/prices.json"),
    longtail: readJson("public/data/longtail.json"),
  };
  ds = loadDataset(raw);
  rows = readJson<{ rows: GridRow[] }>("STRATEGY-RESULTS.json").rows;
  def = computeCustom(ds, DEFAULT_CUSTOM);
}, 120_000);

describe("try your own rule", () => {
  it("default inputs are pre-declared row 39", () => {
    expect(isDefaultCustom(DEFAULT_CUSTOM)).toBe(true);
    expect(def.preDeclared).toBe(true);
    expect(gridRowFor(rows, DEFAULT_CUSTOM)?.row).toBe(39);
  });

  it("default inputs reproduce row 39 to the cent", () => {
    const r39 = rows.find((r) => r.row === 39)!;
    expect(def.survivorsUsd.toFixed(2)).toBe(((1 + r39.survivors) * START_USD).toFixed(2));
    expect(def.allUsd.toFixed(2)).toBe(((1 + r39.all) * START_USD).toFixed(2));
    expect(def.cut).toBeCloseTo(r39.endRatio as number, 9);
  });

  it("every 2 weeks is a different, not pre-declared rule", () => {
    const o = { ...DEFAULT_CUSTOM, everyWeeks: 2 };
    const r = computeCustom(ds, o);
    expect(r.preDeclared).toBe(false);
    expect(gridRowFor(rows, o)).toBeNull();
    expect(r.survivorsUsd.toFixed(2)).not.toBe(def.survivorsUsd.toFixed(2));
  });

  it("other cost or dates are not pre-declared", () => {
    expect(gridRowFor(rows, { ...DEFAULT_CUSTOM, costBps: 10 })).toBeNull();
    const mid = new Date((Date.parse(def.startDate) + Date.parse(def.endDate)) / 2).toISOString().slice(0, 10);
    const o = { ...DEFAULT_CUSTOM, startDate: mid };
    expect(gridRowFor(rows, o)).toBeNull();
    const r = computeCustom(ds, o);
    expect(r.preDeclared).toBe(false);
    expect(r.startDate >= mid).toBe(true);
  });
});
