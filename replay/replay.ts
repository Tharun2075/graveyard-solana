// Wallet replay: "of the coins you touched, K are dead; equal-weight hold since first seen: survivors X% vs all Y%".
// Read-only: the wallet address is pasted (or read from a read-only connect); nothing here asks for a signature.
// All return math is the engine's (runCompare, strategy "fixed"); this file only selects the wallet's coins.
import { listDeadCoins, runCompare } from "../engine/index.ts";
import { dateToMs, dayToDate, msToDay } from "../engine/dates.ts";
import type { CompareResult, Dataset, DeadCoin, DeathMode, Fault } from "../engine/index.ts";
import { isSolanaAddress } from "./base58.ts";
import {
  CachedRpc, HttpRpc, RpcHttpError, TOKEN_2022_PROGRAM, TOKEN_PROGRAMS,
} from "./rpc.ts";
import type { CachedWallet, RpcTokenAccount, WalletRpc } from "./rpc.ts";

export const DISCLAIMER = "Past performance, not investment advice.";
export const MAX_SIGNATURES = 200;

export class InvalidAddressError extends Error {
  readonly input: string;
  constructor(input: string) {
    super("Not a Solana address (base58, 32-44 characters, 32 bytes).");
    this.input = input;
    this.name = "InvalidAddressError";
  }
}

export interface ReplayProgress {
  stage: "token-accounts" | "signatures" | "prices" | "backtest";
  done: number;
  total: number;
}

/** Daily candles for a mint: [unix seconds, open, high, low, close, volume][] (GeckoTerminal order, newest first). */
export type OhlcvFetcher = (mint: string, beforeTs?: number) => Promise<number[][] | null>;

export interface ReplayOptions {
  /** RPC endpoint (default "/api/rpc", the site relay; scripts pass a full URL such as PUBLIC_RPC). Ignored when `rpc` is given. */
  endpoint?: string;
  rpc?: WalletRpc;
  /** v2 first-seen dates from getSignaturesForAddress on each matched token account. false = off; number = limit (<= 200). Default 200. */
  signatures?: boolean | number;
  /** Requests per second for the default HttpRpc. Default 4. */
  ratePerSec?: number;
  /** Cached sample wallet used when the live RPC answers 403 or 429. Never presented as live. */
  fallback?: CachedWallet | (() => Promise<CachedWallet>);
  onProgress?: (p: ReplayProgress) => void;
  /** Prices for matched coins whose dataset row has no closes from first-seen on (e.g. the /api/token-ohlcv proxy). */
  ohlcv?: OhlcvFetcher;
  /** At most this many proxy lookups per replay. Default 25. */
  maxOhlcvMints?: number;
  costBps?: number;
  deathMode?: DeathMode;
  /** Clock for tests. */
  now?: () => Date;
}

export interface Holding {
  mint: string;
  program: "token" | "token-2022";
  tokenAccounts: string[];
  /** Raw amount summed over the mint's accounts (base units, decimal string). */
  amount: string;
  decimals: number;
  uiAmount: string;
  zeroBalance: boolean;
}

export interface TouchedCoin {
  mint: string;
  coinIndex: number;
  id: string;
  symbol: string;
  name?: string;
  status: "active" | "inactive";
  dead: boolean;
  deathDate: string | null;
  deathReason: string | null;
  zeroBalance: boolean;
  /** UTC date of the oldest signature seen on the coin's token account(s), or null. */
  firstSeen: string | null;
  /** "signatures": oldest of < limit signatures (account creation). "signatures-capped": limit hit, real first touch is earlier.
   *  "price-start": no signature date, the coin enters at its first price in the dataset. */
  firstSeenBasis: "signatures" | "signatures-capped" | "price-start";
  /** False when the dataset has no close for this coin from first-seen on (it cannot enter the backtest). */
  priced: boolean;
  pricedBy: "dataset" | "dataset+ohlcv" | "none";
}

