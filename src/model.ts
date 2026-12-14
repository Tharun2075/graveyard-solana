// View model shared by the browser worker, the build-time precompute script and the UI smoke tests.
// All return math is the engine's (runBacktest); this file only picks the three runs and shapes them for the chart.
import { resolveCoin, runBacktest } from "../engine/index.ts";
import type { Dataset, DeathMode, RunResult, StrategyName, UniverseFilter } from "../engine/index.ts";

export const START_USD = 10_000;
export const COST_BPS = 50;
export const BAND_SKIP = 50;
/** Shown on every result view (brief + organiser rules). */
export const DISCLAIMER = "Past performance, not investment advice. Survivorship-corrected results are estimates where price history is incomplete.";

export interface ViewOpts {
  universeFilter: UniverseFilter;
  strategy: Exclude<StrategyName, "fixed">;
  /** 20 | 50 | 100; ignored for index-volume. */
  n: number;
  deathMode: DeathMode;
}

/** Pre-declared row 39 (long tail, whole weekly top 200 by volume, sell at death price); its today's-list line is row 46 (added after results). */
export const DEFAULT_OPTS: ViewOpts = { universeFilter: "longtail", strategy: "index-volume", n: 20, deathMode: "exit" };

export interface GridRow {
  row: number;
  universeFilter: UniverseFilter;
  strategy: string;
  n: number | null;
  deathMode: DeathMode;
  survivorSet?: "today-top";
  added?: boolean;
  survivors: number;
  all: number;
  gap: number;
  deadHeld: number;
  endRatio: number;
}

export interface LineSummary {
  /** Total return as a fraction (-0.9944 = -99.44%). */
  ret: number;
  endUsd: number;
  maxDrawdown: number;
}

export interface DeadHeldEvent { coin: string; symbol: string; date: string; price: number; valueUsd: number }

export interface ViewResult {
  key: string;
  opts: ViewOpts;
  /** Grid row of STRATEGY-RESULTS for the point-in-time pair, or null when the combination is not in the grid. */
  row: number | null;
  /** Grid row whose survivors column is the today's-list line (rows 41-46), or null. */
  todayRow: number | null;
  dates: string[];
  /** USD equity per day (start $10,000), one array per line. */
  lines: { today: number[]; pit: number[]; full: number[] };
  summary: { today: LineSummary; pit: LineSummary; full: LineSummary };
  deadHeld: number;
  deadEvents: DeadHeldEvent[];
  faults: number;
  dataVersion: number | string;
}

export function viewKey(o: ViewOpts): string {
  return `${o.universeFilter}|${o.strategy}|${o.strategy === "index-volume" ? "all" : o.n}|${o.deathMode}`;
}

/** STRATEGY-RESULTS row matching these options (pre-declared rows use survivorSet "listed"). */
export function findRow(grid: GridRow[], o: ViewOpts, survivorSet: "listed" | "today-top"): GridRow | null {
  return grid.find((r) => r.universeFilter === o.universeFilter && r.strategy === o.strategy && r.deathMode === o.deathMode
    && (o.strategy === "index-volume" ? r.n === null : r.n === o.n)
    && ((r.survivorSet ?? "listed") === survivorSet)) ?? null;
}

function summary(r: RunResult): LineSummary {
  return { ret: r.totalReturn, endUsd: (1 + r.totalReturn) * START_USD, maxDrawdown: r.maxDrawdown };
}

export function computeView(ds: Dataset, o: ViewOpts, grid: GridRow[] = []): ViewResult {
  const base = {
    strategy: o.strategy,
    n: o.strategy === "index-volume" ? 200 : o.n,
    costBps: COST_BPS,
    deathMode: o.deathMode,
    universeFilter: o.universeFilter,
    skip: BAND_SKIP,
  };
  const pit = runBacktest(ds, { ...base, survivorSet: "listed" }, "survivors");
  const today = runBacktest(ds, { ...base, survivorSet: "today-top" }, "survivors");
  const full = runBacktest(ds, { ...base, survivorSet: "listed" }, "graveyard");
  const usd = (r: RunResult) => r.equity.map((p) => p.value * START_USD);
  return {
    key: viewKey(o),
    opts: o,
    row: findRow(grid, o, "listed")?.row ?? null,
    todayRow: findRow(grid, o, "today-top")?.row ?? null,
    dates: full.equity.map((p) => p.date),
    lines: { today: usd(today), pit: usd(pit), full: usd(full) },
    summary: { today: summary(today), pit: summary(pit), full: summary(full) },
    deadHeld: full.deadHeld,
    deadEvents: full.deadEvents.map((e) => ({ coin: e.coin, symbol: e.symbol, date: e.date, price: e.price, valueUsd: e.value * START_USD })),
    faults: full.faults.length,
    dataVersion: ds.version.version,
  };
}

