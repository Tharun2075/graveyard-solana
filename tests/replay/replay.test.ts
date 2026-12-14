// Wallet replay tests: base58, Token-2022, dead-coin match with hand-checked returns, 403/429 -> cached fallback.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadDataset, runCompare } from "../../engine/index.ts";
import {
  CachedRpc, HttpRpc, InvalidAddressError, RpcHttpError, TOKEN_2022_PROGRAM, TOKEN_PROGRAM,
  cachedOhlcv, decodeBase58, isSolanaAddress, replayWallet,
} from "../../replay/index.ts";
import type { CachedWallet, RpcSignature, RpcTokenAccount, WalletRpc } from "../../replay/index.ts";
import { readFixture } from "../engine/helpers.ts";

const ROOT = join(import.meta.dirname, "../..");
const WALLET = "2KnennQUxYdHL79LEBzEpJTGUUY45WF1wjNkkWRYvixJ";
const OTHER = "6ULw7HqTotkDoDb4XvKnEasKr4gtacGyxNbfFvkwsBQF";
const UNKNOWN_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const ds = loadDataset(readFixture("hand3")); // A, B active; C delisted 2025-01-09 at 0.5
const A = "AaaA1111111111111111111111111111111111111111";
const C = "CccC1111111111111111111111111111111111111111";

function acct(pubkey: string, mint: string, amount: string, decimals = 6): RpcTokenAccount {
  return { pubkey, account: { data: { parsed: { info: { mint, owner: WALLET, tokenAmount: { amount, decimals } } } } } };
}

/** Fake RPC: A under Token, C (Token-2022) with zero balance, one mint Coingecko does not list. */
function fakeRpc(sigs: Record<string, RpcSignature[]> = {}): WalletRpc & { calls: string[] } {
  const calls: string[] = [];
  return {
    endpoint: "fake",
    calls,
    async getTokenAccountsByOwner(owner, programId) {
      calls.push(`accounts ${programId}`);
      if (programId === TOKEN_PROGRAM) return [acct("acctA", A, "1500000"), acct("acctU", UNKNOWN_MINT, "7")];
      if (programId === TOKEN_2022_PROGRAM) return [acct("acctC", C, "0", 9)];
      return [];
    },
    async getSignaturesForAddress(address, limit) {
      calls.push(`sigs ${address} ${limit}`);
      return sigs[address] ?? [];
    },
  };
}

describe("base58 address check", () => {
  it("accepts real 32-byte addresses", () => {
    for (const a of [WALLET, TOKEN_PROGRAM, TOKEN_2022_PROGRAM, UNKNOWN_MINT, "11111111111111111111111111111111", "So11111111111111111111111111111111111111112"]) {
      expect(isSolanaAddress(a), a).toBe(true);
    }
    expect(decodeBase58("11111111111111111111111111111111")).toEqual(new Uint8Array(32));
  });
  it("rejects non-base58 characters, wrong lengths and wrong byte counts", () => {
    expect(isSolanaAddress(WALLET.replace("K", "0"))).toBe(false); // 0 is not base58
    expect(isSolanaAddress(WALLET.replace("K", "l"))).toBe(false); // l is not base58
    expect(isSolanaAddress(WALLET.slice(0, 31))).toBe(false);
    expect(isSolanaAddress(WALLET + "zz")).toBe(false);
    expect(isSolanaAddress("zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz")).toBe(false); // 44 chars but > 32 bytes
    expect(isSolanaAddress("")).toBe(false);
    expect(isSolanaAddress(null)).toBe(false);
    expect(isSolanaAddress(" " + WALLET)).toBe(false);
  });
  it("replayWallet refuses a bad address before any RPC call", async () => {
    const rpc = fakeRpc();
    await expect(replayWallet("not-an-address", ds, { rpc })).rejects.toBeInstanceOf(InvalidAddressError);
    expect(rpc.calls).toEqual([]);
  });
});

