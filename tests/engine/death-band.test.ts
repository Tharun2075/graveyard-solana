// Error band on inferred death dates: earliest = first of (death day, last trade day), latest = last of those and the
// last on-chain activity. Fixture hand3: C delisted, death_date 2025-01-09; window 2025-01-05 .. 2025-01-19.
import { describe, expect, it } from "vitest";
import { dayToDate } from "../../engine/dates.ts";
import { deathBand, deathBandSummary, listDeadCoins, loadDataset } from "../../engine/index.ts";
import type { DeadCoin } from "../../engine/index.ts";
import { bandText } from "../../src/graveyard.tsx";
import { readFixture } from "./helpers.ts";

const ds = loadDataset(readFixture("hand3"));
const c = ds.universe.findIndex((u) => u.id.toLowerCase().includes("c") && u.status === "inactive");

describe("deathBand", () => {
  it("spans the death day and the last trade day of a delisted coin", () => {
    const b = deathBand(ds, c, 4); // 2025-01-09
    const last = dayToDate(ds.start, ds.lastDay[c]!);
    const lo = [last, "2025-01-09"].sort()[0];
    const hi = [last, "2025-01-09"].sort()[1];
    expect(b).toEqual({ death_earliest: lo, death_latest: hi });
  });

  it("stretches the latest day to the last on-chain activity, clipped to the window", () => {
    const u = ds.universe[c]!;
    const saved = u.onchain_last_date;
    try {
      const base = deathBand(ds, c, 4).death_latest!;
      u.onchain_last_date = "2025-01-15";
      expect(deathBand(ds, c, 4).death_latest).toBe([base, "2025-01-15"].sort()[1]);
      u.onchain_last_date = "2030-01-01";
      expect(deathBand(ds, c, 4).death_latest).toBe(ds.end);
    } finally {
      u.onchain_last_date = saved;
    }
  });

  it("is null with no signal at all", () => {
    const fake = { ...ds, lastDay: Int32Array.from(ds.lastDay, () => -1) } as typeof ds;
    expect(deathBand(fake, c, null)).toEqual({ death_earliest: null, death_latest: null });
  });

  it("listDeadCoins carries the band", () => {
    const dead = listDeadCoins(ds).find((d) => d.id === ds.universe[c]!.id)!;
    expect(dead.death_earliest).not.toBeNull();
    expect(dead.death_latest! >= dead.death_earliest!).toBe(true);
  });
});

describe("deathBandSummary and bandText", () => {
  const row = (lo: string | null, hi: string | null) => ({ death_earliest: lo, death_latest: hi }) as DeadCoin;
  it("counts widths and the median", () => {
    const s = deathBandSummary([row("2025-01-01", "2025-01-01"), row("2025-01-01", "2025-01-11"), row("2025-01-01", "2025-06-01"), row(null, null)]);
    expect(s).toEqual({ banded: 3, medianDays: 10, wideOver90: 1 });
  });
  it("shows a range only when it is wider than one day", () => {
    expect(bandText("2025-01-01", "2025-01-11")).toBe("2025-01-01 to 2025-01-11 (10 days)");
    expect(bandText("2025-01-01", "2025-01-01")).toBeNull();
    expect(bandText(null, "2025-01-01")).toBeNull();
  });
});
