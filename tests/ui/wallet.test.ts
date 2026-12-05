// @vitest-environment happy-dom
// Read-only connect: a fake Wallet Standard wallet with connect, events and two sign features as spies. Connect must
// fill the address and start the replay; no sign feature may ever be called; reject and no-wallet show plain messages.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import type { EngineClient } from "../../src/client.ts";
import { ReplayPanel } from "../../src/replay-panel.tsx";
import { READ_ONLY_LINE } from "../../src/wallet-connect.tsx";
import { isUserRejection, safeIcon, solanaWallets } from "../../src/wallet.ts";

const ADDR = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const ICON = "data:image/svg+xml;base64,PHN2Zy8+" as const;

function fakeWallet(name: string, connectImpl: () => Promise<{ accounts: readonly WalletAccount[] }>, chains = ["solana:mainnet"]) {
  const listeners: ((p: { accounts?: readonly WalletAccount[] }) => void)[] = [];
  const sign = {
    signMessage: vi.fn(async () => { throw new Error("must not sign"); }),
    signTransaction: vi.fn(async () => { throw new Error("must not sign"); }),
  };
  const connect = vi.fn(connectImpl);
  const disconnect = vi.fn(async () => undefined);
  const wallet: Wallet = {
    version: "1.0.0",
    name,
    icon: ICON,
    chains: chains as `${string}:${string}`[],
    accounts: [],
    features: {
      "standard:connect": { version: "1.0.0", connect },
      "standard:disconnect": { version: "1.0.0", disconnect },
      "standard:events": { version: "1.0.0", on: (_e: string, l: (typeof listeners)[number]) => { listeners.push(l); return () => undefined; } },
      "solana:signMessage": { version: "1.0.0", signMessage: sign.signMessage },
      "solana:signTransaction": { version: "1.0.0", supportedTransactionVersions: ["legacy", 0], signTransaction: sign.signTransaction },
    },
  };
  return { wallet, sign, connect, disconnect, emit: (p: { accounts?: readonly WalletAccount[] }) => listeners.forEach((l) => l(p)) };
}

const accountOf = (address: string): WalletAccount => ({ address, publicKey: new Uint8Array(32), chains: ["solana:mainnet"], features: [] });

let root: HTMLElement;
let replay: ReturnType<typeof vi.fn>;
let unregister: (() => void)[] = [];

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const buttons = () => [...root.querySelectorAll("button")];
const byText = (t: string) => buttons().find((b) => b.textContent?.includes(t));
const click = async (t: string) => { const b = byText(t); expect(b, `button "${t}"`).toBeTruthy(); await act(async () => { b!.click(); }); await flush(); };

beforeEach(async () => {
  root = document.createElement("div");
  document.body.append(root);
  replay = vi.fn(() => new Promise(() => undefined)); // the replay itself is tested elsewhere; here we only see it start
  await act(async () => { render(h(ReplayPanel, { engine: { replay } as unknown as EngineClient }), root); });
});

afterEach(async () => {
  unregister.forEach((u) => u()); unregister = [];
  await act(async () => { render(null, root); });
  root.remove();
});

const add = async (w: Wallet) => { await act(async () => { unregister.push(getWallets().register(w)); }); };
const input = () => root.querySelector<HTMLInputElement>("#addr")!;