/** Weekly equity rows (every Monday plus the last day) as CSV, values in USD from $10,000. */
export const EQUITY_CSV_HEADER = "date,todays_list_usd,point_in_time_survivors_usd,full_history_with_graveyard_usd";

export function equityCsv(v: Pick<ViewResult, "dates" | "lines" | "opts" | "dataVersion">): string {
  const o = v.opts;
  const lines = [
    `# Graveyard backtest, weekly equity from $10,000. universe=${o.universeFilter} strategy=${o.strategy} n=${o.strategy === "index-volume" ? "all" : o.n} death=${o.deathMode} cost=${COST_BPS}bps/side data=v${v.dataVersion}. The first row is after the opening buy fee. Data provided by CoinGecko (https://www.coingecko.com/en/api). Past performance, not investment advice.`,
    EQUITY_CSV_HEADER,
  ];
  const last = v.dates.length - 1;
  v.dates.forEach((d, k) => {
    const monday = new Date(`${d}T00:00:00Z`).getUTCDay() === 1;
    if (!monday && k !== last) return;
    lines.push([d, v.lines.today[k]!.toFixed(2), v.lines.pit[k]!.toFixed(2), v.lines.full[k]!.toFixed(2)].join(","));
  });
  return lines.join("\n") + "\n";
}

/** Rounds a chart series to 8 significant digits (cents stay exact up to $1M) for the precomputed first-paint file. */
export function roundSeries(xs: number[]): number[] {
  return xs.map((x) => Number(x.toPrecision(8)));
}

/** The headline money gap: what $10,000 ends at survivors-only vs with the dead coins kept, and the end-value ratio
 *  (1 + all) / (1 + survivors) - 1 (negative = the dead coins leave less money). */
export interface MoneyGap { survivorsUsd: number; allUsd: number; cut: number }

export function moneyGap(survivors: number, all: number): MoneyGap {
  const survivorsUsd = (1 + survivors) * START_USD;
  const allUsd = (1 + all) * START_USD;
  return { survivorsUsd, allUsd, cut: survivorsUsd > 0 ? allUsd / survivorsUsd - 1 : NaN };
}

/** "12% less" / "8% more" for an end-value ratio. */
export function cutWords(cut: number): string {
  if (!Number.isFinite(cut)) return "n/a";
  return cut <= 0 ? `${Math.round(-cut * 100)}% less` : `${Math.round(cut * 100)}% more`;
}

/** Pre-declared rows only (rows declared before any result: not added, survivor set "listed"). */
export function preDeclared(grid: GridRow[]): GridRow[] {
  return grid.filter((r) => !r.added && !r.survivorSet);
}

/** The pre-declared row where the dead coins cut the ending balance the most (most negative end-value ratio). */
export function maxCutRow(grid: GridRow[]): GridRow | null {
  let best: GridRow | null = null;
  for (const r of preDeclared(grid)) {
    if (!best || moneyGap(r.survivors, r.all).cut < moneyGap(best.survivors, best.all).cut) best = r;
  }
  return best;
}

/** "Try your own rule": every input the trader can pick. Defaults reproduce pre-declared row 39 to the cent. */
export interface CustomOpts {
  universeFilter: UniverseFilter;
  strategy: Exclude<StrategyName, "fixed">;
  /** Coins held; index-volume always holds the whole weekly top 200. */
  n: number;
  /** band-volume only: coins skipped at the top of the volume list. */
  skip: number;
  costBps: number;
  deathMode: DeathMode;
  /** Buy (rebalance) every 1, 2 or 4 weeks, on Mondays. */
  everyWeeks: number;
  /** "" = start / end of the data. */
  startDate: string;
  endDate: string;
  /** Second rule family: your own basket, one "mint, coin id or symbol[, YYYY-MM-DD entry date]" per line. "" = use the rank rule above. */
  basket: string;
}

export const DEFAULT_CUSTOM: CustomOpts = {
  universeFilter: "longtail", strategy: "index-volume", n: 200, skip: BAND_SKIP, costBps: COST_BPS,
  deathMode: "exit", everyWeeks: 1, startDate: "", endDate: "", basket: "",
};

export const BASKET_MAX = 50;

export interface BasketLine {
  /** What the trader typed (mint, coin id or symbol). */
  key: string;
  /** Entry date, YYYY-MM-DD, or "" = from the start. */
  from: string;
}

