// T2 (fable/IDEA.md TEST PLAN): hard faults. Each case must be marked per DATA-PLAN.md section 8,
// no coin is silently dropped, and the run completes with a fault table.
import { describe, expect, it } from "vitest";
import { formatSummary, loadDataset, runCompare, type RawDataset } from "../../engine/index.ts";
import { WINDOW, coin, series, weeklyRanks } from "./helpers.ts";

const texts = (faults: { text: string }[]) => faults.map((f) => f.text);
const eq = (r: { equity: { date: string; value: number }[] }, date: string) => r.equity.find((p) => p.date === date)!.value;

describe("T2 (a) 7-day gap in a held coin", () => {
  // Day offsets from 2025-01-05: 3 = 01-08 ... 9 = 01-14 are missing (7 days, includes Sunday 01-12 and Monday 01-13).
  const gap: Record<number, number | null> = { 3: null, 4: null, 5: null, 6: null, 7: null, 8: null, 9: null };
  for (let d = 10; d < 22; d++) gap[d] = 20; // A doubles after the gap
  const raw: RawDataset = {
    version: { version: 1, window: WINDOW, fetch_failed: [] },
    universe: [coin("a"), coin("b")],
    ranks: weeklyRanks([0, 1]),
    prices: [series(10, gap), series(5)],
  };
  const r = runCompare(loadDataset(raw), { strategy: "top-volume", n: 2, costBps: 0 });

  it("carries the last close through the gap and logs it", () => {
    expect(texts(r.graveyard.faults)).toContain("gap a 2025-01-08..2025-01-14 (7 days, carried)");
    // 01-10 inside the gap: A valued at its 01-07 close (10) -> 0.05 sh * 10 + B 0.5 = 1.0
    expect(eq(r.graveyard, "2025-01-10")).toBeCloseTo(1.0, 12);
  });

  it("marks the coin unranked on the Sunday and keeps holding it (not traded, not dead)", () => {
    expect(texts(r.graveyard.faults)).toContain("unranked a 2025-01-12");
    expect(texts(r.graveyard.faults)).toContain("unranked a 2025-01-13");
    expect(r.graveyard.faults.some((f) => f.kind === "dead")).toBe(false);
    expect(r.graveyard.trades.some((t) => t.coin === "a" && t.date === "2025-01-13")).toBe(false);
    // After the gap A is back at 20: 0.05 sh * 20 + B 0.5 = 1.5
    expect(eq(r.graveyard, "2025-01-15")).toBeCloseTo(1.5, 12);
  });

  it("completes the run to the window end", () => {
    expect(r.graveyard.equity.at(-1)!.date).toBe("2025-01-26");
    expect(r.survivors.equity.at(-1)!.date).toBe("2025-01-26");
  });
});

describe("T2 (b) coin delisted mid-week", () => {
  // d: inactive, dies Wednesday 2025-01-08 at 0.25 (offset 3). Its series keeps trickling after death (as real inactive series do).
  const dPrices = series(0.2, { 0: 1, 1: 1, 2: 0.5, 3: 0.25 });
  const raw: RawDataset = {
    version: { version: 1, window: WINDOW, fetch_failed: [] },
    universe: [coin("a"), coin("d", { status: "inactive", death_date: "2025-01-08", death_price: 0.25, death_reason: "delisted" })],
    ranks: weeklyRanks([1, 0]),
    prices: [series(10), dPrices],
  };
  const ds = loadDataset(raw);
  const exit = runCompare(ds, { strategy: "top-volume", n: 2, costBps: 0 });
  const zero = runCompare(ds, { strategy: "top-volume", n: 2, costBps: 0, deathMode: "zero" });

  it("marks the coin dead at <date> with its last price and sells it there", () => {
    expect(texts(exit.graveyard.faults)).toContain("dead d at 2025-01-08 price 0.25");
    expect(exit.graveyard.deadEvents).toHaveLength(1);
    expect(exit.graveyard.deadEvents[0]!.text).toBe("dead at 2025-01-08, last price 0.25");
    const sell = exit.graveyard.trades.find((t) => t.reason === "death")!;
    expect(sell).toMatchObject({ coin: "d", date: "2025-01-08", side: "sell", price: 0.25 });
    // bought 0.5 at 1.00 -> 0.5 sh; sold at 0.25 -> cash 0.125; A 0.5 -> 0.625
    expect(eq(exit.graveyard, "2025-01-08")).toBeCloseTo(0.625, 12);
    expect(exit.graveyard.deadHeld).toBe(1);
  });

  it("never buys it again and never drops it from the dead list", () => {
    expect(exit.graveyard.trades.filter((t) => t.coin === "d" && t.side === "buy")).toHaveLength(1);
    expect(exit.deadCoins.map((c) => c.id)).toEqual(["d"]);
    expect(exit.deadCoins[0]).toMatchObject({ death_date: "2025-01-08", death_price: 0.25 });
  });

  it("survivors run never sees it; zero mode marks it to zero", () => {
    expect(exit.survivors.trades.some((t) => t.coin === "d")).toBe(false);
    expect(exit.survivors.totalReturn).toBeCloseTo(0, 12);
    expect(eq(zero.graveyard, "2025-01-08")).toBeCloseTo(0.5, 12);
    expect(texts(zero.graveyard.faults)).toContain("dead d at 2025-01-08 price 0.25");
  });
});