describe("token accounts", () => {
  it("queries Token AND Token-2022 and keeps zero balances", async () => {
    const rpc = fakeRpc();
    const r = await replayWallet(`  ${WALLET} `, ds, { rpc, signatures: false, costBps: 0 });
    expect(rpc.calls).toEqual([`accounts ${TOKEN_PROGRAM}`, `accounts ${TOKEN_2022_PROGRAM}`]);
    expect(r.byProgram).toEqual({ token: 2, "token-2022": 1 });
    const c = r.holdings.find((h) => h.mint === C)!;
    expect(c.program).toBe("token-2022");
    expect(c.zeroBalance).toBe(true);
    expect(r.holdings.find((h) => h.mint === A)!.uiAmount).toBe("1.5");
    expect(r.touched.map((t) => t.id).sort()).toEqual(["coin-a", "coin-c"]);
    expect(r.untracked).toBe(1);
  });
  it("sums several accounts of one mint", async () => {
    const rpc: WalletRpc = {
      endpoint: "fake",
      async getTokenAccountsByOwner(_o, p) { return p === TOKEN_PROGRAM ? [acct("x1", A, "1000000"), acct("x2", A, "2500000")] : []; },
      async getSignaturesForAddress() { return []; },
    };
    const r = await replayWallet(WALLET, ds, { rpc, signatures: false });
    expect(r.holdings).toHaveLength(1);
    expect(r.holdings[0]!.uiAmount).toBe("3.5");
    expect(r.holdings[0]!.tokenAccounts).toEqual(["x1", "x2"]);
  });
});

describe("dead coins and returns (engine math, hand-checked)", () => {
  it("names the dead coin and its death date; survivors +50% vs all -9.375% at zero cost", async () => {
    const r = await replayWallet(WALLET, ds, { rpc: fakeRpc(), signatures: false, costBps: 0 });
    expect(r.dead.map((d) => [d.id, d.death_date, d.death_reason])).toEqual([["coin-c", "2025-01-09", "delisted"]]);
    expect(r.touched.find((t) => t.id === "coin-c")!.dead).toBe(true);
    expect(r.touched.find((t) => t.id === "coin-a")!.dead).toBe(false);
    const bt = r.backtest!;
    // Survivors: A only, 01-06 at 10 -> 01-19 at 15 = +50%.
    expect(bt.survivorsReturn).toBeCloseTo(0.5, 12);
    // All: A and C half each on 01-06; C sold at 0.5 on 01-09 (0.125); 01-13 all 0.725 into A at 12; 01-19 x15/12 = 0.90625.
    expect(bt.allReturn).toBeCloseTo(-0.09375, 12);
    expect(bt.gap).toBeCloseTo(-0.59375, 12);
    expect(bt.coins).toBe(2);
    expect(bt.survivorCoins).toBe(1);
    expect(r.disclaimer).toMatch(/not investment advice/);
  });
  it("is exactly the engine's fixed-list run when no first-seen dates cut the rows", async () => {
    const r = await replayWallet(WALLET, ds, { rpc: fakeRpc(), signatures: false });
    const direct = runCompare(ds, { strategy: "fixed", fixed: ["coin-a", "coin-c"], startDate: r.backtest!.startDate });
    expect(r.backtest!.survivorsReturn).toBe(direct.survivors.totalReturn);
    expect(r.backtest!.allReturn).toBe(direct.graveyard.totalReturn);
  });
  it("first-seen from signatures: A touched 2025-01-08 enters on Monday 01-13 (12 -> 15 = +25%)", async () => {
    const t = (d: string) => Date.parse(`${d}T12:00:00Z`) / 1000;
    const rpc = fakeRpc({
      acctA: [{ signature: "s2", blockTime: t("2025-01-12") }, { signature: "s1", blockTime: t("2025-01-08") }],
      acctC: Array.from({ length: 3 }, (_, k) => ({ signature: `c${k}`, blockTime: t("2025-01-05") })),
    });
    const seen: string[] = [];
    const r = await replayWallet(WALLET, ds, { rpc, signatures: 3, costBps: 0, onProgress: (p) => seen.push(p.stage) });
    const a = r.touched.find((x) => x.id === "coin-a")!;
    const c = r.touched.find((x) => x.id === "coin-c")!;
    expect([a.firstSeen, a.firstSeenBasis]).toEqual(["2025-01-08", "signatures"]);
    expect([c.firstSeen, c.firstSeenBasis]).toEqual(["2025-01-05", "signatures-capped"]); // limit hit: real first touch may be earlier
    expect(rpc.calls.filter((x) => x.startsWith("sigs"))).toEqual(["sigs acctA 3", "sigs acctC 3"]);
    expect(seen).toContain("signatures");
    expect(r.backtest!.survivorsReturn).toBeCloseTo(0.25, 12);
    // All: 01-06 only C has a close (A not yet seen): all 1.0 into C at 2 = 0.5 sh;
    // 01-09 C sold 0.5 x 0.5 = 0.25 cash; 01-13 all 0.25 into A at 12; 01-19 x15/12 = 0.3125.
    expect(r.backtest!.allReturn).toBeCloseTo(-0.6875, 12);
    // No "unranked" fault rows for A before it was first seen.
    expect(r.backtest!.faults.filter((f) => f.kind === "unranked" && f.coin === "coin-a")).toEqual([]);
  });
});

