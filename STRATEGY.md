# STRATEGY: pre-declared grid (written and committed before any grid row was run)
Declared 2026-12-05 by lt-strategy. Rule: every row below is run and reported; no row is dropped; the grid is not edited after results. A row added later is marked "added after results".

## Why this grid exists
First real run (dataset v1, top-20 by 24h volume, all coins): survivors -90.27%, with dead coins -90.27%, gap 0.00 pp. Coingecko volume is cross-chain, so the weekly top 20 is stablecoins, SOL, wrapped BTC and other majors; delisted coins never enter. The question for this grid: in which plausible Solana strategies does the graveyard change the result, and by how much. Near-zero rows are part of the answer.

## Fixed for every row
- Dataset: public/data v1 content (window 2025-01-01..2026-12-01, 100 ranking Sundays, 1,401 coins ever in a weekly top 200).
- Trade: rank on Sunday 00:00 UTC, buy Monday 00:00 UTC close, equal weight, hold one week; cost 50 bps per side; first trade Monday 2025-01-06, end 2026-12-01, marked to market at the end.
- Two runs per row on the same rules: SURVIVORS (only coins still listed today) and ALL (survivors + delisted coins). Gap = ALL - SURVIVORS in percentage points.

## Axes
1. Universe filter
   - `all`: every Solana coin in the dataset.
   - `longtail` (data rule, no hand-picked list): a coin is excluded when
     (a) its home chain is not Solana: for listed coins Coingecko `/coins/{id}` `asset_platform_id` != `solana` (this removes SOL itself, whose platform is null, and cross-chain majors such as LINK, USDC, WBTC); for delisted coins (`/coins/{id}` answers 404) the home chain is taken from `/coins/list?status=inactive&include_platform=true`: excluded when any platform other than `solana` carries an address; or
     (b) any of its Coingecko category names (listed coins) matches, case-insensitive, `stablecoin|wrapped|bridged|liquid stak|tokenized|restaking` (stablecoins, wrapped and bridged tokens, SOL liquid-staking tokens, tokenized stocks/gold: they track an outside price, so they are not long-tail Solana tokens).
     Only coins that ever appear in a weekly top-200 list are classified (no other coin can be bought by any rule below). Delisted coins have no category data (404); they are filtered by (a) only, and the file says so.
     Output: `public/data/longtail.json` (versioned, each excluded coin with its reason), read by the engine.
2. Strategy (rank lists are the weekly top 200, filtered to the universe of the run)
   - `top-volume`: top N by 24h volume.
   - `top-mcap`: top N by market cap.
   - `band-volume`: skip the first 50 coins by 24h volume, buy the next N (ranks 51..50+N).
   - `index-volume`: every coin in that week's top-200-by-volume list, equal weight (N does not apply; one row per filter x death mode). This is the closest buildable stand-in for "every coin alive": the shipped dataset keeps full prices only for coins that reach a weekly top 200.
3. N in {20, 50, 100} (not for `index-volume`).
4. Death mode: `exit` (sold at the last price on the death date: headline, lower bound) and `zero` (marked to zero on the death date: upper bound).

Rows: 2 filters x 3 strategies x 3 N x 2 death modes = 36, plus `index-volume` 2 filters x 2 death modes = 4. Total 40.

## Reported per row
survivors %, all %, gap (pp), dead coins held (ALL run). Output: `STRATEGY-RESULTS.md`, produced by `node scripts/grid.mjs` (no hand edits).

## How the default view is chosen (declared before results)
The page default is fixed now, before results: `longtail`, `top-volume`, N=20, death mode `exit`. Reason: it is the organiser seed's own rule ("buy the top-20 Solana coins by 24h volume each Monday") applied to Solana-native tokens, which is what a Solana trader means by it; `exit` is the conservative lower bound. Whatever its gap turns out to be (also near zero), it is the default; the page text also names the big-cap (`all`) row and the widest and narrowest gaps of the grid, so near-zero rows stay visible.

## Result and default view (written AFTER results, 2026-12-05; grid above unchanged)
Full table: STRATEGY-RESULTS.md (40 declared rows + 6 rows marked "added after results"; one column marked "added after results").
- Default view stays the pre-declared row 21: `longtail`, `top-volume`, N=20, `exit`. Survivors -99.44%, with dead coins -99.51%, gap -0.07 pp, 0 dead coins held. In money: $10,000 ends at $56 on survivors and $49 with the dead back in (honest balance 12% smaller).
- Recommended page framing (one paragraph): A Solana trader who backtests "buy the top 20 Solana tokens by 24h volume every Monday" over 2025-2026 loses about 99% either way: here the strategy is the killer, not the bias. The graveyard barely changes big-cap and top-volume rules (rows 1-12: gap +0.03 to -0.27 pp, 0-1 dead coins held), because coins fall out of the top lists long before Coingecko delists them. The bias grows as the rule reaches down the liquidity ladder: ranks 51-70 by volume lose 55% more of the ending balance with the dead back in (row 33), the whole weekly top-200 index 45% (row 39). It is largest when the backtest starts from today's list, the look-ahead most retail tools use (rows 43-46, added after results): the long-tail top-200 index shows -71.6% on today's survivors and -99.4% once every coin that was in the lists is put back. Death mode barely matters (exit vs zero differ by <= 0.6 pp) because delisted coins are rarely still held on their death date.
- Page wording rules from this: show the gap as ending balance ($ or "x% smaller"), not only in pp, and print the pp gap next to it; name rows 1 and 21 (near zero) beside the bigger rows; never call row 33 or 46 the headline without saying which rule and survivor set produced it.
