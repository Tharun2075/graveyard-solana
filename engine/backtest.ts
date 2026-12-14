import { dayIndex, dayToDate, weekday } from "./dates.ts";
import type {
  CompareResult, Dataset, DeadCoin, DeadEvent, Fault, RunOptions, RunResult, StrategyName, Trade, TraceEvent, UniverseCoin,
} from "./types.ts";

/*
 * THE HONEST CHOICE (DATA-PLAN.md section 7), stated once:
 * - A coin can be bought only if it has a close on the ranking Sunday and on the Monday trade day,
 *   and it is not already dead (death_date after the trade day).
 * - A delisted coin that dies while held is sold at death_price on death_date (minus the sell cost);
 *   the cash waits for the next Monday. Real holders often could not exit at the last quote, so this
 *   is optimistic for the dead coin and the survivorship gap we show is a LOWER BOUND.
 *   deathMode "zero" instead marks the position to zero on death_date (pessimistic upper bound).
 * - Zombies (still listed, dead only by the volume/drawdown rule) are labelled but keep trading at
 *   their market price in both universes, so the headline gap measures delisting bias only.
 * - A gap in a held coin's prices is carried at the last close; a gap never kills a coin by itself.
 *   A held coin with no close on a Monday cannot be traded that Monday: it stays held, valued at its
 *   last close, and the rest of the book is rebalanced around it.
 * - Nothing is removed from history: every coin stays in the universe and every fault is listed.
 * - Equity is marked to market at the end (no final exit cost). Cash earns 0. No leverage, no shorts.
 */

const DEFAULTS = { n: 20, costBps: 50, deathMode: "exit" as const, universeFilter: "all" as const, skip: 50, survivorSet: "listed" as const };

export function runCompare(ds: Dataset, opts: RunOptions): CompareResult {
  const survivors = runBacktest(ds, opts, "survivors");
  const graveyard = runBacktest(ds, opts, "graveyard");
  return {
    options: {
      strategy: opts.strategy,
      n: opts.n ?? DEFAULTS.n,
      costBps: opts.costBps ?? DEFAULTS.costBps,
      deathMode: opts.deathMode ?? DEFAULTS.deathMode,
      universeFilter: opts.universeFilter ?? DEFAULTS.universeFilter,
      survivorSet: opts.survivorSet ?? DEFAULTS.survivorSet,
      skip: opts.strategy === "band-volume" ? (opts.skip ?? DEFAULTS.skip) : 0,
      fixed: opts.fixed ?? [],
    },
    filteredOut: (opts.universeFilter ?? DEFAULTS.universeFilter) === "longtail" ? ds.longtail!.excluded.size : 0,
    survivors,
    graveyard,
    gap: graveyard.totalReturn - survivors.totalReturn,
    deadCoins: listDeadCoins(ds),
    incomplete: ds.incomplete,
    dataVersion: ds.version.version,
  };
}

/** Every coin with a death date (delisted or zombie). Never filtered. */
export function listDeadCoins(ds: Dataset): DeadCoin[] {
  const out: DeadCoin[] = [];
  ds.universe.forEach((c, i) => {
    const death = deathOf(ds, i);
    if (!death && c.status !== "inactive") return;
    out.push({
      id: c.id,
      symbol: c.symbol,
      name: c.name,
      status: c.status,
      death_date: death ? dayToDate(ds.start, death.day) : (c.death_date ?? "unknown"),
      death_price: death ? death.price : (c.death_price ?? null),
      death_reason: c.death_reason ?? (c.status === "inactive" ? "delisted" : null),
      death_basis: c.death_basis ?? null,
      ...deathBand(ds, i, death ? death.day : null),
    });
  });
  return out;
}

/**
 * Error band on a death date. The dated death is an inference, so the band spans every signal that bounds it:
 * earliest = the dated death or the last CoinGecko price day, whichever is first;
 * latest = the dated death, the last price day or the last on-chain trade day (clipped to the dataset end), whichever is last.
 */
export function deathBand(ds: Dataset, i: number, deathDay: number | null): { death_earliest: string | null; death_latest: string | null } {
  const c = ds.universe[i]!;
  const days: number[] = [];
  if (deathDay !== null) days.push(Math.min(deathDay, ds.days - 1));
  if (ds.lastDay[i]! >= 0) days.push(ds.lastDay[i]!);
  const late = [...days];
  if (c.onchain_last_date) {
    const d = dayIndex(ds.start, c.onchain_last_date);
    if (Number.isFinite(d) && d >= 0) late.push(Math.min(d, ds.days - 1));
  }
  if (days.length === 0) return { death_earliest: null, death_latest: null };
  return { death_earliest: dayToDate(ds.start, Math.min(...days)), death_latest: dayToDate(ds.start, Math.max(...late)) };
}