describe("RPC refusal -> cached sample wallet", () => {
  const cached: CachedWallet = {
    address: OTHER,
    fetchedAt: "2026-12-04T19:30:00.000Z",
    endpoint: "https://api.mainnet-beta.solana.com",
    tokenAccounts: { [TOKEN_PROGRAM]: [acct("k1", A, "1000000")], [TOKEN_2022_PROGRAM]: [acct("k2", C, "5", 0)] },
    signatures: {},
    signatureLimit: 200,
  };
  for (const status of [403, 429, 503]) {
    it(`HTTP ${status} -> cached answers, flagged not live, with the fetch date`, async () => {
      const calls: string[] = [];
      const rpc = new HttpRpc({
        endpoint: "https://rpc.test",
        ratePerSec: 1000,
        sleep: async () => {},
        fetch: (async (url: string) => { calls.push(url); return new Response("Access forbidden", { status }); }) as unknown as typeof fetch,
      });
      const r = await replayWallet(WALLET, ds, { rpc, fallback: async () => cached, costBps: 0 });
      expect(calls).toHaveLength(status === 429 ? 4 : 1); // 429 is retried 3 times before falling back
      expect(r.live).toBe(false);
      expect(r.cachedOn).toBe("2026-12-04T19:30:00.000Z");
      expect(r.fetchedAt).toBe(r.cachedOn);
      expect(r.address).toBe(OTHER);
      expect(r.requestedAddress).toBe(WALLET);
      expect(r.fallbackReason).toContain(`HTTP ${status}`);
      expect(r.fallbackReason).toContain("not live");
      expect(r.endpoint.startsWith("cache:")).toBe(true);
      expect(r.dead.map((d) => d.id)).toEqual(["coin-c"]);
    });
  }
  it("without a fallback the refusal is thrown, never hidden", async () => {
    const rpc = new HttpRpc({ ratePerSec: 1000, sleep: async () => {}, fetch: (async () => new Response("", { status: 429 })) as unknown as typeof fetch });
    await expect(replayWallet(WALLET, ds, { rpc })).rejects.toBeInstanceOf(RpcHttpError);
  });
  it("a passing 429 is retried with backoff, so signature lookups are not cut short", async () => {
    const waits: number[] = [];
    let n = 0;
    const rpc = new HttpRpc({
      ratePerSec: 1000,
      sleep: async (ms) => { if (ms >= 1000) waits.push(ms); },
      fetch: (async () => (++n <= 2 ? new Response("", { status: 429 }) : Response.json({ jsonrpc: "2.0", id: 1, result: [] }))) as unknown as typeof fetch,
    });
    await expect(rpc.getSignaturesForAddress("x", 10)).resolves.toEqual([]);
    expect([n, waits]).toEqual([3, [1000, 2000]]);
  });
  it("a 429 with Retry-After above 8 s is not retried: the refusal is thrown at once for the cached fallback", async () => {
    let n = 0;
    const waits: number[] = [];
    const rpc = new HttpRpc({
      ratePerSec: 1000,
      sleep: async (ms) => { if (ms >= 1000) waits.push(ms); },
      fetch: (async () => { n++; return new Response("", { status: 429, headers: { "retry-after": "60" } }); }) as unknown as typeof fetch,
    });
    await expect(rpc.getSignaturesForAddress("x", 10)).rejects.toMatchObject({ status: 429 });
    expect([n, waits]).toEqual([1, []]);
  });
  it("a 429 with a short Retry-After waits that long and retries", async () => {
    let n = 0;
    const waits: number[] = [];
    const rpc = new HttpRpc({
      ratePerSec: 1000,
      sleep: async (ms) => { if (ms >= 1000) waits.push(ms); },
      fetch: (async () => (++n === 1 ? new Response("", { status: 429, headers: { "retry-after": "3" } }) : Response.json({ jsonrpc: "2.0", id: 1, result: [] }))) as unknown as typeof fetch,
    });
    await expect(rpc.getSignaturesForAddress("x", 10)).resolves.toEqual([]);
    expect([n, waits]).toEqual([2, [3000]]);
  });
  it("a live answer is flagged live with no cachedOn", async () => {
    const r = await replayWallet(WALLET, ds, { rpc: fakeRpc(), signatures: false, fallback: cached });
    expect([r.live, r.cachedOn, r.fallbackReason]).toEqual([true, null, null]);
  });
});

