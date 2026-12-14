// "Your wallet" at the top of the page: a slim invitation before any replay, a one-line money card after one.
import type { ReplayView } from "./messages.ts";
import { cutWords, moneyGap } from "./model.ts";
import { count, pct, shortAddr, usd } from "./format.ts";
import { walletCounts } from "./wallet-counts.ts";

export function WalletTop({ res }: { res: ReplayView | null }) {
  if (!res) {
    return (
      <div class="wallet-top">
        <p class="wallet-bar"><a href="#wallet">Connect wallet</a> to replay your own coins (read-only, no signature)</p>
      </div>
    );
  }
  const bt = res.backtest;
  const g = bt ? moneyGap(bt.survivorsReturn, bt.allReturn) : null;
  const wc = walletCounts(res);
  const real = res.basis === "real-amounts" && res.real && res.real.survivors.ret !== null && res.real.all.ret !== null ? res.real : null;
  return (
    <div class="wallet-top">
      <section class="wallet-card" aria-labelledby="your-wallet" data-testid="wallet-card">
        <h2 id="your-wallet">{res.live ? "Your wallet" : "Sample wallet — cached, not live data"} <span class="mono">{shortAddr(res.address)}</span></h2>
        <p class="wc-main">
          {real
            ? <>Your real trades: still-listed coins only <b class="num">{pct(real.survivors.ret!)}</b>, with your dead coins <b class="num">{pct(real.all.ret!)}</b> ({count(real.buys)} buys, {count(real.sells)} sells).</>
            : g
            ? <>Your coins: survivors only <b class="num">{usd(g.survivorsUsd)}</b>, with your dead coins <b class="num">{usd(g.allUsd)}</b> ({cutWords(g.cut)}).</>
            : <>Too few of your coins have price history to backtest.</>}
        </p>
        {!real && bt && bt.allReturn > bt.survivorsReturn && (
          <p class="wc-meta" data-testid="wallet-why">
            Higher here because each dead coin is sold at its last price on its death date (kind to dead coins), and that cash goes back into your other coins.
          </p>
        )}
        <p class="wc-meta">
          {count(res.tokenAccounts)} token accounts; {count(wc.matched)} matched coins = {count(wc.delisted)} delisted + {count(wc.zombies)} still-listed zombies + {count(wc.alive)} alive. {real ? "Real amounts from your transactions" : "Fallback: $10,000 split equally"}. <a href="#wallet">See details</a>
        </p>
      </section>
    </div>
  );
}