export interface WalletBacktest {
  startDate: string;
  endDate: string;
  coins: number;
  survivorCoins: number;
  /** Equal weight, weekly rebalance, only coins still listed today (the biased view). */
  survivorsReturn: number;
  /** Same, with every touched coin including the delisted ones (sold at death price on death date). */
  allReturn: number;
  /** allReturn - survivorsReturn (fraction). */
  gap: number;
  compare: CompareResult;
  /** Full-universe faults for the wallet's coins, from each coin's first-seen date on. */
  faults: Fault[];
}

export interface ReplayResult {
  /** The wallet whose numbers these are (the sample wallet when `live` is false). */
  address: string;
  requestedAddress: string;
  live: boolean;
  /** ISO time of the cached RPC answers when `live` is false, else null. */
  cachedOn: string | null;
  fallbackReason: string | null;
  endpoint: string;
  fetchedAt: string;
  tokenAccounts: number;
  byProgram: { token: number; "token-2022": number };
  holdings: Holding[];
  touched: TouchedCoin[];
  /** Mints not in the dataset (not a Coingecko-listed Solana coin, or filtered out of the shipped dataset). */
  untracked: number;
  dead: (DeadCoin & { mint: string; firstSeen: string | null })[];
  backtest: WalletBacktest | null;
  notes: string[];
  disclaimer: string;
  dataVersion: number | string;
}

export async function replayWallet(address: string, ds: Dataset, opts: ReplayOptions = {}): Promise<ReplayResult> {
  const wanted = typeof address === "string" ? address.trim() : "";
  if (!isSolanaAddress(wanted)) throw new InvalidAddressError(String(address));
  const rpc = opts.rpc ?? new HttpRpc({ endpoint: opts.endpoint, ratePerSec: opts.ratePerSec });
  try {
    return await replayWith(rpc, wanted, wanted, ds, opts, null, null);
  } catch (e) {
    if (!(e instanceof RpcHttpError) || ![403, 429, 502, 503].includes(e.status) || !opts.fallback) throw e;
    const cached = typeof opts.fallback === "function" ? await opts.fallback() : opts.fallback;
    const reason = `The Solana RPC relay did not answer (${e.message}); showing the cached sample wallet as fetched on ${cached.fetchedAt.slice(0, 10)}, not live data.`;
    return replayWith(new CachedRpc(cached), cached.address, wanted, ds, opts, cached.fetchedAt, reason);
  }
}

/** Loads public/sample-wallet/wallet.json (browser: same origin). */
export function sampleWalletLoader(url = "/sample-wallet/wallet.json", doFetch: typeof fetch = fetch): () => Promise<CachedWallet> {
  return async () => {
    const r = await doFetch(url);
    if (!r.ok) throw new Error(`sample wallet: HTTP ${r.status}`);
    return (await r.json()) as CachedWallet;
  };
}

/** The price answers stored in a cached wallet, keyed like the proxy's cache (before rounded down to the UTC day). */
export function cachedOhlcv(cached: CachedWallet): OhlcvFetcher | undefined {
  if (!cached.ohlcv) return undefined;
  return async (mint, beforeTs) => {
    const day = beforeTs === undefined ? "" : String(Math.floor(beforeTs) - (Math.floor(beforeTs) % 86_400));
    const pairs = cached.ohlcv?.[mint]?.[day];
    return pairs ? pairs.map(([ts, close]) => [ts, close, close, close, close, 0]) : null;
  };
}

