// Refreshes public/sample-wallet/wallet.json: one public wallet's read-only RPC answers, used when the live RPC refuses.
// Usage: node replay/fetch-sample.ts <wallet address> [--endpoint URL] [--why "text"]
// Needs Node >= 22.18 (type stripping). No key, no signing: getTokenAccountsByOwner (both token programs),
// getSignaturesForAddress (<= 200) on token accounts whose mint is a Coingecko-listed Solana coin, getAccountInfo (owner check).
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isSolanaAddress } from "./base58.ts";
import { DEFAULT_RPC, HttpRpc, TOKEN_PROGRAMS } from "./rpc.ts";
import type { CachedWallet, RpcSignature, RpcTokenAccount } from "./rpc.ts";
import { MAX_SIGNATURES } from "./replay.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const address = args[0] ?? "";
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const endpoint = opt("--endpoint") ?? DEFAULT_RPC;
if (!isSolanaAddress(address)) { console.error("usage: node replay/fetch-sample.ts <wallet address>"); process.exit(2); }

/** Solana mints Coingecko knows: the shipped dataset if built, else the pipeline's cached coin lists. */
function knownMints(): Set<string> {
  const out = new Set<string>();
  const uni = join(root, "public/data/universe.json");
  if (existsSync(uni)) for (const c of JSON.parse(readFileSync(uni, "utf8")) as { addr?: string | null }[]) if (c.addr) out.add(c.addr);
  for (const f of ["cache/lists/active.json", "cache/lists/inactive.json"]) {
    const p = join(root, f);
    if (existsSync(p)) for (const c of JSON.parse(readFileSync(p, "utf8")) as { platforms?: Record<string, string> }[]) if (c.platforms?.solana) out.add(c.platforms.solana);
  }
  return out;
}

const rpc = new HttpRpc({ endpoint, ratePerSec: 3 });
const owner = await fetch(endpoint, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [address, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }] }),
}).then((r) => r.json()) as { result?: { value?: { owner?: string } | null } };
const ownerProgram = owner.result?.value?.owner ?? null;
if (ownerProgram !== "11111111111111111111111111111111") console.warn(`warning: ${address} is owned by ${ownerProgram}, not the System Program (not a plain wallet)`);

const tokenAccounts: Record<string, RpcTokenAccount[]> = {};
for (const p of TOKEN_PROGRAMS) tokenAccounts[p] = await rpc.getTokenAccountsByOwner(address, p);
const known = knownMints();
const signatures: Record<string, RpcSignature[]> = {};
const targets = Object.values(tokenAccounts).flat().filter((a) => known.has(a.account.data.parsed.info.mint));
let n = 0;
for (const a of targets) {
  const sigs = await rpc.getSignaturesForAddress(a.pubkey, MAX_SIGNATURES);
  signatures[a.pubkey] = sigs.map((s) => ({ signature: s.signature, slot: s.slot, blockTime: s.blockTime, err: s.err ?? null }));
  if (++n % 10 === 0) console.error(`signatures ${n}/${targets.length}`);
}
const cached: CachedWallet = {
  address,
  fetchedAt: new Date().toISOString(),
  endpoint,
  why: opt("--why"),
  tokenAccounts,
  signatures,
  signatureLimit: MAX_SIGNATURES,
};
const out = join(root, "public/sample-wallet/wallet.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(cached));
const all = Object.values(tokenAccounts).flat();
console.log(JSON.stringify({
  out, owner: ownerProgram, accounts: all.length,
  byProgram: Object.fromEntries(TOKEN_PROGRAMS.map((p) => [p, tokenAccounts[p]!.length])),
  coingeckoMints: new Set(targets.map((a) => a.account.data.parsed.info.mint)).size,
  zero: all.filter((a) => a.account.data.parsed.info.tokenAmount.amount === "0").length,
}));
