// "Your wallet" at the top of the page: a slim invitation before any replay, a one-line money card after one.
import type { ReplayView } from "./messages.ts";
import { cutWords, moneyGap } from "./model.ts";
import { count, shortAddr, usd } from "./format.ts";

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
  const dead = res.touched.filter((t) => t.dead).length;
  return (
    <div class="wallet-top">
      <section class="wallet-card" aria-labelledby="your-wallet" data-testid="wallet-card">
        <h2 id="your-wallet">Your wallet{res.live ? "" : ", cached sample"} <span class="mono">{shortAddr(res.address)}</span></h2>
        <p class="wc-main">
          {g
            ? <>Your coins: survivors only <b class="num">{usd(g.survivorsUsd)}</b>, with your dead coins <b class="num">{usd(g.allUsd)}</b> ({cutWords(g.cut)}).</>
            : <>Too few of your coins have price history to backtest.</>}
        </p>
        {bt && bt.allReturn > bt.survivorsReturn && (
          <p class="wc-meta" data-testid="wallet-why">
            Higher here because both sides use the same equal-weight rule; the only difference is that your dead coins are held from the week you first got them until their death date, then sold at their last price. For this wallet that raised the result. The replay does not tilt it either way.
          </p>
        )}
        <p class="wc-meta">
          {count(res.tokenAccounts)} token accounts, {count(dead)} dead coin{dead === 1 ? "" : "s"}. $10,000 split equally. <a href="#wallet">See details</a>
        </p>
      </section>
    </div>
  );
}
