// "Your own basket" (second rule family of "Try your own rule"): a pasted list of mints, coin ids or symbols with
// optional entry dates runs as an equal-weight fixed basket on both universes and is never called pre-declared.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { loadDataset, runBacktest } from "../../engine/index.ts";
import type { Dataset, RawDataset } from "../../engine/index.ts";
import { computeCustom, DEFAULT_CUSTOM, gridRowFor, parseBasket } from "../../src/model.ts";
import type { GridRow } from "../../src/model.ts";
import { SAMPLE_BASKET } from "../../src/own-rule.tsx";

const root = join(import.meta.dirname, "../..");
const readJson = <T>(f: string): T => JSON.parse(readFileSync(join(root, f), "utf8")) as T;
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const DEAD = "oxynABVJXUEc9PLNx4m1XVdiFtRhStzRXG1G6qosni1"; // 0xy, delisted 2026-04-02

let ds: Dataset;
let rows: GridRow[];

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
}, 120_000);

describe("parseBasket", () => {
  it("reads mint, id or symbol with an optional date, skips comments and bad lines", () => {
    const p = parseBasket(`# my picks\n${BONK}\nJUP, 2025-03-03\n\nwif\t2025-02-03\nbad, 3/4/2025\na b c`);
    expect(p.lines).toEqual([{ key: BONK, from: "" }, { key: "JUP", from: "2025-03-03" }, { key: "wif", from: "2025-02-03" }]);
    expect(p.errors).toHaveLength(2);
  });
});

describe("your own basket", () => {
  it("the 3-coin sample basket replays on both universes with honest labels", () => {
    const r = computeCustom(ds, { ...DEFAULT_CUSTOM, basket: SAMPLE_BASKET });
    expect(r.preDeclared).toBe(false);
    expect(gridRowFor(rows, r.opts)).toBeNull();
    expect(r.basket!.map((b) => b.coin?.id)).toEqual(["bonk", "jupiter-exchange-solana", "0xy"]);
    expect(r.basket![2]!.coin!.dead).toBe(true);
    expect(r.deadHeld).toBe(1); // 0xy is held only in the full run
    expect(r.survivors).not.toBeCloseTo(r.all, 6);
    expect(Number.isFinite(r.survivorsUsd) && Number.isFinite(r.allUsd)).toBe(true);
  });

  it("the still-listed run equals a plain bonk + JUP basket", () => {
    const r = computeCustom(ds, { ...DEFAULT_CUSTOM, basket: SAMPLE_BASKET });
    const plain = runBacktest(ds, { strategy: "fixed", fixed: [BONK, "JUP"], n: 50, costBps: 50, universeFilter: "all" }, "survivors");
    expect(r.survivors).toBeCloseTo(plain.totalReturn, 12);
  });

  it("an entry date delays the first buy of that coin", () => {
    const run = runBacktest(ds, { strategy: "fixed", fixed: [BONK, DEAD], fixedFrom: [undefined, "2025-10-06"], n: 50, costBps: 50 }, "graveyard");
    const firstDead = run.trades.find((t) => t.coin === "0xy" && t.side === "buy");
    expect(firstDead!.date >= "2025-10-06").toBe(true);
    expect(run.trades[0]!.coin).toBe("bonk");
  });

  it("unknown coins are reported, not silently dropped; an all-unknown basket is an error", () => {
    const r = computeCustom(ds, { ...DEFAULT_CUSTOM, basket: `${BONK}\nnot-a-real-coin-xyz` });
    expect(r.basket![1]!.coin).toBeNull();
    expect(() => computeCustom(ds, { ...DEFAULT_CUSTOM, basket: "not-a-real-coin-xyz" })).toThrow(/none of the basket lines/);
  });
});
