// Input contract: DATA-PLAN.md section 6 (public/data/*.json) and its "## Changes".

export interface VersionFile {
  version: number | string;
  built_at?: string;
  window: { start: string; end: string };
  counts?: Record<string, unknown>;
  source_calls?: number;
  incomplete?: boolean;
  fetch_failed?: { id: string; reason?: string }[];
  dups?: { id: string; date: string; removed: number }[];
}

export interface UniverseCoin {
  i?: number;
  id: string;
  symbol: string;
  name?: string;
  addr?: string | null;
  status: "active" | "inactive";
  first_date?: string | null;
  death_date?: string | null;
  death_price?: number | null;
  death_reason?: "delisted" | "zombie" | null;
  death_basis?: string | null;
  onchain_last_date?: string | null;
  source?: string;
  data?: string;
}

/** Per Sunday (YYYY-MM-DD): coin indexes ranked by 24h volume and by market cap. */
export type RanksFile =
  | Record<string, { volume?: number[]; market_cap?: number[] }>
  | { date: string; volume?: number[]; market_cap?: number[] }[];

/**
 * Per coin index: [start_day_offset, close|null, close|null, ...] or null (no data).
 * Also accepted (raw form, used by fixtures and for dedupe): an array of [timestamp_ms | "YYYY-MM-DD", close] pairs.
 */
export type PriceEntry = (number | null)[] | [number | string, number | null][] | null;
export type PricesFile = PriceEntry[] | Record<string, PriceEntry>;

/** public/data/longtail.json: coins that are NOT Solana long-tail tokens (STRATEGY.md, axis 1). */
export interface LongtailFile {
  version: number;
  rule: string;
  data_version?: number | string | null;
  checked?: number;
  excluded: { id: string; symbol?: string; status?: string; reason: string }[];
  incomplete?: boolean;
}

export interface RawDataset {
  version: VersionFile;
  universe: UniverseCoin[];
  ranks: RanksFile;
  prices: PricesFile;
  /** Optional: needed only for universeFilter "longtail". */
  longtail?: LongtailFile | null;
}

export type FaultKind = "gap" | "unranked" | "dead" | "fetch_failed" | "dup" | "no_ranks";

export interface Fault {
  kind: FaultKind;
  coin?: string;
  date?: string;
  text: string;
}

export interface Glitch {
  coin: string;
  date: string;
  day: number;
  old: number;
  prev: number;
  next: number;
  fixed: number;
}

export interface Dataset {
  version: VersionFile;
  start: string;
  end: string;
  days: number;
  universe: UniverseCoin[];
  /** closes[i][day] ; NaN = no point that day. */
  closes: Float64Array[];
  firstDay: number[];
  lastDay: number[];
  /** Sunday day index -> ranking lists. */
  ranks: Map<number, { volume: number[]; market_cap: number[] }>;
  /** Faults found while loading (fetch_failed, dup). Copied into every run's fault table. */
  loadFaults: Fault[];
  /** One-day price glitches replaced by the geometric mean of their neighbours (engine/dataset.ts fixOneDayGlitches). */
  glitches: Glitch[];
  incomplete: boolean;
  /** Coin indexes excluded by the long-tail filter, with the reason; null when longtail.json was not given. */
  longtail: { excluded: Map<number, string>; rule: string; version: number } | null;
}

/**
 * top-volume / top-mcap: top N of the weekly list. band-volume: skip the first `skip` (default 50) coins
 * by volume, buy the next N. index-volume: every coin in the weekly top-200 volume list (N ignored).
 */
export type StrategyName = "top-volume" | "top-mcap" | "band-volume" | "index-volume" | "fixed";
/** all: every coin. longtail: coins in longtail.json excluded (stablecoins, wrapped/bridged, non-Solana home chain). */
export type UniverseFilter = "all" | "longtail";
export type SurvivorSet = "listed" | "today-top";
/** exit: sell at death_price on death_date (headline, lower bound). zero: mark to zero at death (upper bound). */
export type DeathMode = "exit" | "zero";

export interface RunOptions {
  strategy: StrategyName;
  n?: number;
  /** Cost per side in basis points (DEX fee + slippage). Default 50. */
  costBps?: number;
  deathMode?: DeathMode;
  /** Default "all". */
  universeFilter?: UniverseFilter;
  /**
   * Who counts as a "survivor" in the biased run. listed (default): every coin still listed on Coingecko today.
   * today-top: only coins in the LAST weekly top-200-by-volume list (the look-ahead list most retail backtests use;
   * DATA-PLAN.md section 1 "TODAY'S-LIST"). The full run is the same in both modes.
   */
  survivorSet?: SurvivorSet;
  /** For strategy "band-volume": coins to skip at the top of the list. Default 50. */
  skip?: number;
  /** For strategy "fixed": coin ids, symbols or Solana addresses. */
  fixed?: string[];
  /** For strategy "fixed": optional entry date (YYYY-MM-DD) per entry of `fixed`, same order. The coin joins the basket at the first rebalance on or after it. */
  fixedFrom?: (string | undefined)[];
  startDate?: string;
  endDate?: string;
  /** Rebalance every N weeks (on Mondays, counted from the first trade Monday). Default 1 = weekly. */
  everyWeeks?: number;
  /** Optional read-only probe (retest/RETEST.md): called before and after each Monday rebalance and once at the end. Never changes results. */
  trace?: (e: TraceEvent) => void;
}

export interface TraceEvent {
  phase: "pre" | "post" | "end";
  day: number;
  date: string;
  cash: number;
  held: { i: number; id: string; shares: number; lastPrice: number }[];
  /** post only: coins bought or kept this Monday. */
  targets?: number[];
  /** post only: ranked, in-universe, alive coins skipped for no Sunday or Monday close. */
  noPrice?: number[];
}

export interface Trade {
  date: string;
  coin: string;
  side: "buy" | "sell";
  qty: number;
  price: number;
  value: number;
  fee: number;
  reason: "rebalance" | "death";
}

export interface DeadEvent {
  coin: string;
  symbol: string;
  date: string;
  price: number;
  /** Value of the position when it died (before fees). */
  value: number;
  text: string;
}

export interface RunResult {
  universe: "survivors" | "graveyard";
  equity: { date: string; value: number }[];
  totalReturn: number;
  maxDrawdown: number;
  deadHeld: number;
  trades: Trade[];
  deadEvents: DeadEvent[];
  faults: Fault[];
}

export interface DeadCoin {
  id: string;
  symbol: string;
  name?: string;
  status: string;
  death_date: string;
  death_price: number | null;
  death_reason: string | null;
  death_basis: string | null;
  /** Error band on the inferred death date: earliest and latest plausible death day (from the dated death, the
   * last CoinGecko price day and the last on-chain trade day, clipped to the dataset end), or null when unknown. */
  death_earliest: string | null;
  death_latest: string | null;
}

export interface CompareResult {
  options: Required<Omit<RunOptions, "fixed" | "fixedFrom" | "startDate" | "endDate" | "trace" | "everyWeeks">> & { fixed: string[] };
  /** Excluded-coin count of the long-tail filter (0 for "all"). */
  filteredOut: number;
  survivors: RunResult;
  graveyard: RunResult;
  /** graveyard.totalReturn - survivors.totalReturn (fraction; x100 = percentage points). */
  gap: number;
  deadCoins: DeadCoin[];
  incomplete: boolean;
  dataVersion: number | string;
}
