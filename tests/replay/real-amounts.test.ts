// Real-amount replay tests: amounts and dates come from the wallet's own token balance changes, sells count,
// trades after a death are valued at the death price, a history limit becomes a labelled opening position,
// and with no transactions the equal-weight view is labelled as the fallback.
import { describe, expect, it } from "vitest";
import { loadDataset } from "../../engine/index.ts";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM, balanceDeltas, replayWallet } from "../../replay/index.ts";
import type { RpcSignature, RpcTokenAccount, RpcTransaction, WalletRpc } from "../../replay/index.ts";
import { readFixture } from "../engine/helpers.ts";

const WALLET = "2KnennQUxYdHL79LEBzEpJTGUUY45WF1wjNkkWRYvixJ";
const OTHER = "6ULw7HqTotkDoDb4XvKnEasKr4gtacGyxNbfFvkwsBQF";
const ds = loadDataset(readFixture("hand3")); // A 10 (01-06) -> 12 (01-13) -> 15 (01-19); C delisted 2025-01-09 at 0.5
const A = "AaaA1111111111111111111111111111111111111111";
const C = "CccC1111111111111111111111111111111111111111";
const t = (d: string) => Date.parse(`${d}T12:00:00Z`) / 1000;

function acct(pubkey: string, mint: string, amount: string, decimals: number): RpcTokenAccount {
  return { pubkey, account: { data: { parsed: { info: { mint, owner: WALLET, tokenAmount: { amount, decimals } } } } } };
}
function bal(mint: string, owner: string, ui: number, decimals: number) {
  return { accountIndex: 1, mint, owner, uiTokenAmount: { amount: String(Math.round(ui * 10 ** decimals)), decimals } };
}
function tx(day: string, mint: string, decimals: number, pre: number, post: number, err: unknown = null): RpcTransaction {
  return {
    blockTime: t(day),
    // The counterparty's balance moves the other way and must be ignored.
    meta: { err, preTokenBalances: [bal(mint, WALLET, pre, decimals), bal(mint, OTHER, 100, decimals)],
      postTokenBalances: [bal(mint, WALLET, post, decimals), bal(mint, OTHER, 100 - (post - pre), decimals)] },
  };
}

// A: bought 2 on 01-06 at 10, sold 0.5 on 01-13 at 12, holds 1.5 (= today's balance). A failed transfer is ignored.
// C: bought 10 on 01-06 at 2, sold all 10 on 01-11, after its 01-09 death -> valued at the 0.5 death price.
const TXS: Record<string, RpcTransaction> = {
  a1: tx("2025-01-06", A, 6, 0, 2),
  a2: tx("2025-01-13", A, 6, 2, 1.5),
  aFail: tx("2025-01-10", A, 6, 2, 0, { InstructionError: [0, "Custom"] }),
  c1: tx("2025-01-06", C, 9, 0, 10),
  c2: tx("2025-01-11", C, 9, 10, 0),
};
const SIGS: Record<string, RpcSignature[]> = {
  acctA: [{ signature: "a2", blockTime: t("2025-01-13") }, { signature: "aFail", blockTime: t("2025-01-10") }, { signature: "a1", blockTime: t("2025-01-06") }],
  acctC: [{ signature: "c2", blockTime: t("2025-01-11") }, { signature: "c1", blockTime: t("2025-01-06") }],
};

function rpcWith(withTx: boolean): WalletRpc & { txCalls: string[] } {
  const txCalls: string[] = [];
  const rpc: WalletRpc & { txCalls: string[] } = {
    endpoint: "fake",
    txCalls,
    async getTokenAccountsByOwner(_owner, programId) {
      if (programId === TOKEN_PROGRAM) return [acct("acctA", A, "1500000", 6)];
      if (programId === TOKEN_2022_PROGRAM) return [acct("acctC", C, "0", 9)];
      return [];
    },
    async getSignaturesForAddress(address) { return SIGS[address] ?? []; },
  };
  if (withTx) rpc.getTransaction = async (sig) => { txCalls.push(sig); return TXS[sig] ?? null; };
  return rpc;
}

