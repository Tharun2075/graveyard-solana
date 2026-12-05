// Method: every rule the numbers depend on, in plain sentences (the 7 method gaps a blind recompute raised),
// plus where the data comes from on CoinGecko and on Solana.
import type { DataInfo } from "./messages.ts";
import { count, date as fmtDate } from "./format.ts";
import { Credit } from "./trust-box.tsx";

/** First Monday on or after an ISO date (the first trading day of the window). */
function firstMonday(iso: string): string {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + ((8 - t.getUTCDay()) % 7));
  return t.toISOString().slice(0, 10);
}

export function Method({ d }: { d: DataInfo }) {
  const c = d.counts;
  return (
    <section id="method" class="section">
      <h2>How the test works</h2>
      <div class="method-grid">
        <div>
          <p class="lede">
            Each Monday the strategy buys the top coins on the previous Sunday's list, in equal weight, and holds them for a week.
            The data window opens on {fmtDate(d.window.start)}; the strategy starts with $10,000 on the first Monday, {fmtDate(firstMonday(d.window.start))}, and stops on {fmtDate(d.window.end)}. Trading costs 50 basis points
            (0.5%) per side.
          </p>
          <dl class="counts">
            <div><dt>Solana coins in the data</dt><dd class="num">{count(c.coins)}</dd></div>
            <div><dt>Delisted by CoinGecko</dt><dd class="num">{count(c.inactive)}</dd></div>
            <div><dt>Delisted with a price history</dt><dd class="num">{count(c.inactive_with_data)}</dd></div>
            <div><dt>Still listed, zombie</dt><dd class="num">{count(c.dead_zombie_listed)}</dd></div>
            <div><dt>Weekly top-200 rankings</dt><dd class="num">{count(c.sundays)}</dd></div>
            <div><dt>Coins that ever ranked</dt><dd class="num">{count(c.ranked_coins)}</dd></div>
          </dl>
          <p class="small">
            Dataset version {d.version}, built {fmtDate(d.built_at.slice(0, 10))}, content hash <span class="mono">{d.hash}</span>.
            {d.incomplete ? " Some price histories are incomplete; those results are estimates." : " Every coin's fetch completed."}
          </p>
        </div>
        <ol class="rules">
          <li><b>Fees are charged on what changes hands.</b> Coins kept from one week to the next are only topped up or trimmed back to equal weight, and only that difference pays the 0.5%.</li>
          <li><b>"Today's list" is the volume list of the last Sunday, {fmtDate(d.lastSunday)}.</b> That line only lets the strategy pick coins that are in that list's top 200 by trading volume: the look-ahead shortcut many backtests take. We added it after the first results, and say so wherever it appears.</li>
          <li><b>No Monday price, no trade.</b> A ranked coin without a Monday close is not bought that week. A coin already held without a Monday close stays at its last close and is not traded until it has a price again.</li>
          <li><b>The last day is valued, not sold.</b> The run ends on Tuesday {fmtDate(d.window.end)} with every holding marked at its close. No final selling fee is charged; it would move results by about 0.02 points.</li>
          <li><b>A delisted coin cannot be bought after its death date.</b> If it is held on that date, it is sold at its death price (or, in "hold to zero" mode, written down to nothing).</li>
          <li><b>Fewer coins than slots means bigger slices.</b> When fewer than N coins can be bought, the money is split equally over the coins actually bought (1/k each), not left in cash.</li>
          <li><b>Only delisted coins leave the full-history line.</b> Zombies keep their death date in the data, but they still trade in both lines at market price and are only labelled. So the gap measures delisting bias alone and is a lower bound.</li>
        </ol>
      </div>
      <div class="sources">
        <div>
          <h3>How it uses CoinGecko</h3>
          <p>
            The CoinGecko Pro API gives the whole Solana coin list, including the {count(c.inactive)} coins it has delisted
            (<span class="mono">/coins/list?status=inactive</span>), and every coin's daily price, market cap and volume
            (<span class="mono">/coins/&#123;id&#125;/market_chart/range</span>). Delisted histories are Pro-only. GeckoTerminal pool prices (<span class="mono">/onchain/networks/solana/…/ohlcv/day</span>) help fill some historical gaps:
            {count(c.source_gt)} coins without a usable CoinGecko series.
            The weekly rankings, death dates and the graveyard CSV are all built from these answers. The page itself is static; one small server
            function asks GeckoTerminal for a token's daily prices during a wallet replay, with the key kept on the server.
          </p>
        </div>
        <div>
          <h3>How it uses Solana</h3>
          <p>
            The universe is the {count(c.coins)} Solana coins in our CoinGecko-tracked dataset (coins with a Solana token address), from big names to pump.fun-era tokens. The wallet replay calls
            Solana RPC through this site's read-only relay: <span class="mono">getTokenAccountsByOwner</span> for both the Token and Token-2022
            programs (empty accounts included, so coins sold long ago still count), then matches each mint address to the dataset.
          </p>
        </div>
      </div>
      <Credit onchain />
    </section>
  );
}
