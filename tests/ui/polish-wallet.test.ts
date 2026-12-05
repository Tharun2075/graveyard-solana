// @vitest-environment happy-dom
// First-visit review fixes: the CSV links name their file; the wallet card says why dead coins can raise the result.
import { h, render } from "preact";
import { describe, expect, it } from "vitest";
import { WalletTop } from "../../src/wallet-card.tsx";
import type { ReplayView } from "../../src/messages.ts";

const view = (survivorsReturn: number, allReturn: number) => ({
  address: "2KnennQUxYdHL79LEBzEpJTGUUY45WF1wjNkkWRYvixJ", requested: "", live: false, cachedOn: null, note: null,
  tokenAccounts: 3, byProgram: { token: 3, "token-2022": 0 }, mints: 3, untracked: 0, touched: [], notes: [],
  backtest: { startDate: "2024-01-01", endDate: "2024-06-01", coins: 3, survivorCoins: 2, survivorsReturn, allReturn, gap: allReturn - survivorsReturn },
}) as unknown as ReplayView;

describe("polish", () => {
  it("wallet card gives the reason only when dead coins beat survivors", () => {
    const up = document.createElement("div");
    render(h(WalletTop, { res: view(0.65, 0.99) }), up);
    expect(up.querySelector('[data-testid="wallet-why"]')!.textContent).toContain("sold at its last price on its death date (kind to dead coins)");
    expect(up.querySelector('[data-testid="wallet-why"]')!.textContent).not.toContain("does not tilt");
    const down = document.createElement("div");
    render(h(WalletTop, { res: view(0.99, 0.65) }), down);
    expect(down.querySelector('[data-testid="wallet-why"]')).toBeNull();
  });
});
