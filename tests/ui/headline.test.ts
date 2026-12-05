// @vitest-environment happy-dom
// The "Your wallet" card appears at the top after a replay the visitor asked for, never after the automatic sample; no sign call.
import { h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import type { EngineClient } from "../../src/client.ts";
import type { ReplayView } from "../../src/messages.ts";
import { ReplayPanel } from "../../src/replay-panel.tsx";
import { WalletTop } from "../../src/wallet-card.tsx";

const ADDR = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const fakeRes: ReplayView = {
  address: ADDR, live: true, tokenAccounts: 72, untracked: 3, notes: [],
  touched: [
    { id: "a", symbol: "aaa", name: "A", dead: true, status: "inactive", deathDate: "2025-03-01" },
    { id: "b", symbol: "bbb", name: "B", dead: false, status: "active", deathDate: null },
  ],
  backtest: { survivorsReturn: 0.5, allReturn: -0.25, gap: -0.75, coins: 2, survivorCoins: 1, startDate: "2025-01-06", endDate: "2025-06-30" },
} as unknown as ReplayView;

function Harness({ engine }: { engine: EngineClient }) {
  const [mine, setMine] = useState<ReplayView | null>(null);
  return h("div", null, h(WalletTop, { res: mine }), h(ReplayPanel, { engine, onResult: setMine }));
}

let root: HTMLElement | null = null;
let unregister: (() => void) | null = null;
afterEach(async () => { unregister?.(); unregister = null; if (root) { await act(async () => { render(null, root!); }); root.remove(); root = null; } });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("Your wallet card at the top", () => {
  it("slim bar before, money card after a connect replay; no sign feature is called", async () => {
    const sign = { signMessage: vi.fn(), signTransaction: vi.fn() };
    const account: WalletAccount = { address: ADDR, publicKey: new Uint8Array(32), chains: ["solana:mainnet"], features: [] };
    const wallet: Wallet = {
      version: "1.0.0", name: "Fake Phantom", icon: "data:image/svg+xml;base64,PHN2Zy8+", chains: ["solana:mainnet"], accounts: [],
      features: {
        "standard:connect": { version: "1.0.0", connect: vi.fn(async () => ({ accounts: [account] })) },
        "solana:signMessage": { version: "1.0.0", signMessage: sign.signMessage },
        "solana:signTransaction": { version: "1.0.0", supportedTransactionVersions: ["legacy", 0], signTransaction: sign.signTransaction },
      },
    };
    const replay = vi.fn(async () => fakeRes);
    root = document.createElement("div");
    document.body.append(root);
    await act(async () => { render(h(Harness, { engine: { replay } as unknown as EngineClient }), root!); });
    await act(async () => { unregister = getWallets().register(wallet); });
    await flush();

    expect(root.querySelector('[data-testid="wallet-card"]')).toBeNull();
    expect(root.querySelector(".wallet-bar")?.textContent).toBe("Connect wallet to replay your own coins (read-only, no signature)");

    const btn = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Connect wallet (read only)"))!;
    expect(btn, [...root.querySelectorAll("button")].map((b) => b.textContent).join("|")).toBeTruthy();
    await act(async () => { btn.click(); });
    await flush(); await flush();

    expect(replay).toHaveBeenCalledWith(ADDR, false, expect.any(Function));
    const card = root.querySelector('[data-testid="wallet-card"]')!;
    expect(card).toBeTruthy();
    expect(root.firstElementChild!.firstElementChild!.contains(card)).toBe(true); // the top slot, before the panel
    expect(card.textContent).toContain("Your coins: survivors only $15,000, with your dead coins $7,500 (50% less).");
    expect(card.textContent).toContain("72 token accounts; 2 matched coins = 1 delisted + 0 still-listed zombies + 1 alive.");
    expect(card.querySelector('a[href="#wallet"]')?.textContent).toBe("See details");
    expect(root.querySelector(".wallet-bar")).toBeNull();
    expect(sign.signMessage).not.toHaveBeenCalled();
    expect(sign.signTransaction).not.toHaveBeenCalled();
  });

  it("a pasted-address replay also fills the card", async () => {
    const replay = vi.fn(async () => fakeRes);
    root = document.createElement("div");
    document.body.append(root);
    await act(async () => { render(h(Harness, { engine: { replay } as unknown as EngineClient }), root!); });
    const input = root.querySelector<HTMLInputElement>("#addr")!;
    await act(async () => { input.value = ADDR; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { root!.querySelector<HTMLFormElement>("form.replay-form")!.requestSubmit(); });
    await flush(); await flush();
    expect(replay).toHaveBeenCalledWith(ADDR, false, expect.any(Function));
    expect(root.querySelector('[data-testid="wallet-card"]')?.textContent).toContain("(50% less)");
  });
});
