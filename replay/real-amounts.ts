// Real-amount replay: the wallet's own buys and sells, rebuilt from the token balance changes in its parsed
// transactions (post - pre per mint, wallet-owned accounts only), each dated by block time and valued at the
// CoinGecko daily close of that day. Return = (sale proceeds + value still held - cost of buys) / cost of buys,
// once for the coins still listed and once with the dead coins kept (held units valued at the death price on the
// death day, or 0 in "zero" mode). Units the wallet held before its oldest fetched signature enter as a labelled
// opening position bought on that day, so the rebuilt history always ends at today's real balance.
import { dayToDate, msToDay } from "../engine/dates.ts";
import type { Dataset, DeathMode } from "../engine/index.ts";
import type { RpcTokenBalance, RpcTransaction } from "./rpc.ts";

export interface Trade {
  mint: string;
  signature: string;
  date: string;
  day: number;
  /** Signed UI units: > 0 bought or received, < 0 sold or sent. */
  units: number;
  /** Close used to value it (USD), or null when no close was near. */
  price: number | null;
}

export interface RealCoinInput {
  mint: string;
  id: string;
  symbol: string;
  coinIndex: number;
  dead: boolean;
  /** Dataset day of death (engine dating), or null. */
  deathDay: number | null;
  deathPrice: number | null;
  /** Today's balance in UI units (from getTokenAccountsByOwner). */
  balance: number;
  /** Close row over the dataset window (dataset closes, gaps filled from the OHLCV proxy). */
  row: Float64Array;
  /** Signatures of the mint's own token accounts (newest first, as fetched) and whether the fetch hit its limit. */
  signatures: string[];
  capped: boolean;
}

export interface RealCoin {
  mint: string;
  id: string;
  symbol: string;
  dead: boolean;
  buys: number;
  sells: number;
  unitsBought: number;
  unitsSold: number;
  /** Units held before the oldest fetched signature (history limit), entered as bought on that day. */
  openingUnits: number;
  openingDate: string | null;
  cost: number;
  proceeds: number;
  endUnits: number;
  endValue: number;
  /** Trades with no close within 7 days (left out of cost and proceeds). */
  unpricedTrades: number;
  /** Trades after the death day, valued at the death value. */
  afterDeathTrades: number;
}

export interface RealView {
  coins: number;
  cost: number;
  proceeds: number;
  endValue: number;
  /** (proceeds + endValue - cost) / cost, or null when nothing was bought at a known price. */
  ret: number | null;
}

export interface RealAmountBacktest {
  basis: "real-amounts";
  startDate: string;
  endDate: string;
  coins: RealCoin[];
  trades: Trade[];
  /** Only coins still listed today (the biased view). */
  survivors: RealView;
  /** Every coin, dead ones kept. */
  all: RealView;
  /** all.ret - survivors.ret, or null. */
  gap: number | null;
  notes: string[];
}

const NEAR_DAYS = 7;

/** Signed UI-unit change per mint for the owner's accounts in one transaction; failed transactions change nothing. */
export function balanceDeltas(tx: RpcTransaction | null, owner: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!tx?.meta || tx.meta.err) return out;
  const sum = (list: RpcTokenBalance[] | undefined, sign: 1 | -1) => {
    for (const b of list ?? []) {
      if (b.owner !== owner) continue;
      const v = Number(b.uiTokenAmount.amount) / 10 ** b.uiTokenAmount.decimals;
      if (Number.isFinite(v)) out.set(b.mint, (out.get(b.mint) ?? 0) + sign * v);
    }
  };
  sum(tx.meta.postTokenBalances, 1);
  sum(tx.meta.preTokenBalances, -1);
  for (const [m, v] of out) if (Math.abs(v) < 1e-12) out.delete(m);
  return out;
}

function priceNear(row: Float64Array, day: number): number | null {
  const d0 = day;
  for (let k = 0; k <= NEAR_DAYS; k++) {
    const back = row[d0 - k];
    if (back !== undefined && !Number.isNaN(back)) return back;
    const fwd = row[d0 + k];
    if (fwd !== undefined && !Number.isNaN(fwd)) return fwd;
  }
  return null;
}

function lastClose(row: Float64Array): number | null {
  for (let d = row.length - 1; d >= 0; d--) if (!Number.isNaN(row[d]!)) return row[d]!;
  return null;
}