describe("read-only wallet connect", () => {
  it("no wallet: says so, links Phantom, paste box still there", () => {
    expect(byText("No Solana wallet found")?.disabled).toBe(true);
    expect(root.querySelector('a[href="https://phantom.com"]')).toBeTruthy();
    expect(input()).toBeTruthy();
    expect(root.textContent).toContain(READ_ONLY_LINE);
  });

  it("a wallet that registers late appears", async () => {
    expect(byText("No Solana wallet found")).toBeTruthy();
    await add(fakeWallet("Fake Phantom", async () => ({ accounts: [] })).wallet);
    expect(byText("No Solana wallet found")).toBeUndefined();
    expect(byText("Connect wallet (read only)")?.disabled).toBe(false);
  });

  it("an EVM-only wallet is not offered", async () => {
    await add(fakeWallet("EVM only", async () => ({ accounts: [] }), ["eip155:1"]).wallet);
    expect(byText("No Solana wallet found")).toBeTruthy();
  });

  it("connect fills the address and runs the replay; no sign feature is touched", async () => {
    const f = fakeWallet("Fake Phantom", async () => ({ accounts: [accountOf(ADDR)] }));
    await add(f.wallet); // registers after the page loaded, like a slow extension
    await click("Connect wallet (read only)");
    expect(f.connect).toHaveBeenCalledTimes(1);
    expect(f.connect.mock.calls[0]).toEqual([]); // no silent flag, no extra input
    expect(input().value).toBe(ADDR);
    expect(replay).toHaveBeenCalledWith(ADDR, false, expect.any(Function));
    expect(root.textContent).toContain("Connected to Fake Phantom");
    expect(f.sign.signMessage).not.toHaveBeenCalled();
    expect(f.sign.signTransaction).not.toHaveBeenCalled();

    // account switch inside the wallet re-runs the replay with the new address
    const other = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
    await act(async () => { f.emit({ accounts: [accountOf(other)] }); });
    expect(input().value).toBe(other);
    expect(replay).toHaveBeenLastCalledWith(other, false, expect.any(Function));

    await click("Disconnect");
    expect(f.disconnect).toHaveBeenCalledTimes(1);
    expect(input().value).toBe("");
    expect(f.sign.signMessage).not.toHaveBeenCalled();
    expect(f.sign.signTransaction).not.toHaveBeenCalled();
  });

  it("two wallets: lists both, connects the picked one only", async () => {
    const a = fakeWallet("Fake Phantom", async () => ({ accounts: [accountOf(ADDR)] }));
    const b = fakeWallet("Fake Solflare", async () => ({ accounts: [accountOf(ADDR)] }));
    await add(a.wallet); await add(b.wallet);
    await click("Connect wallet (read only)");
    expect(root.querySelectorAll(".wallet-pick li")).toHaveLength(2);
    await click("Fake Solflare");
    expect(b.connect).toHaveBeenCalledTimes(1);
    expect(a.connect).not.toHaveBeenCalled();
    expect(replay).toHaveBeenCalledWith(ADDR, false, expect.any(Function));
  });

  it("user rejects: plain message, nothing replayed, paste still works", async () => {
    const f = fakeWallet("Fake Phantom", async () => { throw Object.assign(new Error("User rejected the request."), { code: 4001 }); });
    await add(f.wallet);
    await click("Connect wallet (read only)");
    expect(root.textContent).toContain("Connection cancelled in Fake Phantom");
    expect(replay).not.toHaveBeenCalled();
    expect(byText("Connect wallet (read only)")?.disabled).toBe(false);
    expect(f.sign.signMessage).not.toHaveBeenCalled();
    expect(f.sign.signTransaction).not.toHaveBeenCalled();
  });
});

describe("wallet helpers", () => {
  it("keeps Solana wallets with standard:connect, one per name", () => {
    const sol = fakeWallet("A", async () => ({ accounts: [] })).wallet;
    const dup = fakeWallet("A", async () => ({ accounts: [] })).wallet;
    const evm = fakeWallet("EVM only", async () => ({ accounts: [] }), ["eip155:1"]).wallet;
    expect(solanaWallets([sol, dup, evm])).toEqual([sol]);
  });
  it("renders only data-URI icons and spots rejections", () => {
    expect(safeIcon(ICON)).toBe(ICON);
    expect(safeIcon("https://evil.example/x.svg")).toBeNull();
    expect(isUserRejection({ code: 4001 })).toBe(true);
    expect(isUserRejection(new Error("Request was cancelled"))).toBe(true);
    expect(isUserRejection(new Error("network down"))).toBe(false);
  });
});
