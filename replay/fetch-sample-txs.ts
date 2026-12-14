// Adds getTransaction answers to public/sample-wallet/wallet.json for every cached signature, trimmed to the wallet's own
// token balances, so the cached replay rebuilds real buy and sell amounts the same way the live one does.
// Usage: node replay/fetch-sample-txs.ts [--endpoint URL]   (Node >= 22.18; no key; resumable: skips signatures already cached)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HttpRpc, PUBLIC_RPC, trimTransaction } from "./rpc.ts";
import type { CachedWallet, RpcTransaction } from "./rpc.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const i = args.indexOf("--endpoint");
const endpoint = i >= 0 ? args[i + 1]! : PUBLIC_RPC;
const file = join(root, "public/sample-wallet/wallet.json");
const cached = JSON.parse(readFileSync(file, "utf8")) as CachedWallet;
const txs: Record<string, RpcTransaction | null> = cached.transactions ?? {};
const sigs = [...new Set(Object.values(cached.signatures).flat().map((s) => s.signature))].filter((s) => !(s in txs));
const rpc = new HttpRpc({ endpoint, ratePerSec: 3, retries: 6 });
const save = () => writeFileSync(file, JSON.stringify({ ...cached, transactions: txs }));
let n = 0;
for (const sig of sigs) {
  try {
    txs[sig] = trimTransaction(await rpc.getTransaction(sig), cached.address);
  } catch (e) {
    console.error(`skip ${sig.slice(0, 8)}: ${(e as Error).message}`);
    continue;
  }
  if (++n % 100 === 0) { save(); console.error(`transactions ${n}/${sigs.length}`); }
}
save();
console.log(JSON.stringify({ file, cached: Object.keys(txs).length, fetched: n, wanted: sigs.length }));