export function realAmountBacktest(
  ds: Dataset, owner: string, coins: RealCoinInput[], txs: Map<string, RpcTransaction | null>,
  deathMode: DeathMode = "exit",
): RealAmountBacktest | null {
  const out: RealCoin[] = [];
  const trades: Trade[] = [];
  let startDay = Infinity;
  let unpriced = 0;
  let capped = 0;
  for (const c of coins) {
    const own: Trade[] = [];
    let oldestDay = Infinity;
    for (const sig of new Set(c.signatures)) {
      const tx = txs.get(sig);
      if (!tx?.blockTime) continue;
      const day = msToDay(ds.start, tx.blockTime * 1000);
      oldestDay = Math.min(oldestDay, day);
      const units = balanceDeltas(tx, owner).get(c.mint);
      if (!units) continue;
      own.push({ mint: c.mint, signature: sig, date: dayToDate("1970-01-01", Math.floor(tx.blockTime / 86_400)), day, units, price: null });
    }
    if (own.length === 0 && c.balance <= 0) continue;
    if (c.capped) capped++;
    const net = own.reduce((s, t) => s + t.units, 0);
    // Units held before the fetched history (or received in transactions we did not fetch) enter on the oldest seen day.
    const opening = c.balance - net > 1e-9 * Math.max(1, c.balance) ? c.balance - net : 0;
    const openDay = Number.isFinite(oldestDay) ? oldestDay : ds.days - 1;
    if (opening > 0) own.unshift({ mint: c.mint, signature: "opening", date: dayToDate(ds.start, Math.max(0, openDay)), day: openDay, units: opening, price: null });
    own.sort((a, b) => a.day - b.day);

    const deathValue = c.dead && c.deathDay !== null ? (deathMode === "zero" ? 0 : (c.deathPrice ?? priceNear(c.row, c.deathDay) ?? 0)) : null;
    const coin: RealCoin = {
      mint: c.mint, id: c.id, symbol: c.symbol, dead: c.dead, buys: 0, sells: 0, unitsBought: 0, unitsSold: 0,
      openingUnits: opening, openingDate: opening > 0 ? dayToDate(ds.start, Math.max(0, openDay)) : null,
      cost: 0, proceeds: 0, endUnits: 0, endValue: 0, unpricedTrades: 0, afterDeathTrades: 0,
    };
    let units = 0;
    for (const t of own) {
      const afterDeath = deathValue !== null && c.deathDay !== null && t.day >= c.deathDay;
      t.price = afterDeath ? deathValue : priceNear(c.row, t.day);
      if (afterDeath) coin.afterDeathTrades++;
      units += t.units;
      if (t.signature !== "opening") { if (t.units > 0) { coin.buys++; coin.unitsBought += t.units; } else { coin.sells++; coin.unitsSold -= t.units; } }
      if (t.price === null) { coin.unpricedTrades++; unpriced++; continue; }
      if (t.units > 0) coin.cost += t.units * t.price; else coin.proceeds += -t.units * t.price;
      startDay = Math.min(startDay, t.day);
    }
    coin.endUnits = Math.max(0, units);
    coin.endValue = coin.endUnits * (deathValue ?? lastClose(c.row) ?? 0);
    trades.push(...own);
    out.push(coin);
  }
  if (out.length === 0 || !Number.isFinite(startDay)) return null;

  const view = (list: RealCoin[]): RealView => {
    const cost = list.reduce((s, c) => s + c.cost, 0);
    const proceeds = list.reduce((s, c) => s + c.proceeds, 0);
    const endValue = list.reduce((s, c) => s + c.endValue, 0);
    return { coins: list.length, cost, proceeds, endValue, ret: cost > 0 ? (proceeds + endValue - cost) / cost : null };
  };
  const survivors = view(out.filter((c) => !c.dead));
  const all = view(out);
  const notes = [
    "Real amounts: every buy and sell rebuilt from the token balance changes in the wallet's own transactions, valued at the CoinGecko daily close of its day.",
  ];
  const openings = out.filter((c) => c.openingUnits > 0).length;
  if (openings) notes.push(`${openings} coins hold units older than the fetched history (${capped} hit the signature limit); those units enter as an opening position bought on the oldest fetched day.`);
  if (unpriced) notes.push(`${unpriced} trades had no CoinGecko close within ${NEAR_DAYS} days and are left out of cost and proceeds.`);
  const afterDeath = out.reduce((s, c) => s + c.afterDeathTrades, 0);
  if (afterDeath) notes.push(`${afterDeath} trades came after the coin's death date and are valued at its death ${deathMode === "zero" ? "value (0)" : "price"}.`);
  trades.sort((a, b) => a.day - b.day);
  return {
    basis: "real-amounts",
    startDate: dayToDate(ds.start, Math.max(0, startDay)),
    endDate: ds.end,
    coins: out,
    trades,
    survivors,
    all,
    gap: survivors.ret !== null && all.ret !== null ? all.ret - survivors.ret : null,
    notes,
  };
}