/** Same-origin Pages Function /api/token-ohlcv as an OhlcvFetcher. */
export function proxyOhlcv(base = "", doFetch: typeof fetch = fetch): OhlcvFetcher {
  return async (mint, beforeTs) => {
    const q = new URLSearchParams({ mint });
    if (beforeTs !== undefined) q.set("before", String(Math.floor(beforeTs)));
    const r = await doFetch(`${base}/api/token-ohlcv?${q}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`token-ohlcv: HTTP ${r.status}`);
    const body = (await r.json()) as { ohlcv?: number[][] };
    return body.ohlcv ?? null;
  };
}

async function replayWith(
  rpc: WalletRpc, address: string, requested: string, ds: Dataset, opts: ReplayOptions,
  cachedOn: string | null, fallbackReason: string | null,
): Promise<ReplayResult> {
  const progress = opts.onProgress ?? (() => {});
  const notes: string[] = [];
  const fetchedAt = (opts.now?.() ?? new Date()).toISOString();

  // 1. Token accounts under BOTH token programs, zero balances included.
  const byProgram = { token: 0, "token-2022": 0 };
  const holdingsByMint = new Map<string, Holding & { raw: bigint }>();
  let step = 0;
  for (const programId of TOKEN_PROGRAMS) {
    progress({ stage: "token-accounts", done: step, total: TOKEN_PROGRAMS.length });
    const accounts = await rpc.getTokenAccountsByOwner(address, programId);
    const program = programId === TOKEN_2022_PROGRAM ? "token-2022" : "token";
    byProgram[program] += accounts.length;
    for (const acc of accounts) addHolding(holdingsByMint, acc, program);
    progress({ stage: "token-accounts", done: ++step, total: TOKEN_PROGRAMS.length });
  }
  const holdings: Holding[] = [...holdingsByMint.values()].map(({ raw: _raw, ...h }) => h);
  holdings.sort((a, b) => Number(a.zeroBalance) - Number(b.zeroBalance) || a.mint.localeCompare(b.mint));

  // 2. Match mints to the dataset by Solana address (exact, base58 is case-sensitive).
  const byAddr = new Map<string, number>();
  ds.universe.forEach((c, i) => { if (c.addr) byAddr.set(c.addr, i); });
  const deadById = new Map(listDeadCoins(ds).map((d) => [d.id, d] as const));
  const matched = holdings.filter((h) => byAddr.has(h.mint));
  const untracked = holdings.length - matched.length;

  // 3. v2: first-seen date per matched coin from its token accounts' signatures (oldest of <= limit).
  const limit = opts.signatures === false ? 0 : Math.min(MAX_SIGNATURES, typeof opts.signatures === "number" ? opts.signatures : MAX_SIGNATURES);
  const firstSeen = new Map<string, { ms: number; capped: boolean }>();
  if (limit > 0 && matched.length > 0) {
    const jobs = matched.flatMap((h) => h.tokenAccounts.map((acct) => ({ mint: h.mint, acct })));
    let done = 0;
    progress({ stage: "signatures", done, total: jobs.length });
    for (const job of jobs) {
      let sigs;
      try {
        sigs = await rpc.getSignaturesForAddress(job.acct, limit);
      } catch (e) {
        if (!(e instanceof RpcHttpError)) throw e;
        notes.push(`Signature lookups stopped at ${e.message} after ${done} of ${jobs.length} token accounts; the rest enter at their first price day.`);
        break;
      }
      let oldest = Infinity;
      for (const s of sigs) if (s.blockTime != null && s.blockTime * 1000 < oldest) oldest = s.blockTime * 1000;
      if (Number.isFinite(oldest)) {
        const prev = firstSeen.get(job.mint);
        const capped = sigs.length >= limit;
        if (!prev || oldest < prev.ms) firstSeen.set(job.mint, { ms: oldest, capped: capped || Boolean(prev?.capped) });
      }
      progress({ stage: "signatures", done: ++done, total: jobs.length });
    }
  }

  // 4. Optional price fill from the proxy for coins with no dataset closes from first-seen on.
  const extra = new Map<number, Float64Array>();
  const touched: TouchedCoin[] = matched.map((h) => {
    const i = byAddr.get(h.mint)!;
    const c = ds.universe[i]!;
    const dead = deadById.get(c.id);
    const fs = firstSeen.get(h.mint);
    const basis: TouchedCoin["firstSeenBasis"] = fs ? (fs.capped ? "signatures-capped" : "signatures") : "price-start";
    return {
      mint: h.mint, coinIndex: i, id: c.id, symbol: c.symbol, name: c.name, status: c.status,
      dead: Boolean(dead), deathDate: dead && dead.death_date !== "unknown" ? dead.death_date : null,
      deathReason: dead?.death_reason ?? null, zeroBalance: h.zeroBalance,
      firstSeen: fs ? dayToDate("1970-01-01", Math.floor(fs.ms / 86_400_000)) : null,
      firstSeenBasis: basis, priced: false, pricedBy: "none",
    };
  });
  const entryDay = (t: TouchedCoin) => (t.firstSeen ? Math.max(0, msToDay(ds.start, dateToMs(t.firstSeen))) : 0);
  const hasCloseFrom = (row: Float64Array, from: number) => { for (let d = from; d < row.length; d++) if (!Number.isNaN(row[d]!)) return true; return false; };

  if (opts.ohlcv) {
    const need = touched.filter((t) => entryDay(t) < ds.days && !hasCloseFrom(ds.closes[t.coinIndex]!, entryDay(t)));
    const max = opts.maxOhlcvMints ?? 25;
    if (need.length > max) notes.push(`${need.length - max} coins without dataset prices were not looked up (limit ${max} per replay).`);
    let done = 0;
    for (const t of need.slice(0, max)) {
      progress({ stage: "prices", done, total: Math.min(need.length, max) });
      try {
        const row = await ohlcvRow(opts.ohlcv, t.mint, ds, entryDay(t));
        if (row) extra.set(t.coinIndex, row);
      } catch (e) {
        notes.push(`Price lookup for ${t.symbol} failed (${(e as Error).message}).`);
      }
      progress({ stage: "prices", done: ++done, total: Math.min(need.length, max) });
    }
  }

  // 5. Backtest: the engine's fixed-list strategy over a dataset cut down to the wallet's coins,
  //    each coin's closes starting at its first-seen day (it cannot be bought before you touched it).
  progress({ stage: "backtest", done: 0, total: 1 });
  const rows: { t: TouchedCoin; row: Float64Array }[] = [];
  for (const t of touched) {
    const from = entryDay(t);
    if (from >= ds.days) continue;
    const base = ds.closes[t.coinIndex]!;
    const add = extra.get(t.coinIndex);
    const row = new Float64Array(ds.days).fill(NaN);
    let any = false;
    let usedExtra = false;
    for (let d = from; d < ds.days; d++) {
      let v = base[d]!;
      if (Number.isNaN(v) && add && !Number.isNaN(add[d]!)) { v = add[d]!; usedExtra = true; }
      row[d] = v;
      if (!Number.isNaN(v)) any = true;
    }
    if (!any) continue;
    t.priced = true;
    t.pricedBy = usedExtra ? "dataset+ohlcv" : "dataset";
    rows.push({ t, row });
  }
  const unpriced = touched.filter((t) => !t.priced).length;
  if (unpriced) notes.push(`${unpriced} touched coins have no price from their first-seen day on and are left out of the backtest (still listed above).`);

  let backtest: WalletBacktest | null = null;
  if (rows.length > 0) {
    const sub = subDataset(ds, rows.map((r) => r.t.coinIndex), rows.map((r) => r.row));
    const startDay = Math.min(...sub.firstDay.filter((d) => d >= 0));
    const startDate = dayToDate(ds.start, Math.max(0, startDay - 1));
    const compare = runCompare(sub, {
      strategy: "fixed",
      fixed: sub.universe.map((c) => c.id),
      costBps: opts.costBps,
      deathMode: opts.deathMode,
      startDate,
    });
    const entryById = new Map(rows.map((r) => [r.t.id, dayToDate(ds.start, entryDay(r.t))] as const));
    // Before a coin's first-seen day the engine logs "unranked" for it every Monday: not a data fault, drop those rows.
    const faults = compare.graveyard.faults.filter((f) => !(f.kind === "unranked" && f.coin && f.date && f.date < (entryById.get(f.coin) ?? "")));
    backtest = {
      startDate,
      endDate: ds.end,
      coins: sub.universe.length,
      survivorCoins: sub.universe.filter((c) => c.status !== "inactive").length,
      survivorsReturn: compare.survivors.totalReturn,
      allReturn: compare.graveyard.totalReturn,
      gap: compare.gap,
      compare,
      faults,
    };
  }
  progress({ stage: "backtest", done: 1, total: 1 });

  if (!cachedOn) notes.push("Token accounts closed by the wallet are not returned by the RPC, so coins it fully exited and closed are missing.");
  notes.push("Equal weight, rebalanced weekly (engine strategy \"fixed\"), each coin from the first Monday after it was first seen; delisted coins are sold at their death price on their death date.");

  const dead = touched.filter((t) => t.dead).map((t) => ({ ...deadById.get(t.id)!, mint: t.mint, firstSeen: t.firstSeen }));
  return {
    address,
    requestedAddress: requested,
    live: cachedOn === null,
    cachedOn,
    fallbackReason,
    endpoint: rpc.endpoint,
    fetchedAt: cachedOn ?? fetchedAt,
    tokenAccounts: byProgram.token + byProgram["token-2022"],
    byProgram,
    holdings,
    touched,
    untracked,
    dead,
    backtest,
    notes,
    disclaimer: DISCLAIMER,
    dataVersion: ds.version.version,
  };
}

function addHolding(map: Map<string, Holding & { raw: bigint }>, acc: RpcTokenAccount, program: Holding["program"]) {
  const info = acc.account?.data?.parsed?.info;
  if (!info?.mint || !info.tokenAmount) return;
  const raw = BigInt(info.tokenAmount.amount || "0");
  const prev = map.get(info.mint);
  if (prev) {
    prev.raw += raw;
    prev.tokenAccounts.push(acc.pubkey);
    prev.amount = prev.raw.toString();
    prev.uiAmount = uiAmount(prev.raw, prev.decimals);
    prev.zeroBalance = prev.raw === 0n;
    return;
  }
  map.set(info.mint, {
    mint: info.mint,
    program,
    tokenAccounts: [acc.pubkey],
    amount: raw.toString(),
    decimals: info.tokenAmount.decimals,
    uiAmount: uiAmount(raw, info.tokenAmount.decimals),
    zeroBalance: raw === 0n,
    raw,
  });
}

function uiAmount(raw: bigint, decimals: number): string {
  if (decimals <= 0) return raw.toString();
  const s = raw.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, -decimals);
  const frac = s.slice(-decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

/** Dataset restricted to some coins with replacement close rows; same window, no ranks (fixed strategy needs none). */
function subDataset(ds: Dataset, idx: number[], rows: Float64Array[]): Dataset {
  const universe = idx.map((i) => ds.universe[i]!);
  const ids = new Set(universe.map((c) => c.id));
  const firstDay: number[] = [];
  const lastDay: number[] = [];
  for (const row of rows) {
    let f = -1;
    let l = -1;
    for (let d = 0; d < row.length; d++) if (!Number.isNaN(row[d]!)) { if (f < 0) f = d; l = d; }
    firstDay.push(f);
    lastDay.push(l);
  }
  return {
    ...ds,
    universe,
    closes: rows,
    firstDay,
    lastDay,
    ranks: new Map(),
    loadFaults: ds.loadFaults.filter((f) => !f.coin || ids.has(f.coin)),
  };
}

/** Pages back through daily candles until the entry day is covered (max 4 calls of ~6 months). GeckoTerminal candle D -> day D+1 (DATA-PLAN.md). */
async function ohlcvRow(fetcher: OhlcvFetcher, mint: string, ds: Dataset, fromDay: number): Promise<Float64Array | null> {
  const row = new Float64Array(ds.days).fill(NaN);
  const stopMs = dateToMs(ds.start) + fromDay * 86_400_000;
  let before: number | undefined = Math.floor((dateToMs(ds.end) + 86_400_000) / 1000);
  let any = false;
  for (let page = 0; page < 4 && before !== undefined; page++) {
    const candles = await fetcher(mint, before);
    if (!candles || candles.length === 0) break;
    let oldest = Infinity;
    for (const c of candles) {
      const ts = c[0]!;
      const close = c[4];
      if (ts < oldest) oldest = ts;
      if (close == null || !Number.isFinite(close)) continue;
      const d = msToDay(ds.start, ts * 1000) + 1;
      if (d >= 0 && d < ds.days) { row[d] = close; any = true; }
    }
    before = oldest * 1000 > stopMs ? oldest - 1 : undefined;
  }
  return any ? row : null;
}

