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

export interface RawDataset {
  version: VersionFile;
  universe: UniverseCoin[];
  ranks: RanksFile;
  prices: PricesFile;
}

export type FaultKind = "gap" | "unranked" | "dead" | "fetch_failed" | "dup" | "no_ranks";

export interface Fault {
  kind: FaultKind;
  coin?: string;
  date?: string;
  text: string;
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
  incomplete: boolean;
}

export type StrategyName = "top-volume" | "top-mcap" | "fixed";
/** exit: sell at death_price on death_date (headline, lower bound). zero: mark to zero at death (upper bound). */
export type DeathMode = "exit" | "zero";

export interface RunOptions {
  strategy: StrategyName;
  n?: number;
  /** Cost per side in basis points (DEX fee + slippage). Default 50. */
  costBps?: number;
  deathMode?: DeathMode;
  /** For strategy "fixed": coin ids, symbols or Solana addresses. */
  fixed?: string[];
  startDate?: string;
  endDate?: string;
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
}

export interface CompareResult {
  options: Required<Omit<RunOptions, "fixed" | "startDate" | "endDate">> & { fixed: string[] };
  survivors: RunResult;
  graveyard: RunResult;
  /** graveyard.totalReturn - survivors.totalReturn (fraction; x100 = percentage points). */
  gap: number;
  deadCoins: DeadCoin[];
  incomplete: boolean;
  dataVersion: number | string;
}