/** Width in days of each known death band, and their median. */
export function deathBandSummary(dead: DeadCoin[]): { banded: number; medianDays: number | null; wideOver90: number } {
  const w = dead
    .filter((d) => d.death_earliest && d.death_latest)
    .map((d) => (Date.parse(d.death_latest!) - Date.parse(d.death_earliest!)) / 86_400_000)
    .sort((a, b) => a - b);
  const medianDays = w.length ? (w.length % 2 ? w[(w.length - 1) / 2]! : (w[w.length / 2 - 1]! + w[w.length / 2]!) / 2) : null;
  return { banded: w.length, medianDays, wideOver90: w.filter((x) => x > 90).length };
}

interface Death { day: number; price: number; forcedExit: boolean }

/** Death of coin i as the engine applies it. Only delisted (inactive) coins force an exit. */
function deathOf(ds: Dataset, i: number): Death | null {
  const c = ds.universe[i]!;
  const forcedExit = c.status === "inactive";
  let day: number;
  if (c.death_date) day = dayIndex(ds.start, c.death_date);
  else if (forcedExit && ds.lastDay[i]! >= 0) day = ds.lastDay[i]!; // pipeline should date it; fall back to last point
  else return null;
  let price = c.death_price ?? NaN;
  if (!Number.isFinite(price)) price = lastCloseAtOrBefore(ds, i, Math.min(day, ds.days - 1));
  return { day, price: Number.isFinite(price) ? price : 0, forcedExit };
}

function lastCloseAtOrBefore(ds: Dataset, i: number, day: number): number {
  const row = ds.closes[i]!;
  for (let d = Math.min(day, ds.days - 1); d >= 0; d--) if (!Number.isNaN(row[d]!)) return row[d]!;
  return NaN;
}

function rankList(ds: Dataset, strategy: StrategyName, sunday: number): number[] | null {
  const r = ds.ranks.get(sunday);
  if (!r) return null;
  return strategy === "top-mcap" ? r.market_cap : r.volume;
}

/** Universe index for a coin id, Solana address or symbol (id/address first), or -1. */
export function resolveCoin(universe: UniverseCoin[], wanted: string): number {
  const key = wanted.trim().toLowerCase();
  if (!key) return -1;
  const i = universe.findIndex((c) => c.id.toLowerCase() === key || (c.addr ?? "").toLowerCase() === key);
  return i >= 0 ? i : universe.findIndex((c) => c.symbol.toLowerCase() === key);
}

function resolveFixed(universe: UniverseCoin[], wanted: string[]): number[] {
  const out: number[] = [];
  for (const w of wanted) {
    const j = resolveCoin(universe, w);
    if (j >= 0 && !out.includes(j)) out.push(j);
  }
  return out;
}

interface Position { shares: number; lastPrice: number; gapFrom: number }

