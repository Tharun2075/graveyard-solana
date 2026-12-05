// Adds the price answers to public/sample-wallet/wallet.json: for each sample coin with no dataset price from its first-seen
// day, the /api/token-ohlcv answers the live replay would get. Runs the real Pages Function handler locally, so the cached
// replay and a live replay of the same wallet price the same coins.
// Usage: COINGECKO_PRO_API_KEY=... node replay/fetch-sample-prices.ts   (or: secret-get coingecko-pro longtail-analyst --env COINGECKO_PRO_API_KEY -- node ...)
// The key is read from the environment and never written or printed.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDataset } from "../engine/index.ts";
import { handleTokenOhlcv } from "../functions/api/token-ohlcv.ts";
import { proxyOhlcv, replayWallet } from "./replay.ts";
import { CachedRpc } from "./rpc.ts";
import type { CachedWallet } from "./rpc.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const key = process.env.COINGECKO_PRO_API_KEY;
if (!key) { console.error("COINGECKO_PRO_API_KEY is not set"); process.exit(2); }
const pub = (p: string) => JSON.parse(readFileSync(join(root, "public", p), "utf8"));
const ds = loadDataset({ version: pub("data/version.json"), universe: pub("data/universe.json"), ranks: pub("data/ranks.json"), prices: pub("data/prices.json"), longtail: pub("data/longtail.json") });
const file = join(root, "public/sample-wallet/wallet.json");
const cached = JSON.parse(readFileSync(file, "utf8")) as CachedWallet;

const ohlcv: NonNullable<CachedWallet["ohlcv"]> = {};
const local = (async (input: string) => {
  const res = await handleTokenOhlcv(new Request(`http://local${input}`), { COINGECKO_PRO_API_KEY: key }, { fetch, cache: null, waitUntil: () => {}, perMinute: 1000 });
  if (res.ok) {
    const body = (await res.clone().json()) as { mint: string; before: number | null; ohlcv: number[][] };
    (ohlcv[body.mint] ??= {})[body.before === null ? "" : String(body.before)] = body.ohlcv.map((c) => [c[0]!, c[4]!]);
  }
  await new Promise((r) => setTimeout(r, 250));
  return res;
}) as unknown as typeof fetch;

const r = await replayWallet(cached.address, ds, { rpc: new CachedRpc(cached), ohlcv: proxyOhlcv("", local) });
writeFileSync(file, JSON.stringify({ ...cached, ohlcv }) + "\n");
const filled = r.touched.filter((t) => t.pricedBy === "dataset+ohlcv").length;
console.log(`price answers stored for ${Object.keys(ohlcv).length} mints; ${filled} coins priced by them; backtest ${JSON.stringify(r.backtest && { coins: r.backtest.coins, s: r.backtest.survivorsReturn, a: r.backtest.allReturn })}`);
