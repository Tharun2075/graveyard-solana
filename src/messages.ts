import type { CustomOpts, CustomResult, GridRow, ViewOpts, ViewResult } from "./model.ts";

export type WorkerIn =
  | { type: "init"; grid: GridRow[] }
  | { type: "view"; id: number; opts: ViewOpts }
  | { type: "replay"; id: number; address: string; sample: boolean }
  | { type: "custom"; id: number; opts: CustomOpts };

export interface ReplayCoin {
  id: string; symbol: string; name: string; dead: boolean; status: "active" | "inactive";
  deathDate: string | null; deathReason: string | null; firstSeen: string | null; zeroBalance: boolean; priced: boolean;
}

export interface ReplayView {
  address: string;
  requested: string;
  live: boolean;
  cachedOn: string | null;
  note: string | null;
  tokenAccounts: number;
  byProgram: { token: number; "token-2022": number };
  mints: number;
  untracked: number;
  touched: ReplayCoin[];
  backtest: { startDate: string; endDate: string; coins: number; survivorCoins: number; survivorsReturn: number; allReturn: number; gap: number } | null;
  notes: string[];
}

export type WorkerOut =
  | { type: "ready"; ms: number }
  | { type: "view"; id: number; view: ViewResult; ms: number }
  | { type: "replay-progress"; id: number; stage: string; done: number; total: number }
  | { type: "replay"; id: number; result: ReplayView }
  | { type: "custom"; id: number; result: CustomResult; ms: number }
  | { type: "error"; scope: "data" | "view" | "replay" | "custom"; id?: number; message: string };

/** One row of public/data/graveyard-list.json: id, symbol, name, status (d = delisted, z = still-listed zombie),
 * death basis, death date, last price (USD), drawdown from the window high (fraction). */
export type GraveRow = [string, string, string, "d" | "z", string, string, number | null, number | null];

export interface DataInfo {
  version: number;
  built_at: string;
  window: { start: string; end: string };
  hash: string;
  counts: {
    coins: number; active: number; inactive: number; inactive_with_data: number; dead_delisted: number;
    dead_zombie_listed: number; ranked_coins: number; sundays: number; source_gt: number; min_days_usable: number;
    death_basis: { zombie: number; last_point: number; status_only: number; no_data: number };
  };
  incomplete: boolean;
  longtailExcluded: number;
  longtailChecked: number;
  lastSunday: string | null;
  deadListed: number;
  delistedNoData: number;
}

/** public/data/view-default.json, written by scripts/precompute.mjs. */
export interface Boot {
  generated: string;
  data: DataInfo;
  grid: import("./model.ts").GridRow[];
  view: import("./model.ts").ViewResult;
  /** Figures for the "Can you trust these numbers?" box, copied by scripts/precompute.mjs from retest/results.json. */
  trust: Trust;
  featured: GraveRow[];
}

export interface Trust {
  endUsd: { A: number; B: number; C: number };
  ab: { weeks: number; differ: number; top1: number };
  bc: { weeks: number; differ: number; top1: number };
  delistedHeld: { coins: number; coinWeeks: number; onDeathDay: number };
  recovery: { full: number; half: number; zero: number };
  delisted: { total: number; withHistory: number; noHistory: number };
}
