// Runs the engine off the main thread: loads the static dataset once, then answers view and wallet-replay requests.
// Only same-origin static files, our own /api/token-ohlcv and our read-only Solana RPC relay /api/rpc are fetched. No key exists here.
import { loadDataset } from "../engine/index.ts";
import type { Dataset, RawDataset } from "../engine/index.ts";
import { CachedRpc, InvalidAddressError, cachedOhlcv, proxyOhlcv, replayWallet } from "../replay/index.ts";
import type { CachedWallet, ReplayResult } from "../replay/index.ts";
import { computeCustom, computeView } from "./model.ts";
import type { CustomOpts, GridRow, ViewOpts } from "./model.ts";
import type { ReplayView, WorkerIn, WorkerOut } from "./messages.ts";

const post = (m: WorkerOut) => (self as unknown as { postMessage(m: WorkerOut): void }).postMessage(m);
let dsPromise: Promise<Dataset> | null = null;
let grid: GridRow[] = [];
let sample: Promise<CachedWallet> | null = null;

async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return (await r.json()) as T;
}

function dataset(): Promise<Dataset> {
  if (!dsPromise) {
    const t0 = performance.now();
    dsPromise = (async () => {
      const [version, universe, ranks, prices, longtail] = await Promise.all([
        getJson<RawDataset["version"]>("/data/version.json"),
        getJson<RawDataset["universe"]>("/data/universe.json"),
        getJson<RawDataset["ranks"]>("/data/ranks.json"),
        getJson<RawDataset["prices"]>("/data/prices.json"),
        getJson<RawDataset["longtail"]>("/data/longtail.json"),
      ]);
      const ds = loadDataset({ version, universe, ranks, prices, longtail });
      post({ type: "ready", ms: Math.round(performance.now() - t0) });
      return ds;
    })();
    dsPromise.catch((e: unknown) => post({ type: "error", scope: "data", message: (e as Error).message }));
  }
  return dsPromise;
}

function sampleWallet(): Promise<CachedWallet> {
  sample ??= getJson<CachedWallet>("/sample-wallet/wallet.json");
  return sample;
}

function shape(r: ReplayResult, note: string | null): ReplayView {
  const bt = r.backtest;
  return {
    address: r.address,
    requested: r.requestedAddress,
    live: r.live,
    cachedOn: r.cachedOn,
    note: note ?? r.fallbackReason,
    tokenAccounts: r.tokenAccounts,
    byProgram: r.byProgram,
    mints: r.holdings.length,
    untracked: r.untracked,
    touched: r.touched.map((t) => ({ id: t.id, symbol: t.symbol, name: t.name ?? t.symbol, dead: t.dead, status: t.status,
      deathDate: t.deathDate, deathReason: t.deathReason, deathEarliest: t.deathEarliest, deathLatest: t.deathLatest, firstSeen: t.firstSeen, zeroBalance: t.zeroBalance, priced: t.priced })),
    backtest: bt ? { startDate: bt.startDate, endDate: bt.endDate, coins: bt.coins, survivorCoins: bt.survivorCoins,
      survivorsReturn: bt.survivorsReturn, allReturn: bt.allReturn, gap: bt.gap } : null,
    real: r.real ? {
      startDate: r.real.startDate, endDate: r.real.endDate, coins: r.real.coins.length,
      deadCoins: r.real.coins.filter((c) => c.dead).length,
      buys: r.real.coins.reduce((s, c) => s + c.buys, 0), sells: r.real.coins.reduce((s, c) => s + c.sells, 0),
      openingCoins: r.real.coins.filter((c) => c.openingUnits > 0).length,
      survivors: r.real.survivors, all: r.real.all, gap: r.real.gap,
    } : null,
    basis: r.basis,
    notes: r.notes,
  };
}

async function replay(id: number, address: string, useSample: boolean) {
  const ds = await dataset();
  const onProgress = (p: { stage: string; done: number; total: number }) => post({ type: "replay-progress", id, ...p });
  const cached = await sampleWallet();
  if (useSample) {
    const r = await replayWallet(cached.address, ds, { rpc: new CachedRpc(cached), ohlcv: cachedOhlcv(cached), onProgress });
    post({ type: "replay", id, result: shape({ ...r, live: false, cachedOn: cached.fetchedAt }, null) });
    return;
  }
  try {
    const r = await replayWallet(address, ds, { fallback: cached, ohlcv: proxyOhlcv(), onProgress });
    post({ type: "replay", id, result: shape(r, null) });
  } catch (e) {
    if (e instanceof InvalidAddressError) {
      post({ type: "error", scope: "replay", id, message: "That is not a Solana address. Paste a base58 wallet address of 32 to 44 characters." });
      return;
    }
    // Network error, CORS refusal or any RPC failure: say so, then show the cached sample wallet (never as live).
    const why = (e as Error).message || "network error";
    const r = await replayWallet(cached.address, ds, { rpc: new CachedRpc(cached), ohlcv: cachedOhlcv(cached), onProgress });
    const note = `The Solana RPC relay did not answer for this address (${why}). Showing the cached sample wallet as fetched on ${cached.fetchedAt.slice(0, 10)}, not live data. Try again in a minute.`;
    post({ type: "replay", id, result: shape({ ...r, live: false, cachedOn: cached.fetchedAt }, note) });
  }
}

self.onmessage = async (ev: MessageEvent<WorkerIn>) => {
  const m = ev.data;
  try {
    if (m.type === "init") {
      grid = m.grid;
      void dataset();
    } else if (m.type === "view") {
      const ds = await dataset();
      const t0 = performance.now();
      const v = computeView(ds, m.opts as ViewOpts, grid);
      post({ type: "view", id: m.id, view: v, ms: Math.round(performance.now() - t0) });
    } else if (m.type === "replay") {
      await replay(m.id, m.address, m.sample);
    } else if (m.type === "custom") {
      const ds = await dataset();
      const t0 = performance.now();
      const result = computeCustom(ds, m.opts as CustomOpts);
      post({ type: "custom", id: m.id, result, ms: Math.round(performance.now() - t0) });
    }
  } catch (e) {
    post({ type: "error", scope: m.type === "replay" || m.type === "custom" ? m.type : "view", id: "id" in m ? m.id : undefined, message: (e as Error).message });
  }
};
