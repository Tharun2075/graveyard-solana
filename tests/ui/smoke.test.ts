// UI smoke tests: the numbers the page shows by default are the published STRATEGY-RESULTS numbers, and the
// "Download this run" CSV has the documented header. Uses the same view model the page and its worker use.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { loadDataset } from "../../engine/index.ts";
import type { Dataset, RawDataset } from "../../engine/index.ts";
import { computeView, DEFAULT_OPTS, DISCLAIMER, EQUITY_CSV_HEADER, equityCsv, START_USD } from "../../src/model.ts";
import type { GridRow, ViewResult } from "../../src/model.ts";

const root = join(import.meta.dirname, "../..");
const readJson = <T>(f: string): T => JSON.parse(readFileSync(join(root, f), "utf8")) as T;

interface Results { dataHash: string; rows: (GridRow & { survivorSet?: string })[] }
let ds: Dataset;
let results: Results;
let view: ViewResult;

beforeAll(() => {
  const raw: RawDataset = {
    version: readJson("public/data/version.json"),
    universe: readJson("public/data/universe.json"),
    ranks: readJson("public/data/ranks.json"),
    prices: readJson("public/data/prices.json"),
    longtail: readJson("public/data/longtail.json"),
  };
  ds = loadDataset(raw);
  results = readJson<Results>("STRATEGY-RESULTS.json");
  view = computeView(ds, DEFAULT_OPTS, results.rows);
}, 120_000);

const pp = (a: number, b: number) => Math.abs(a - b) * 100;

describe("default view = pre-declared row 39", () => {
  it("is row 39 with the today's-list line from row 46", () => {
    expect(results.dataHash).toBe(readJson<{ content_hash: string }>("public/data/version.json").content_hash);
    expect(view.row).toBe(39);
    expect(view.todayRow).toBe(46);
  });

  it("matches STRATEGY-RESULTS.json to 0.01 pp", () => {
    const r39 = results.rows.find((r) => r.row === 39)!;
    const r46 = results.rows.find((r) => r.row === 46)!;
    expect(pp(view.summary.pit.ret, r39.survivors)).toBeLessThanOrEqual(0.01);
    expect(pp(view.summary.full.ret, r39.all)).toBeLessThanOrEqual(0.01);
    expect(pp(view.summary.today.ret, r46.survivors)).toBeLessThanOrEqual(0.01);
    expect(pp(view.summary.full.ret - view.summary.pit.ret, r39.gap)).toBeLessThanOrEqual(0.01);
    expect(view.deadHeld).toBe(r39.deadHeld);
  });

  it("hero end values equal the retest's exact end values (retest/results.json)", () => {
    const ev = readJson<{ endValuesUsd: { A_todayTop200: number; B_stillListed: number; C_fullHistory: number } }>("retest/results.json").endValuesUsd;
    expect(view.summary.today.endUsd).toBeCloseTo(ev.A_todayTop200, 6);
    expect(view.summary.pit.endUsd).toBeCloseTo(ev.B_stillListed, 6);
    expect(view.summary.full.endUsd).toBeCloseTo(ev.C_fullHistory, 6);
  });

  it("row 21 (long tail, top volume 20) stays reachable as a row and matches", () => {
    const v = computeView(ds, { universeFilter: "longtail", strategy: "top-volume", n: 20, deathMode: "exit" }, results.rows);
    const r21 = results.rows.find((r) => r.row === 21)!;
    expect(v.row).toBe(21);
    expect(v.todayRow).toBe(44);
    expect(pp(v.summary.pit.ret, r21.survivors)).toBeLessThanOrEqual(0.01);
    expect(pp(v.summary.full.ret, r21.all)).toBeLessThanOrEqual(0.01);
  });

  it("starts every line at $10,000 less the opening 50 bps buy, and ends at the summary balance", () => {
    for (const k of ["today", "pit", "full"] as const) {
      expect(view.lines[k][0]).toBeCloseTo(START_USD / 1.005, 6);
      expect(view.lines[k].at(-1)).toBeCloseTo(view.summary[k].endUsd, 6);
    }
  });

  it("row 1 (all coins, top volume 20) is reachable and matches", () => {
    const v = computeView(ds, { universeFilter: "all", strategy: "top-volume", n: 20, deathMode: "exit" }, results.rows);
    const r1 = results.rows.find((r) => r.row === 1)!;
    expect(v.row).toBe(1);
    expect(pp(v.summary.pit.ret, r1.survivors)).toBeLessThanOrEqual(0.01);
    expect(pp(v.summary.full.ret, r1.all)).toBeLessThanOrEqual(0.01);
  });
});

describe("CSV export of the current run", () => {
  it("has the documented header after one comment line", () => {
    const lines = equityCsv(view).trimEnd().split("\n");
    expect(lines[0]!.startsWith("# ")).toBe(true);
    expect(lines[0]).toContain("Data provided by CoinGecko");
    expect(lines[1]).toBe(EQUITY_CSV_HEADER);
    expect(EQUITY_CSV_HEADER).toBe("date,todays_list_usd,point_in_time_survivors_usd,full_history_with_graveyard_usd");
    expect(lines[2]).toBe(`${view.dates[0]},9950.25,9950.25,9950.25`);
    expect(lines.at(-1)!.startsWith(view.dates.at(-1)!)).toBe(true);
    for (const l of lines.slice(2)) expect(l.split(",")).toHaveLength(4);
  });

  it("carries the disclaimer text the page shows", () => {
    expect(DISCLAIMER).toBe("Past performance, not investment advice. Survivorship-corrected results are estimates where price history is incomplete.");
  });
});