describe("balance deltas", () => {
  it("counts only the wallet's own accounts, in UI units; failed transactions change nothing", () => {
    expect([...balanceDeltas(TXS.a1!, WALLET)]).toEqual([[A, 2]]);
    expect([...balanceDeltas(TXS.a2!, WALLET)]).toEqual([[A, -0.5]]);
    expect(balanceDeltas(TXS.aFail!, WALLET).size).toBe(0);
    expect(balanceDeltas(null, WALLET).size).toBe(0);
  });
});

describe("real amounts (hand-checked)", () => {
  it("uses the real buy and sell amounts and dates, not equal weight", async () => {
    const r = await replayWallet(WALLET, ds, { rpc: rpcWith(true), costBps: 0 });
    expect(r.basis).toBe("real-amounts");
    const real = r.real!;
    const a = real.coins.find((c) => c.id === "coin-a")!;
    const c = real.coins.find((x) => x.id === "coin-c")!;
    expect([a.buys, a.sells, a.unitsBought, a.unitsSold, a.openingUnits]).toEqual([1, 1, 2, 0.5, 0]);
    expect(a.cost).toBeCloseTo(20, 12); // 2 x 10
    expect(a.proceeds).toBeCloseTo(6, 12); // 0.5 x 12
    expect(a.endValue).toBeCloseTo(22.5, 12); // 1.5 x 15
    expect([c.buys, c.sells, c.afterDeathTrades]).toEqual([1, 1, 1]);
    expect(c.cost).toBeCloseTo(20, 12); // 10 x 2
    expect(c.proceeds).toBeCloseTo(5, 12); // 10 x 0.5 death price, not the 0.1 close of 01-11
    expect(c.endUnits).toBe(0);
    // Survivors: (6 + 22.5 - 20) / 20 = +42.5%. With dead coins: (11 + 22.5 - 40) / 40 = -16.25%.
    expect(real.survivors.ret).toBeCloseTo(0.425, 12);
    expect(real.all.ret).toBeCloseTo(-0.1625, 12);
    expect(real.gap).toBeCloseTo(-0.5875, 12);
    expect(real.trades.map((x) => [x.signature, x.date, x.units])).toEqual([
      ["a1", "2025-01-06", 2], ["c1", "2025-01-06", 10], ["c2", "2025-01-11", -10], ["a2", "2025-01-13", -0.5],
    ]);
    expect(r.notes.join(" ")).toMatch(/Real amounts/);
    expect(r.notes.join(" ")).toMatch(/cross-check only/);
  });
  it("in zero mode a sale after death is worth 0", async () => {
    const r = await replayWallet(WALLET, ds, { rpc: rpcWith(true), costBps: 0, deathMode: "zero" });
    expect(r.real!.coins.find((x) => x.id === "coin-c")!.proceeds).toBe(0);
  });
  it("a transaction limit reads the newest first and labels older units as an opening position", async () => {
    const rpc = rpcWith(true);
    const r = await replayWallet(WALLET, ds, { rpc, costBps: 0, transactions: 1 });
    expect(rpc.txCalls).toEqual(["a2"]);
    const a = r.real!.coins.find((c) => c.id === "coin-a")!;
    // Only the 01-13 sale was read: 2 units enter as an opening on 01-13 at 12 so the history ends at today's 1.5.
    expect([a.openingUnits, a.openingDate, a.sells]).toEqual([2, "2025-01-13", 1]);
    expect(r.real!.survivors.ret).toBeCloseTo((6 + 22.5 - 24) / 24, 12);
    expect(r.notes.join(" ")).toMatch(/newest 1 of 5 transactions/);
    expect(r.notes.join(" ")).toMatch(/opening position/);
  });
});

describe("equal weight is only a labelled fallback", () => {
  it("with no transaction lookup the page gets the equal-weight view, labelled as the fallback", async () => {
    const r = await replayWallet(WALLET, ds, { rpc: rpcWith(false), costBps: 0 });
    expect(r.real).toBeNull();
    expect(r.basis).toBe("equal-weight-fallback");
    expect(r.backtest).not.toBeNull();
    expect(r.notes.join(" ")).toMatch(/Fallback, not your real amounts/);
  });
  it("transactions: false also falls back, with no lookups", async () => {
    const rpc = rpcWith(true);
    const r = await replayWallet(WALLET, ds, { rpc, costBps: 0, transactions: false });
    expect(rpc.txCalls).toEqual([]);
    expect(r.basis).toBe("equal-weight-fallback");
  });
});
