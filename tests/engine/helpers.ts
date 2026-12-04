import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { RawDataset, UniverseCoin } from "../../engine/index.ts";

export const FIXTURES = join(import.meta.dirname, "fixtures");

export function readFixture(name: string): RawDataset {
  const dir = join(FIXTURES, name);
  const read = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
  return { version: read("version.json"), universe: read("universe.json"), ranks: read("ranks.json"), prices: read("prices.json") };
}

/** Three-week window: Sundays 01-05, 01-12, 01-19; trade Mondays 01-06, 01-13, 01-20; ends 01-26. */
export const WINDOW = { start: "2025-01-05", end: "2025-01-26" };
export const DAYS = 22;

export function coin(id: string, extra: Partial<UniverseCoin> = {}): UniverseCoin {
  return { id, symbol: id.toUpperCase(), name: id, addr: null, status: "active", death_date: null, death_price: null, death_reason: null, ...extra };
}

/** Constant price for every day of the window, then overrides by day offset (null = missing point). */
export function series(base: number, overrides: Record<number, number | null> = {}): (number | null)[] {
  const out: (number | null)[] = [0];
  for (let d = 0; d < DAYS; d++) out.push(d in overrides ? overrides[d]! : base);
  return out;
}

export function weeklyRanks(volume: number[], market_cap: number[] = volume) {
  return {
    "2025-01-05": { volume, market_cap },
    "2025-01-12": { volume, market_cap },
    "2025-01-19": { volume, market_cap },
  };
}
