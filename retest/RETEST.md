# RETEST: three checks on the published Graveyard rows 39 and 46, declared before any check output exists

Written: 2026-12-05T11:24Z (UTC), before any retest script was written or run.
Status of these checks: robustness analyses run AFTER the original grid results (STRATEGY-RESULTS.md, rows 1-46). Declaring them now does not make them pre-registered in the original sense; it only fixes what we compute and what we publish before we see it.
Rule: this file is not edited after results. Anything added later goes under "Added after results" at the bottom.

## Code and data
- Code: branch `retest`, based on commit `f76246f6ae98353965348ce4ba101ba2aab6389f` (main, 2026-12-05).
- Planned code changes (committed before they are run): (a) one optional `trace` callback in `RunOptions` of `engine/backtest.ts`, called before and after each Monday rebalance and once at the end; it only reads engine state and must leave every number unchanged; (b) one script `scripts/retest.mjs` beside `scripts/grid.mjs` that calls the same engine. No second engine. Acceptance for (a): `npm test` passes and `node scripts/grid.mjs` reproduces rows 1-46 of the committed STRATEGY-RESULTS.md character for character (apart from the generated-at line).
- Data read by the checks (public/data, dataset v2, content_hash 3adce607938987a51d665e962e7083c09b386a2ea432a1f2f71715623f1cc1c4), sha256:
  - version.json  872a418dcbd8bf285a6768a61db03fa237d0f090f51e68654436b74f5d7121e7
  - universe.json 90db549f15dcdf74d4f8b2ba11f9d19d3039f591e732653dd9c7569c21b949f8
  - ranks.json    7245cfa2a01d58fce419479b3c99aed70f314a92693f84558cc3a1be7b1258ae
  - prices.json   f9b4c231fb966365a9c54d34da14f1b6d188d2aec7a47852a837cbde5d621435
  - longtail.json 67978d15510822db5d9df0607b49b02e184e20643d58122cacc43fdef6201bb1
- No new data is pulled. No CoinGecko calls.

## The three lines (common to checks 1 and 3)
All three: universe filter `longtail`, strategy `index-volume`, cost 50 bps per side, death mode `exit`, start $10,000, first trade Monday 2025-01-06, end 2026-12-01 marked to market.
- Line A "today's top 200": row 46 SURVIVORS run (survivorSet `today-top`: only coins in the 2026-11-29 volume top 200). Published: -71.62%.
- Line B "still listed, point in time": row 39 SURVIVORS run (survivorSet `listed`: every coin not delisted). Published: -98.84%.
- Line C "full history": row 39 ALL run (survivors + delisted). Published: -99.37%. (The ALL run does not depend on survivorSet, so row 46 ALL is the same run.)
Reproduction gate: if the engine does not give -98.84 / -99.37 / -71.62 (2 decimals, as published), stop and report the difference; no check is reported on a non-reproducing run.
End value in dollars = 10000 * (1 + totalReturn), unrounded in results.json.