export function runBacktest(ds: Dataset, opts: RunOptions, which: "survivors" | "graveyard"): RunResult {
  const n = opts.n ?? DEFAULTS.n;
  const c = (opts.costBps ?? DEFAULTS.costBps) / 10_000;
  const deathMode = opts.deathMode ?? DEFAULTS.deathMode;
  const filter = opts.universeFilter ?? DEFAULTS.universeFilter;
  if (filter === "longtail" && !ds.longtail) throw new Error("universeFilter longtail needs longtail.json (python3 -m pipeline longtail)");
  const excluded = filter === "longtail" ? ds.longtail!.excluded : new Map<number, string>();
  const skip = opts.strategy === "band-volume" ? Math.max(0, opts.skip ?? DEFAULTS.skip) : 0;
  let todayTop: Set<number> | null = null;
  if (which === "survivors" && (opts.survivorSet ?? DEFAULTS.survivorSet) === "today-top") {
    const lastSunday = Math.max(...ds.ranks.keys());
    todayTop = new Set(ds.ranks.get(lastSunday)?.volume ?? []);
  }
  const inUniverse = (i: number) => !excluded.has(i) && (which === "graveyard" ||
    (todayTop ? todayTop.has(i) : ds.universe[i]!.status !== "inactive"));
  const deaths = ds.universe.map((_, i) => deathOf(ds, i));
  const fixedIdx = opts.strategy === "fixed" ? resolveFixed(ds.universe, opts.fixed ?? []).filter(inUniverse) : [];
  // Entry day per basket coin (first listed date wins when a coin is named twice); absent = from the start.
  const fixedFromDay = new Map<number, number>();
  (opts.fixed ?? []).forEach((w, k) => {
    const j = resolveCoin(ds.universe, w);
    const from = opts.fixedFrom?.[k];
    if (j >= 0 && !fixedFromDay.has(j)) fixedFromDay.set(j, from ? dayIndex(ds.start, from) : -Infinity);
  });

  const startDay = Math.max(0, opts.startDate ? dayIndex(ds.start, opts.startDate) : 0);
  const endDay = Math.min(ds.days - 1, opts.endDate ? dayIndex(ds.start, opts.endDate) : ds.days - 1);
  // First trade Monday whose ranking Sunday is inside the window.
  let firstMonday = Math.max(startDay, 1);
  while (firstMonday <= endDay && weekday(ds.start, firstMonday) !== 1) firstMonday++;
  const every = Math.max(1, Math.floor(opts.everyWeeks ?? 1));

  const faults: Fault[] = [...ds.loadFaults];
  const trades: Trade[] = [];
  const deadEvents: DeadEvent[] = [];
  const equity: { date: string; value: number }[] = [];
  const held = new Map<number, Position>();
  const everHeldDead = new Set<number>();
  let cash = 1;
  const date = (d: number) => dayToDate(ds.start, d);
  const id = (i: number) => ds.universe[i]!.id;
  const trace = (phase: TraceEvent["phase"], d: number, extra: Partial<TraceEvent> = {}) => {
    if (!opts.trace) return;
    const h = [...held].map(([i, p]) => ({ i, id: id(i), shares: p.shares, lastPrice: p.lastPrice }));
    opts.trace({ phase, day: d, date: date(d), cash, held: h, ...extra });
  };

  const closeGap = (i: number, pos: Position, toDay: number) => {
    if (pos.gapFrom < 0) return;
    const len = toDay - pos.gapFrom + 1;
    faults.push({
      kind: "gap", coin: id(i), date: date(pos.gapFrom),
      text: `gap ${id(i)} ${date(pos.gapFrom)}..${date(toDay)} (${len} days, carried)`,
    });
    pos.gapFrom = -1;
  };

  const isDeadBy = (i: number, day: number) => {
    const death = deaths[i];
    return which === "graveyard" && death !== null && death!.forcedExit && death!.day <= day;
  };

  for (let d = firstMonday; d <= endDay; d++) {
    // 1. Deaths first: a delisted coin leaves the book on its death day.
    for (const [i, pos] of held) {
      const death = deaths[i];
      if (which !== "graveyard" || !death || !death.forcedExit || death.day !== d) continue;
      closeGap(i, pos, d - 1);
      const value = pos.shares * death.price;
      const fee = deathMode === "exit" ? value * c : 0;
      if (deathMode === "exit") {
        cash += value - fee;
        trades.push({ date: date(d), coin: id(i), side: "sell", qty: pos.shares, price: death.price, value, fee, reason: "death" });
      }
      const text = `dead ${id(i)} at ${date(d)} price ${death.price}`;
      faults.push({ kind: "dead", coin: id(i), date: date(d), text });
      deadEvents.push({ coin: id(i), symbol: ds.universe[i]!.symbol, date: date(d), price: death.price, value, text: `dead at ${date(d)}, last price ${death.price}` });
      everHeldDead.add(i);
      held.delete(i);
    }

    // 2. Mark held coins (carry the last close through gaps).
    for (const [i, pos] of held) {
      const px = ds.closes[i]![d]!;
      if (Number.isNaN(px)) {
        if (pos.gapFrom < 0) pos.gapFrom = d;
      } else {
        closeGap(i, pos, d - 1);
        pos.lastPrice = px;
      }
    }

    // 3. Monday: rebalance.
    if (weekday(ds.start, d) === 1 && ((d - firstMonday) / 7) % every === 0) rebalance(d);

    let value = cash;
    for (const pos of held.values()) value += pos.shares * pos.lastPrice;
    equity.push({ date: date(d), value });
  }
  for (const [i, pos] of held) closeGap(i, pos, endDay);
  trace("end", endDay);

  function rebalance(d: number) {
    const sunday = d - 1;
    const has = (i: number, day: number) => !Number.isNaN(ds.closes[i]![day] ?? NaN);
    trace("pre", d);
    const noPrice: number[] = [];
    let candidates: number[];
    if (opts.strategy === "fixed") {
      candidates = fixedIdx.filter((i) => (fixedFromDay.get(i) ?? -Infinity) <= d);
    } else {
      const list = rankList(ds, opts.strategy, sunday);
      if (!list) {
        faults.push({ kind: "no_ranks", date: date(sunday), text: `no_ranks ${date(sunday)} (portfolio held)` });
        return;
      }
      candidates = list;
    }
    const targets: number[] = [];
    const cap = opts.strategy === "index-volume" ? Infinity : n;
    let skipped = 0;
    for (const i of candidates) {
      if (targets.length >= cap) break;
      if (i < 0 || i >= ds.universe.length || !inUniverse(i)) continue; // survivors: same order, inactive filtered
      if (skipped < skip) { skipped++; continue; } // band: rank position within this run's visible list
      if (isDeadBy(i, d)) continue;
      const needSunday = opts.strategy !== "fixed";
      if ((needSunday && !has(i, sunday)) || !has(i, d)) {
        faults.push({ kind: "unranked", coin: id(i), date: date(needSunday && !has(i, sunday) ? sunday : d), text: `unranked ${id(i)} ${date(needSunday && !has(i, sunday) ? sunday : d)}` });
        noPrice.push(i);
        continue;
      }
      targets.push(i);
    }

    // Held coins with no close today cannot be traded: they stay as they are.
    const tradable = new Map<number, number>(); // coin -> current value
    for (const [i, pos] of held) {
      if (has(i, d)) tradable.set(i, pos.shares * pos.lastPrice);
      else if (!targets.includes(i)) {
        faults.push({ kind: "unranked", coin: id(i), date: date(d), text: `unranked ${id(i)} ${date(d)}` });
      }
    }
    let V = cash;
    for (const v of tradable.values()) V += v;
    const K = targets.length;
    // Value after costs: V' = V - c * turnover(V'), turnover = sum |V'/K - h_i| over targets + sum h_i over dropped.
    // Solved by fixed-point iteration (contraction factor <= c < 1, converges to machine precision).
    let Vp = V;
    for (let it = 0; it < 60; it++) {
      const t = K > 0 ? Vp / K : 0;
      let turnover = 0;
      for (const i of targets) turnover += Math.abs(t - (tradable.get(i) ?? 0));
      for (const [i, h] of tradable) if (!targets.includes(i)) turnover += h;
      const next = V - c * turnover;
      if (next === Vp) break;
      Vp = next;
    }
    const t = K > 0 ? Vp / K : 0;
    let feeTotal = 0;
    for (const [i, h] of tradable) {
      if (targets.includes(i)) continue;
      const pos = held.get(i)!;
      const fee = h * c;
      feeTotal += fee;
      trades.push({ date: date(d), coin: id(i), side: "sell", qty: pos.shares, price: pos.lastPrice, value: h, fee, reason: "rebalance" });
      held.delete(i);
    }
    for (const i of targets) {
      const px = ds.closes[i]![d]!;
      const h = tradable.get(i) ?? 0;
      const delta = t - h;
      const fee = Math.abs(delta) * c;
      feeTotal += fee;
      if (delta !== 0) {
        trades.push({ date: date(d), coin: id(i), side: delta > 0 ? "buy" : "sell", qty: Math.abs(delta) / px, price: px, value: Math.abs(delta), fee, reason: "rebalance" });
      }
      const pos = held.get(i);
      if (pos) { pos.shares = t / px; pos.lastPrice = px; }
      else held.set(i, { shares: t / px, lastPrice: px, gapFrom: -1 });
    }
    cash = V - feeTotal - K * t;
    if (Math.abs(cash) < 1e-12) cash = 0;
    trace("post", d, { targets: [...targets], noPrice });
  }

  let peak = -Infinity;
  let maxDrawdown = 0;
  for (const p of equity) {
    if (p.value > peak) peak = p.value;
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, 1 - p.value / peak);
  }
  const last = equity.length ? equity[equity.length - 1]!.value : 1;
  return {
    universe: which,
    equity,
    totalReturn: last - 1,
    maxDrawdown,
    deadHeld: everHeldDead.size,
    trades,
    deadEvents,
    faults,
  };
}
