// Long-tail universe filter and the band / index strategies (STRATEGY.md axes 1 and 2).
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatSummary, loadDataset, runCompare, type RawDataset } from "../../engine/index.ts";
import { WINDOW, coin, series, weeklyRanks } from "./helpers.ts";

const held = (r: { trades: { coin: string; side: string; date: string }[] }, date: string) =>
  r.trades.filter((t) => t.date === date && t.side === "buy").map((t) => t.coin).sort();

// usdc (stable, excluded), sol (major, excluded), m1/m2 memes, d dead meme (delisted 2025-01-08 at 0.1).
function raw(withLongtail = true): RawDataset {
  return {
    version: { version: 1, window: WINDOW, fetch_failed: [] },
    universe: [
      coin("usdc"), coin("sol"), coin("m1"), coin("m2"),
      coin("d", { status: "inactive", death_date: "2025-01-08", death_price: 0.1, death_reason: "delisted" }),
    ],
    ranks: weeklyRanks([0, 1, 4, 2, 3]),
    prices: [series(1), series(100), series(10), series(5), series(1, { 3: 0.1 })],
    longtail: withLongtail
      ? { version: 1, rule: "test rule", excluded: [{ id: "usdc", reason: "category Stablecoins" }, { id: "sol", reason: "home chain native (no platform)" }] }
      : null,
  };
}

describe("universe filter longtail", () => {
  const ds = loadDataset(raw());
  it("removes excluded coins from both runs, so the dead meme enters the top 2", () => {
    const all = runCompare(ds, { strategy: "top-volume", n: 2, costBps: 0 });
    const lt = runCompare(ds, { strategy: "top-volume", n: 2, costBps: 0, universeFilter: "longtail" });
    expect(held(all.graveyard, "2025-01-06")).toEqual(["sol", "usdc"]);
    expect(all.gap).toBeCloseTo(0, 12);
    expect(held(lt.graveyard, "2025-01-06")).toEqual(["d", "m1"]);
    expect(held(lt.survivors, "2025-01-06")).toEqual(["m1", "m2"]);
    expect(lt.graveyard.deadHeld).toBe(1);
    // d: 0.5 bought at 1, sold at 0.1 on 01-08 -> 0.05; m1 flat -> graveyard ends 0.55 before the next rebalances
    expect(lt.graveyard.totalReturn).toBeLessThan(lt.survivors.totalReturn);
    expect(lt.filteredOut).toBe(2);
    expect(formatSummary(lt)).toContain("universe=longtail (2 coins excluded)");
  });

  it("throws when longtail.json is missing, never silently runs unfiltered", () => {
    const bare = loadDataset(raw(false));
    expect(() => runCompare(bare, { strategy: "top-volume", n: 2, universeFilter: "longtail" })).toThrow(/longtail/);
  });
});

describe("band-volume and index-volume", () => {
  const ds = loadDataset(raw());
  it("band skips the first `skip` coins of the run's visible list", () => {
    const r = runCompare(ds, { strategy: "band-volume", n: 1, skip: 1, costBps: 0, universeFilter: "longtail" });
    expect(held(r.graveyard, "2025-01-06")).toEqual(["m1"]); // visible: d, m1, m2 -> skip d
    expect(held(r.survivors, "2025-01-06")).toEqual(["m2"]); // visible: m1, m2 -> skip m1
    expect(r.options.skip).toBe(1);
  });
  it("index buys every coin in the weekly list, N ignored", () => {
    const r = runCompare(ds, { strategy: "index-volume", n: 1, costBps: 0 });
    expect(held(r.graveyard, "2025-01-06")).toEqual(["d", "m1", "m2", "sol", "usdc"]);
    expect(held(r.survivors, "2025-01-06")).toEqual(["m1", "m2", "sol", "usdc"]);
  });
});

describe("CLI shows the filter flag", () => {
  it("--filter longtail is accepted and printed; bad values are refused", () => {
    const dir = mkdtempSync(join(tmpdir(), "gy-lt-"));
    const r = raw();
    for (const [f, v] of Object.entries({ "version.json": r.version, "universe.json": r.universe, "ranks.json": r.ranks, "prices.json": r.prices, "longtail.json": r.longtail })) {
      writeFileSync(join(dir, f), JSON.stringify(v));
    }
    const cli = join(import.meta.dirname, "../../cli.mjs");
    const out = execFileSync(process.execPath, [cli, "--data", dir, "--strategy", "top-volume", "--n", "2", "--filter", "longtail"], { encoding: "utf8" });
    expect(out).toContain("universe=longtail (2 coins excluded)");
    expect(execFileSync(process.execPath, [cli, "--help"], { encoding: "utf8" })).toContain("--filter all|longtail");
    expect(() => execFileSync(process.execPath, [cli, "--data", dir, "--filter", "majors"], { stdio: "pipe" })).toThrow();
  });
});

describe("survivorSet today-top (look-ahead list)", () => {
  // m2 is in the last weekly list only; m1 dropped out of it. today-top survivors may only ever buy m2.
  const r0 = raw();
  r0.ranks = {
    "2025-01-05": { volume: [2, 3], market_cap: [2, 3] },
    "2025-01-12": { volume: [2, 3], market_cap: [2, 3] },
    "2025-01-19": { volume: [3], market_cap: [3] },
  };
  const ds = loadDataset(r0);
  it("restricts only the survivors run to the last weekly top list", () => {
    const listed = runCompare(ds, { strategy: "top-volume", n: 1, costBps: 0 });
    const top = runCompare(ds, { strategy: "top-volume", n: 1, costBps: 0, survivorSet: "today-top" });
    expect(held(listed.survivors, "2025-01-06")).toEqual(["m1"]);
    expect(held(top.survivors, "2025-01-06")).toEqual(["m2"]);
    expect(held(top.graveyard, "2025-01-06")).toEqual(held(listed.graveyard, "2025-01-06"));
    expect(top.graveyard.totalReturn).toBe(listed.graveyard.totalReturn);
    expect(formatSummary(top)).toContain("today's top-200 list, look-ahead");
  });
});
