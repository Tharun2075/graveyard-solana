import { dayIndex, dayToDate, msToDay } from "./dates.ts";
import type { Dataset, Fault, Glitch, PriceEntry, RawDataset } from "./types.ts";

/**
 * Turn the four public/data files into arrays the backtest can index by day.
 * No coin is ever removed here: a coin without prices keeps an all-NaN row,
 * and every fetch_failed / dup case becomes a fault row.
 */
export function loadDataset(raw: RawDataset): Dataset {
  const { version, universe } = raw;
  if (!version?.window?.start || !version.window.end) throw new Error("version.json: window.start/end missing");
  const start = version.window.start;
  const end = version.window.end;
  const days = dayIndex(start, end) + 1;
  if (days <= 0) throw new Error(`version.json: window end ${end} before start ${start}`);
  const loadFaults: Fault[] = [];
  const glitches: Glitch[] = [];

  const closes: Float64Array[] = [];
  const firstDay: number[] = [];
  const lastDay: number[] = [];
  for (let i = 0; i < universe.length; i++) {
    const coin = universe[i]!;
    const row = new Float64Array(days).fill(NaN);
    const entry = priceEntry(raw.prices, i);
    if (entry && entry.length > 0) {
      if (Array.isArray(entry[0])) {
        // Raw [timestamp|date, close] pairs: dedupe on (coin, UTC day), keep the last point.
        const hits = new Set<number>();
        const removedOn = new Map<number, number>();
        for (const pair of entry as [number | string, number | null][]) {
          const [t, close] = pair;
          const d = typeof t === "number" ? msToDay(start, t) : dayIndex(start, t);
          if (d < 0 || d >= days) continue;
          if (hits.has(d)) removedOn.set(d, (removedOn.get(d) ?? 0) + 1);
          hits.add(d);
          row[d] = close == null ? NaN : close;
        }
        for (const [d, removed] of removedOn) {
          const date = dayToDate(start, d);
          loadFaults.push({ kind: "dup", coin: coin.id, date, text: `dup ${coin.id} ${date} (${removed} removed)` });
        }
      } else {
        const flat = entry as (number | null)[];
        const offset = flat[0] ?? 0;
        for (let k = 1; k < flat.length; k++) {
          const d = offset + k - 1;
          if (d < 0 || d >= days) continue;
          const v = flat[k];
          row[d] = v == null ? NaN : v;
        }
      }
    }
    for (const g of fixOneDayGlitches(row)) glitches.push({ coin: coin.id, date: dayToDate(start, g.day), ...g });
    let f = -1;
    let l = -1;
    for (let d = 0; d < days; d++) {
      if (!Number.isNaN(row[d]!)) {
        if (f < 0) f = d;
        l = d;
      }
    }
    closes.push(row);
    firstDay.push(f);
    lastDay.push(l);
  }

  // Dedupe counts the pipeline already applied (raw API duplicates never reach the shipped file).
  for (const dup of version.dups ?? []) {
    loadFaults.push({ kind: "dup", coin: dup.id, date: dup.date, text: `dup ${dup.id} ${dup.date} (${dup.removed} removed)` });
  }
  for (const ff of version.fetch_failed ?? []) {
    const reason = ff.reason ?? "fetch failed";
    loadFaults.push({ kind: "fetch_failed", coin: ff.id, text: `fetch_failed ${ff.id} (${reason})` });
  }

  const ranks = new Map<number, { volume: number[]; market_cap: number[] }>();
  const rankRows = Array.isArray(raw.ranks)
    ? raw.ranks.map((r) => [r.date, r] as const)
    : Object.entries(raw.ranks);
  for (const [date, r] of rankRows) {
    ranks.set(dayIndex(start, date), { volume: r.volume ?? [], market_cap: r.market_cap ?? [] });
  }

  let longtail: Dataset["longtail"] = null;
  if (raw.longtail) {
    const byId = new Map(universe.map((c, i) => [c.id, i] as const));
    const excluded = new Map<number, string>();
    for (const x of raw.longtail.excluded ?? []) {
      const i = byId.get(x.id);
      if (i !== undefined) excluded.set(i, x.reason);
    }
    longtail = { excluded, rule: raw.longtail.rule, version: raw.longtail.version };
  }

  const incomplete = Boolean(version.incomplete) || (version.fetch_failed?.length ?? 0) > 0 || Boolean(raw.longtail?.incomplete);
  return { version, start, end, days, universe, closes, firstDay, lastDay, ranks, loadFaults, glitches, incomplete, longtail };
}

function priceEntry(prices: RawDataset["prices"], i: number): PriceEntry {
  if (Array.isArray(prices)) return prices[i] ?? null;
  return prices[String(i)] ?? null;
}

/** A one-day print this many times above (or below 1/x of) BOTH neighbours is a glitch... */
export const GLITCH_FACTOR = 20;
/** ...but only when the two neighbours agree within 50% (so a real step change is never touched). */
export const GLITCH_NEIGHBOUR_RATIO = 1.5;

/**
 * One-day price glitches (e.g. CoinGecko daily close 0.00202 -> 6.60 -> 0.00214): a close more than GLITCH_FACTOR x
 * above or below both the previous and the next day's close, while those two agree within GLITCH_NEIGHBOUR_RATIO,
 * is replaced in place by the geometric mean of the two neighbours. Detection reads the original row only, so one
 * fix never feeds the next; a point whose neighbour is itself a glitch is left as is. Returns the changed points.
 */
export function fixOneDayGlitches(row: Float64Array): { day: number; old: number; prev: number; next: number; fixed: number }[] {
  const hits: { day: number; old: number; prev: number; next: number; fixed: number }[] = [];
  const isGlitch = (d: number) => {
    const a = row[d - 1]!, v = row[d]!, b = row[d + 1]!;
    if (!(a > 0 && v > 0 && b > 0)) return false;
    if (Math.max(a, b) / Math.min(a, b) > GLITCH_NEIGHBOUR_RATIO) return false;
    return (v > GLITCH_FACTOR * a && v > GLITCH_FACTOR * b) || (v * GLITCH_FACTOR < a && v * GLITCH_FACTOR < b);
  };
  for (let d = 1; d < row.length - 1; d++) {
    if (!isGlitch(d)) continue;
    if ((d >= 2 && isGlitch(d - 1)) || (d + 2 < row.length && isGlitch(d + 1))) continue;
    hits.push({ day: d, old: row[d]!, prev: row[d - 1]!, next: row[d + 1]!, fixed: Math.sqrt(row[d - 1]! * row[d + 1]!) });
  }
  for (const h of hits) row[h.day] = h.fixed;
  return hits;
}
