# RESULTS: retest of the published rows 39 and 46 (plan: RETEST.md, committed before these results)

Produced by `node scripts/retest.mjs --out retest` on branch `retest` (engine unchanged apart from a read-only trace; `npm test` 91/91 passes; `node scripts/grid.mjs` reproduces STRATEGY-RESULTS.json rows 1-46 byte for byte). Every number below is in `retest/results.json` (unrounded); weekly holdings, weights, exclusions and returns per line are in `retest/out/weeks-A.json`, `weeks-B.json`, `weeks-C.json`; per-coin event-study rows in `retest/out/check2-coins.json`. Rounding here is for reading only.

The three lines (long-tail, index-volume, 50 bps per side, death exit, $10,000 from 2025-01-06 to 2026-12-01):
- A = today's top 200 (row 46 survivors), B = still listed, point in time (row 39 survivors), C = full history with delisted coins (row 39 all).

## Reproduction (source: results.json `reproduction`, `endValuesUsd`)
| line | published | engine now | exact end value |
|---|---|---|---|
| A today's top 200 | -71.62% | -71.62% | $2,838.4309847565346 |
| B still listed | -98.84% | -98.84% | $115.69384548153705 |
| C full history | -99.37% | -99.37% | $63.294892985945594 |
All three equal the unrounded STRATEGY-RESULTS.json values exactly. Weekly returns multiply back to the end value (error < 2e-16, `lineChecks`).

## Check 1: where the gap comes from (source: results.json `check1`)
Log bridge: weekly log-return differences add up to ln(end ratio) with a residual of 4e-16 (A->B) and 2e-16 (B->C).

| step | ln(end ratio) | weeks with different holdings | top 1 week share | top 5 weeks share | gross top 1 / top 5 |
|---|---|---|---|---|---|
| A->B ($2,838 -> $116) | -3.2001 | 99 of 100 | 7.61% (2025-01-13) | 21.27% | 5.19% / 14.51% |
| B->C ($116 -> $63) | -0.6031 | 74 of 100 | 8.05% (2025-09-22) | 28.47% | 6.85% / 24.22% |

In plain words: neither step rests on a few weeks. Over three quarters of each step is spread across the other 95 weeks.

Top weeks and the coins behind them (`check1.AB.top`, `check1.BC.top`):
- A->B top 5: 2025-01-13, 2025-06-16, 2025-07-14, 2025-01-27, 2026-10-05. Line A holds 52 coins a week on average, B 89. The drivers are coins B holds and A cannot (not in the 2026-11-29 list), each about 1% of B, losing that week (for example solana-swap, fartcat, ikun, kled-ai, moonpig in 2025-06-16; claudia, octo-protocol, hallow-inu, socket, self-aware-meme-2 in 2026-10-05). In 2025-01-13 the largest single item is fartcoin: A held it at 2.6%, B at 0.9%, so A got about three times more of its rise. Trading cost differences are small (0.1-0.2 pp per week).
- B->C top 5: 2025-09-22, 2025-09-08, 2025-09-29, 2025-11-03, 2026-11-09. The drivers are coins that were later delisted and fell hard while C held them (memeless, aiiy, good-coin, blosk-io, tsunami-2, baseball-thief, fefe-2, firepool, ah-shit-here-we-go-again, gigahug). None of them died while held.

The one dead coin held (`check1.deadHeldInC`):
| coin | weeks held | death date (basis) | death price | own contribution, within-week (primary) | leave-one-out (secondary) |
|---|---|---|---|---|---|
| Snake AI (snake-ai) | 5 (2025-02-03 .. 2025-06-09) | 2025-06-10 (last data point) | 0.00226872 | ln -0.0013049 = **0.22%** of B->C | end $63.30055441095772 without it = **0.015%** of B->C |

Surprise (added after results, `addedAfterResults.check1DelistedHeldInC`): line C held **80 different later-delisted coins** over 200 coin-weeks; only 1 was still held on its death day, which is all the grid's "dead held" column counts. Taken together, the within-week contribution of those 80 coins is ln -0.6959, 115% of the B->C step (more than 100% because C also spreads money thinner over B's coins, which offsets a little). So the $116 -> $63 step is real delisting bias, but it comes from holding coins on their way down to delisting, not from the death sale.

