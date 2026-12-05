// "Can you trust these numbers?": the retest of the headline comparison (rows 39 and 46) in five short lines.
// Every figure arrives in boot.trust, copied at build time from retest/results.json; only TESTS_PASSED is typed here.
import type { Trust } from "./messages.ts";
import { count } from "./format.ts";

/** `npm test` result on the commit that ships this page (update with the test count when tests are added). */
export const TESTS_PASSED = 99;
export const RETEST_URL = "https://github.com/Tharun2075/graveyard-solana/blob/main/retest/RESULTS.md";

const cents = (x: number) => "$" + x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const share = (x: number) => (x * 100).toFixed(2) + "%";

export function TrustBox({ t }: { t: Trust }) {
  return (
    <aside id="trust" class="trust" aria-labelledby="trust-h" data-testid="trust">
      <h2 id="trust-h">Can you trust these numbers?</h2>
      <ul>
        <li>All three ending values reproduce exactly before rounding ({cents(t.endUsd.A)}, {cents(t.endUsd.B)}, {cents(t.endUsd.C)}); {TESTS_PASSED}/{TESTS_PASSED} tests pass.</li>
        <li>
          A→B: holdings differ in {t.ab.differ}/{t.ab.weeks} weeks, largest week {share(t.ab.top1)} of the gap.
          B→C: {t.bc.differ}/{t.bc.weeks} weeks, largest week {share(t.bc.top1)}.
        </li>
        <li>
          {count(t.delistedHeld.coins)} distinct later-delisted coins held over {count(t.delistedHeld.coinWeeks)} coin-weeks <span class="tag">added after results</span>;
          only {t.delistedHeld.onDeathDay === 1 ? "one was" : `${t.delistedHeld.onDeathDay} were`} still held on its inferred death day.
        </li>
        <li>Death-sale recovery 100% → 0% of inferred death price: C {cents(t.recovery.full)} → {cents(t.recovery.zero)} in this run.</li>
        <li>
          {count(t.delisted.total)} delisted = {count(t.delisted.withHistory)} with price history + {count(t.delisted.noHistory)} without (counted, not tradable).
          Death dates are inferred estimates.
        </li>
      </ul>
      <p class="trust-link"><a href={RETEST_URL} target="_blank" rel="noopener noreferrer">Read the full retest (retest/RESULTS.md)</a></p>
    </aside>
  );
}

/** Attribution on every data surface (CoinGecko attribution guide); GeckoTerminal where pool data feeds the view. */
export function Credit({ onchain = false }: { onchain?: boolean }) {
  return (
    <p class="credit">
      <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">Data provided by CoinGecko</a>
      {onchain && <a href="https://www.geckoterminal.com" target="_blank" rel="noopener noreferrer">On-chain data provided by GeckoTerminal</a>}
    </p>
  );
}