## Check 1: where the gap comes from
Definition:
- Week w is labelled by its trade Monday M_w (100 Mondays, 2025-01-06 .. 2026-11-30). V_pre(M) = portfolio value on Monday M after marking to that day's closes and after that day's death sales, before rebalancing. Period w runs from V_pre(M_w) to V_pre(M_{w+1}); the last period runs from V_pre(M_100) to the final value on 2026-12-01. V_pre(M_1) = 1.
- Weekly return r_w = V_pre(M_{w+1}) / V_pre(M_w) - 1 (so it includes the rebalance cost paid on M_w, the week's price moves, and any death sale in the week, including one on M_{w+1} itself, which happens before that day's rebalance).
- Saved per week and per line: holdings after rebalance (coin id, weight = value / post-rebalance portfolio value), coins skipped for no Sunday or Monday close (exclusions), deaths in the period (coin, date, sale value), r_w unrounded, rebalance cost share.
Formula (log bridge): for a step X -> Y, c_w = ln(1 + rY_w) - ln(1 + rX_w); the sum over all weeks equals ln(EndY / EndX) exactly (up to float rounding, reported).
- Steps: A -> B (today's top 200 -> still listed) and B -> C (still listed -> full history).
- Per step: number of weeks whose post-rebalance holding sets differ; the top 5 weeks ranked by c_w in the direction of the step's total (most negative first for a negative step); their share = c_w / total (signed; a share can exceed 100% when other weeks offset); also gross share |c_w| / sum |c| as a secondary figure.
- Coin drivers of each top week: per coin i, weekly P&L share p_i = (value at V_pre(M_{w+1}) time, or its death-sale proceeds net of fee, minus its post-rebalance value) / V_pre(M_w); the coins with the largest |pY_i - pX_i| are named, plus the rebalance-cost difference.
- Dead coin(s) held by line C: name, weeks held, death date, death price, and its own contribution, defined two ways:
  (i) primary: within-week log contribution, sum over weeks held of ln(1 + rC_w) - ln(1 + rC_w - p_i,w) (the week as if that slice had earned 0%); share = that sum / ln(EndC / EndB);
  (ii) secondary: leave-one-out engine run of line C with that coin removed from the universe; share = ln(EndC / EndC_loo) / ln(EndC / EndB).
Primary output: share of each step explained by the top 1 and top 5 weeks; the dead coin's share of the B -> C step; exact end values of A, B, C in dollars.
Missing-data rule: the engine's own rules unchanged (no Monday price, no trade; a held coin without a close is carried at its last close; no-history coins can never be bought).
If it shows nothing (no concentration, no dead-coin role), we publish: "The gap between today's-list and full-history backtests is spread over many weeks and is not driven by one coin's death; most of it comes from which coins the universe admits, not from delistings."

## Check 2: how far delisted coins fell before they died
Cohort: every universe coin with status `inactive` and at least one non-null close in prices.json (expected 3,511). Subset: those that appear in any weekly top-200 list (volume or market cap, any of the 100 Sundays).
Definition per coin:
- death date D = universe `death_date` (inferred by the pipeline: zombie rule, else last data point, else status only), the same date the engine uses;
- last price P_D = universe `death_price`, else the last close at or before D (the engine's rule);
- P_84 = close on day D - 84; if missing, the nearest close within +-3 days (distance 1, then 2, then 3; on a tie the earlier day); no close in that window, or P_84 <= 0, or D - 84 before 2025-01-01 -> not covered (reason counted);
- return84 = P_D / P_84 - 1;
- series high H = maximum close from 2025-01-01 to D inclusive (the dataset window only: a peak before 2025 is not seen, which makes H a lower bound);
- under1pct = P_D < 0.01 * H.
Primary outputs (cohort and subset): coverage count (of 3,511), median return84 over covered coins, % of covered coins with return84 <= -90%, % of coins (with H > 0) whose P_D < 1% of H.
Missing-data rule: the 232 delisted coins without any price history are reported as a separate count, never valued at zero and never in any median or percentage.
If it shows nothing (median drop small, few wipeouts), we publish: "Delisted coins were not generally wiped out at their last observed price; we drop the collapse wording."

## Check 3: dead-coin price rule (rows 39 and 46 only)
Definition: in line C, every delisted coin that dies while held is sold at f x its engine death price (universe death_price, else last close at or before the death day), f in {1.0, 0.5, 0.0}, minus the 50 bps sell fee on what is received; everything else identical. Implemented by scaling death_price in a copy of the loaded dataset, not by changing the engine. Lines A and B contain no delisted coins and do not change.
Primary output: end value of C for each f (dollars, unrounded), gap C - B and C - A in pp, and end-value ratio C/B - 1 and C/A - 1.
Checks: f = 1.0 must equal row 39 ALL exactly; f = 0.0 should equal row 40 (death mode zero), reported either way.
Missing-data rule: the 232 no-history coins stay excluded in all three runs (they have no price, so the engine can never buy them); stated with the results.
If it shows nothing (all three equal or nearly), we publish: "The dead-coin price rule does not drive the result" and, if all three are identical, we also say this does not prove that dead coins never matter, only that this strategy rarely held one on its death day.

## Check 4 (small): wallet card counts
Read src/wallet-card.tsx, src/wallet.ts and the replay code; say what each number on the live sample card counts (token accounts, coins in our data, dead = delisted or zombie, not on CoinGecko, "still listed"), whether the card is wrong or only unclear, and the exact text fix. No fix is applied.

## Outputs
retest/RESULTS.md (one table per check, plain words, each number with its source file), retest/results.json (unrounded), retest/WALLET-COUNTS.md, retest/out/*.json (weekly traces). Every figure comes from the engine or from public/data; nulls and surprises are published.

## Added after results
(empty at declaration)

Added 2026-12-05T11:28Z, after the first results were seen (labelled `addedAfterResults` in results.json; nothing above was changed):
- Check 2: the "no close within +-3 days" count is split into "price series starts after D-81" (the coin's priced life is shorter than 84 days) and "gap around D-84", and the median priced life is reported, because 2,708 of 3,511 coins were not covered.
- Check 1: the within-week rule (i) is also applied jointly to every later-delisted coin line C ever held (not only the one held on its death day), with the 10 largest losers, because the single dead coin explained almost none of the B -> C step.
- Check 4: counts were taken by replaying the cached sample wallet offline with the repo's own replayWallet (a throwaway script outside the repo); raw output retest/out/wallet-counts.json.