/** Parses the pasted basket: one coin per line (commas, tabs or spaces split the optional date); "#" starts a comment. */
export function parseBasket(text: string): { lines: BasketLine[]; errors: string[] } {
  const lines: BasketLine[] = [];
  const errors: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.replace(/#.*/, "").trim();
    if (!t) continue;
    const [key, from = "", ...rest] = t.split(/[\s,;]+/);
    if (rest.length) { errors.push(`"${t}": expected "coin, YYYY-MM-DD"`); continue; }
    if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) { errors.push(`"${t}": entry date must be YYYY-MM-DD`); continue; }
    if (lines.length >= BASKET_MAX) { errors.push(`only the first ${BASKET_MAX} coins are used`); break; }
    lines.push({ key: key!, from });
  }
  return { lines, errors };
}

export interface BasketMatch extends BasketLine {
  /** Matched coin, or null when nothing in the dataset has this mint, id or symbol. */
  coin: { id: string; symbol: string; dead: boolean } | null;
}

export function isDefaultCustom(o: CustomOpts): boolean {
  const d = DEFAULT_CUSTOM;
  return o.universeFilter === d.universeFilter && o.strategy === d.strategy && o.costBps === d.costBps
    && o.deathMode === d.deathMode && o.everyWeeks === d.everyWeeks && !o.startDate && !o.endDate && !o.basket.trim();
}

export interface CustomResult extends MoneyGap {
  opts: CustomOpts;
  /** true when the inputs are exactly pre-declared row 39; false = "your rule, not pre-declared". */
  preDeclared: boolean;
  survivors: number;
  all: number;
  deadHeld: number;
  startDate: string;
  endDate: string;
  /** Basket runs only: each pasted line and the coin it matched. */
  basket?: BasketMatch[];
  /** Basket runs only: lines that could not be read. */
  basketErrors?: string[];
}

export function computeCustom(ds: Dataset, o: CustomOpts): CustomResult {
  const parsed = o.basket.trim() ? parseBasket(o.basket) : null;
  if (parsed && !parsed.lines.length) throw new Error(parsed.errors[0] ?? "the basket is empty");
  const basket: BasketMatch[] | undefined = parsed?.lines.map((l) => {
    const i = resolveCoin(ds.universe, l.key);
    const c = i >= 0 ? ds.universe[i]! : null;
    return { ...l, coin: c ? { id: c.id, symbol: c.symbol, dead: c.status === "inactive" } : null };
  });
  if (basket && !basket.some((b) => b.coin)) throw new Error("none of the basket lines match a coin in the data (use the token mint address to be exact)");
  const run = {
    // A basket holds exactly the pasted coins (equal weight, rebalanced on the buy day), on every Solana coin.
    ...(parsed ? { strategy: "fixed" as const, fixed: parsed.lines.map((l) => l.key), fixedFrom: parsed.lines.map((l) => l.from || undefined), universeFilter: "all" as const }
      : { strategy: o.strategy, universeFilter: o.universeFilter }),
    n: parsed ? BASKET_MAX : o.strategy === "index-volume" ? 200 : o.n,
    costBps: o.costBps,
    deathMode: o.deathMode,
    skip: o.skip,
    everyWeeks: o.everyWeeks,
    survivorSet: "listed" as const,
    ...(o.startDate ? { startDate: o.startDate } : {}),
    ...(o.endDate ? { endDate: o.endDate } : {}),
  };
  const surv = runBacktest(ds, run, "survivors");
  const full = runBacktest(ds, run, "graveyard");
  return {
    ...moneyGap(surv.totalReturn, full.totalReturn),
    opts: o,
    preDeclared: isDefaultCustom(o),
    survivors: surv.totalReturn,
    all: full.totalReturn,
    deadHeld: full.deadHeld,
    startDate: full.equity[0]?.date ?? "",
    endDate: full.equity[full.equity.length - 1]?.date ?? "",
    ...(parsed ? { basket, basketErrors: parsed.errors } : {}),
  };
}

/** Pre-declared grid row these inputs reproduce, or null (other cost, frequency, dates, N or skip). */
export function gridRowFor(grid: GridRow[], o: CustomOpts): GridRow | null {
  if (o.basket.trim() || o.costBps !== COST_BPS || o.everyWeeks !== 1 || o.startDate || o.endDate) return null;
  if (o.strategy === "band-volume" && o.skip !== BAND_SKIP) return null;
  return findRow(grid, { universeFilter: o.universeFilter, strategy: o.strategy, n: o.n, deathMode: o.deathMode }, "listed");
}