Verdict: concentration null. The today's-list step ($2,838 -> $116) is broad (99 of 100 weeks differ, top week 7.6%) and comes from which coins the universe lets in. The $116 -> $63 step is also broad (top week 8.0%) and is not driven by the one coin that died while held (0.22%).

## Check 2: how far delisted coins fell before they died (source: results.json `check2`, `addedAfterResults.check2NotCoveredSplit`)
Death date and last price are the pipeline's inferred ones (zombie rule first, else the last data point, else status only), so "84 days before death" often means 84 days before the coin went quiet, not before CoinGecko removed it.

| cohort | coins | covered (close at D-84 +-3 days) | median 84-day return | lost >= 90% in 84 days | last price < 1% of series high | median last price / high |
|---|---|---|---|---|---|---|
| all delisted with history | 3,511 | 644 | -31.73% | 5.90% (38 of 644) | 5.81% (204 of 3,511) | 0.456 |
| of those, ever in a weekly top 200 | 119 | 63 | -72.80% | 28.57% (18 of 63) | 62.18% (74 of 119) | 0.0035 |
| no price history (never valued) | 232 | - | - | - | - | - |

Not covered: all coins 2,708 had no close within +-3 days of D-84 (1,661 because their price series starts later: median priced life 72 days; 1,047 because of a gap) and 159 died before 2025-03-26 (D-84 before the window). Ever-ranked: 54 no close (45 short series, 9 gap), 2 before the window. Death basis, all: 1,874 zombie, 1,300 last point, 337 status only. The 232 coins without history (`death_basis` no_data) are reported only as a count.

In plain words: across all 3,511 delisted coins the typical last observed price is not a wipeout (median -32% over 84 days, only 6% below 1% of their high), so "collapse" wording does not hold for delisted coins in general. It does hold for the coins a strategy could actually have bought: of the 119 delisted coins that ever made a weekly top 200, the median fell 73% in the 84 days before death and 62% ended below 1% of their high. Limits: the high is the 2025-2026 window high only, and only 644 of 3,511 coins (63 of 119) have a close 84 days before death.

## Check 3: dead-coin price rule (source: results.json `check3`, `check3checks`)
Dead coins sold at 100%, 50% and 0% of their engine death price; everything else identical. Lines A and B contain no delisted coins and do not move. The 232 no-history coins stay excluded in all three runs (no price, never buyable).

| recovery | C end value | gap C - B (pp) | C vs B end value | gap C - A (pp) | C vs A end value |
|---|---|---|---|---|---|
| 100% (published) | $63.294892985945594 | -0.5239895249559146 | -45.29% | -27.75136091770589 | -97.770% |
| 50% | $62.803496021609504 | -0.5289034945992754 | -45.72% | -27.756274887349253 | -97.787% |
| 0% | $62.31196153803409 | -0.5338188394350296 | -46.14% | -27.761190232185008 | -97.805% |
100% equals row 39 ALL exactly; 0% equals row 40 (hold to zero) exactly.

In plain words: the dead-coin price rule does not drive the result (100% vs 0% recovery moves C by $0.98). This does not show that dead coins do not matter: the strategy held only one coin on its death day, and check 1 shows the later-delisted coins cost money while they were held.

## Check 4: wallet card counts
See WALLET-COUNTS.md. The card is unclear, not wrong: "42 dead" = 20 delisted + 22 still-listed zombies; "52 still listed" = 30 alive + 22 zombies; 72 - 20 = 52.

## What this means for the headline
- $10,000 -> $2,838 (today's top 200) / $115.69 (still listed, point in time) / $63.29 (full history) reproduces exactly.
- The big step is the look-ahead list, and it is broad, not one lucky week.
- The full-history step is broad too and comes from 80 later-delisted coins held while they fell; the death-price rule and the single coin that died while held explain almost none of it.
- Collapse wording is supported for delisted coins that once ranked, not for all 3,511.