describe("T2 (c) coin that failed to fetch after a 429 storm (version.json fetch_failed)", () => {
  const raw: RawDataset = {
    version: { version: 7, window: WINDOW, incomplete: true, fetch_failed: [{ id: "e", reason: "HTTP 429 x6" }] },
    universe: [coin("a"), coin("b"), coin("e", { data: "fetch_failed" })],
    ranks: weeklyRanks([2, 0, 1]),
    prices: [series(10), series(5), null],
  };
  const r = runCompare(loadDataset(raw), { strategy: "top-volume", n: 2, costBps: 0 });

  it("lists it in the fault table, marks the run incomplete and still completes", () => {
    expect(texts(r.graveyard.faults)).toContain("fetch_failed e (HTTP 429 x6)");
    expect(texts(r.survivors.faults)).toContain("fetch_failed e (HTTP 429 x6)");
    expect(texts(r.graveyard.faults)).toContain("unranked e 2025-01-05");
    expect(r.incomplete).toBe(true);
    expect(formatSummary(r)).toContain("INCOMPLETE dataset");
    expect(r.graveyard.equity.at(-1)!.date).toBe("2025-01-26");
    // the next two ranked coins are bought instead; flat prices -> 0%
    expect(r.graveyard.totalReturn).toBeCloseTo(0, 12);
  });
});

describe("T2 (d) duplicated price point", () => {
  const t = (date: string, hour = 0) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), hour);
  const pairs: [number, number][] = [];
  for (let d = 5; d <= 26; d++) pairs.push([t(`2025-01-${String(d).padStart(2, "0")}`), 10]);
  pairs[2] = [t("2025-01-07"), 99]; // first point for 01-07 ...
  pairs.splice(3, 0, [t("2025-01-07", 0), 11]); // ... duplicated: the later point (kept) says 11
  const raw: RawDataset = {
    version: { version: 1, window: WINDOW, fetch_failed: [], dups: [{ id: "b", date: "2025-01-10", removed: 2 }] },
    universe: [coin("a"), coin("b")],
    ranks: weeklyRanks([0, 1]),
    prices: [pairs, series(5)],
  };
  const ds = loadDataset(raw);
  const r = runCompare(ds, { strategy: "top-volume", n: 2, costBps: 0 });

  it("dedupes on (coin, UTC date), keeps the last point and logs the count", () => {
    expect(texts(r.graveyard.faults)).toContain("dup a 2025-01-07 (1 removed)");
    expect(ds.closes[0]![2]).toBe(11);
    // pipeline-side dedupe counts from version.json are shown too
    expect(texts(r.graveyard.faults)).toContain("dup b 2025-01-10 (2 removed)");
  });

  it("uses the kept value and completes", () => {
    // A: 0.05 sh bought at 10 on 01-06; on 01-07 worth 0.05*11 = 0.55, + B 0.5
    expect(eq(r.graveyard, "2025-01-07")).toBeCloseTo(1.05, 12);
    expect(r.graveyard.equity.at(-1)!.date).toBe("2025-01-26");
  });
});

describe("fault table is always present", () => {
  it("is an empty array (not missing) on a clean run", () => {
    const raw: RawDataset = {
      version: { version: 1, window: WINDOW, fetch_failed: [] },
      universe: [coin("a")],
      ranks: weeklyRanks([0]),
      prices: [series(10)],
    };
    const r = runCompare(loadDataset(raw), { strategy: "top-volume", n: 1, costBps: 0 });
    expect(r.graveyard.faults).toEqual([]);
    expect(formatSummary(r)).toContain("(empty)");
  });
});