describe("committed sample wallet", () => {
  const sample = JSON.parse(readFileSync(join(ROOT, "public/sample-wallet/wallet.json"), "utf8")) as CachedWallet;
  it("is a real cached answer with a fetch date and Token-2022 accounts", async () => {
    expect(isSolanaAddress(sample.address)).toBe(true);
    expect(Number.isNaN(Date.parse(sample.fetchedAt))).toBe(false);
    expect(sample.tokenAccounts[TOKEN_2022_PROGRAM]!.length).toBeGreaterThan(0);
    const r = await replayWallet(sample.address, ds, { rpc: new CachedRpc(sample) });
    expect(r.byProgram["token-2022"]).toBe(sample.tokenAccounts[TOKEN_2022_PROGRAM]!.length);
    expect(r.tokenAccounts).toBeGreaterThan(50);
  });
  it("stores every price answer the live replay would ask for, so cached and live price the same coins", async () => {
    const pub = (p: string) => JSON.parse(readFileSync(join(ROOT, "public", p), "utf8"));
    const real = loadDataset({ version: pub("data/version.json"), universe: pub("data/universe.json"), ranks: pub("data/ranks.json"), prices: pub("data/prices.json"), longtail: pub("data/longtail.json") });
    const fromCache = cachedOhlcv(sample)!;
    const asked: string[] = [];
    const misses: string[] = [];
    const r = await replayWallet(sample.address, real, {
      rpc: new CachedRpc(sample),
      ohlcv: async (mint, before) => { asked.push(mint); const c = await fromCache(mint, before); if (!c) misses.push(mint); return c; },
    });
    expect(asked.length).toBeGreaterThan(0);
    expect(misses).toEqual([]);
    expect(r.touched.filter((t) => t.pricedBy === "dataset+ohlcv").length).toBe(Object.keys(sample.ohlcv!).length);
  });
  it("replays cold with the wallet's real amounts: buys and sells from its own transactions, no fallback", async () => {
    const pub = (p: string) => JSON.parse(readFileSync(join(ROOT, "public", p), "utf8"));
    const real = loadDataset({ version: pub("data/version.json"), universe: pub("data/universe.json"), ranks: pub("data/ranks.json"), prices: pub("data/prices.json"), longtail: pub("data/longtail.json") });
    const r = await replayWallet(sample.address, real, { rpc: new CachedRpc(sample), ohlcv: cachedOhlcv(sample)! });
    expect(r.basis).toBe("real-amounts");
    const coins = r.real!.coins;
    expect(coins.reduce((s, c) => s + c.buys, 0)).toBeGreaterThan(0);
    expect(coins.reduce((s, c) => s + c.sells, 0)).toBeGreaterThan(0);
    expect(r.real!.all.ret).not.toBeNull();
    expect(r.real!.survivors.ret).not.toBeNull();
  });
});

describe("read-only: no signing anywhere", () => {
  it("replay/ and functions/ contain no signMessage / signTransaction", () => {
    const files = ["replay/index.ts", "replay/replay.ts", "replay/rpc.ts", "replay/base58.ts", "replay/fetch-sample.ts", "replay/fetch-sample-prices.ts", "replay/fetch-sample-txs.ts", "replay/real-amounts.ts", "functions/api/rpc.ts", "functions/api/token-ohlcv.ts"];
    for (const f of files) expect(readFileSync(join(ROOT, f), "utf8"), f).not.toMatch(/sign(Message|Transaction|AllTransactions|AndSendTransaction)/);
  });
});
