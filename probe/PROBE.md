# PROBE: can Graveyard get dead-coin prices? (lt-probe, 2026-12-04)
All calls made today 15:50-17:30 UTC+1, keyless (no Pro key yet). Raw replies in `probe/samples/` (trimmed), doc pages read at https://docs.coingecko.com, run output in `probe/out/results-keyless.json`.

## 1. Coingecko endpoints that matter (docs read 2026-12-04, docs.coingecko.com/llms.txt + .md pages)
| need | endpoint + params | plan | probe result |
|---|---|---|---|
| dead-coin ids with Solana address | `GET /coins/list?status=inactive&include_platform=true` (one reply, no paging; `platforms.solana` = mint) | Analyst+ ("status=inactive ... Analyst plan or above") | keyless: HTTP 401, error 10005 "InActive coin data access is only available for pro-api users" (`samples/inactive_keyless.json`) |
| live-coin ids with Solana address | `GET /coins/list?include_platform=true` | all, keyless OK | keyless 200: 21,071 coins, 7,021 with a `solana` address |
| dead-coin history | `GET /coins/{id}/market_chart?vs_currency=usd&days=max` or `/market_chart/range?from=YYYY-MM-DD&to=YYYY-MM-DD&interval=daily` (> 90 days -> daily 00:00 UTC; `hourly` any 100 days; values revised up to 2 days) | Analyst+ for inactive ids: docs guide "Historical Data for Inactive Coins": "their historical data stays queryable (Analyst plan or above)" via `/history`, `/market_chart`, `/market_chart/range`, and the `/coins/{platform}/contract/{address}/market_chart[/range]` pair | keyless: `/coins/safemoon/history` -> 401 error 10005 (so `safemoon` is a real inactive id and keyless is refused); `/coins/{safemoon,synthetify-token,sunny-aggregator}/market_chart` -> 404 "coin not found" (keyless hides inactive ids). How far back for inactive ids: NOT measurable keyless; docs say full range on Analyst (Basic is capped at 2 years) |
| point-in-time snapshot | `GET /coins/{id}/history?date=dd-mm-yyyy` (price, market cap, 24h vol on that date) | all; inactive ids Analyst+ | same 10005 keyless for inactive |
| today's market data / labels | `GET /coins/markets?vs_currency=usd&ids=<<=250>` or `&category=solana-meme-coins` / `solana-ecosystem`, `order=volume_desc|market_cap_desc`, `per_page<=250`, `page` | all, keyless OK | keyless 200 with 250 ids per call; ~5 calls/min before 429 |
| filter coins by volume / mcap / change | `GET /coins/megafilter?asset_platform_id=solana&volume_usd_max=1000&price_change_percentage_max=-95&price_change_percentage_duration=...` (20 per page, `total` header) | Analyst+ | not tried (Pro-only); useful to list zombies in a few calls |
| pools of a token | `GET /onchain/networks/solana/tokens/{addr}/pools` (`include_inactive_source=true` adds pools inactive up to 1 year) | all; GeckoTerminal keyless `api.geckoterminal.com/api/v2/...` | keyless 200 |
| dead pool daily OHLCV | `GET /onchain/networks/solana/pools/{pool}/ohlcv/day?limit=1000&before_timestamp=<unix>&currency=usd&include_empty_intervals=true`; max 6-month range per call, page back with `before_timestamp` | all; history depth: keyless/Basic past 180 days, Analyst+ "September 2021 to present" | keyless: dead HAWK pool `ExyGVX...2tvr` (0 volume 24h) returned 183 daily rows 2026-06-04..2026-12-03; `before_timestamp=1740000000` -> 401 "only access data from the past 180 days with Public API ... upgrade to the Analyst plan" |
| token-level OHLCV (most liquid pool) | `GET /onchain/networks/solana/tokens/{addr}/ohlcv/day?include_inactive_source=true` | Analyst+ only | not tried |
| onchain token price incl. dead pools | `GET /onchain/simple/networks/solana/token_price/{addrs}?include_inactive_source=true` (recently active pools up to 1 year) | all | not tried |
| new / megafilter pools | `GET /onchain/pools/megafilter`, `/onchain/networks/solana/new_pools` | megafilter Analyst+; new_pools all | not needed for T1 |
| auth / roots | Pro: `https://pro-api.coingecko.com/api/v3` + header `x-cg-pro-api-key`; onchain under `/api/v3/onchain/...`. Keyless: `api.coingecko.com/api/v3`, `api.geckoterminal.com/api/v2` | | wrong root -> 10010/10011 (PITFALLS.md) |

Keyless vs Pro, in one line: everything about DEAD (inactive) coins on the Coingecko side is Pro-only; onchain pool OHLCV works keyless but only for the last 180 days; the 2025-01..2026-11 window needs Pro on both sides.

## 2. Keyless right now
- `/coins/list?status=inactive` keyless: NO (401, 10005). With the key: 3,743 (section 4).
- Keyless market_chart for inactive ids (3 tried: `safemoon`, `synthetify-token`, `sunny-aggregator`, all absent from today's active list): all 404 "coin not found"; `/coins/safemoon/history` gives 10005, which proves the id exists as inactive and the refusal is the plan, not the id.
- A keyless trick to recover dead ids (diff an archived old `/coins/list` against today's) failed: web.archive.org answered "Temporarily Offline" for the CDX and availability APIs today. Not retried; Pro makes it unnecessary.

## 3. GeckoTerminal daily OHLCV for dead Solana pools (Q3)
- Keyless (`api.geckoterminal.com/api/v2`, history capped at 180 days keyless): `results-keyless.json`, 60 still-listed zombies (24h vol < $1k, <= -95% from ATH), oldest ATH first.
  - 49 had a Solana pool on GeckoTerminal; 11 had none. Daily candles in the last 180 days: 0 days 10, 1-29 days 6, 30-89 days 6, 90-179 days 17, full 180 days 10. So 33 of 60 had >= 30 days.
  - 40 pools with 14-day volume < $1k still return daily candles (cope, saber, solfarm, larix, ...): Q3 (>= 10 dead pools) PASSES keyless.
  - Calls: CoinGecko 36, GeckoTerminal 200, 96 x 429 (keyless GT throttles near 30/min and sends `Retry-After: 0`; probe now waits max(Retry-After, own backoff)), 1,764 s.
  - Sample pool: HAWK `ExyGVX...2tvr`, 183 daily candles (`samples/gt_ohlcv_hawk*.json`).
- Meme-era zombies (ATH in 2025-26, `--recent`, stopped after 10 of 25 to save time once Pro arrived): 5 had 0 candles (pool gone or empty), 5 had 53-179 days. Meme pools die harder than DeFi pools.
- Pro (`/onchain/networks/solana/tokens/{addr}/pools` + `/pools/{pool}/ohlcv/day`, `before_timestamp` paging, 6 months per call): rescued 10 of the 46 inactive coins that had < 30 Coingecko days (section 4). History from Sept 2021.

## 4. T1 verdict (Q4): PASS
Run 2026-12-04 19:04 UTC with the Analyst key, `--limit 200` (alphabetical first 200), window 2025-01-01..2026-12-04, `--min-days 30`. Output `out/results-pro.json`, log `out-pro.log`.
- `/coins/list?status=inactive&include_platform=true`: 38,500 inactive coins, 3,743 with a Solana address.
- Of 200 tested: **164 usable** (>= 30 daily prices since 2025-01-01): 154 from Coingecko `market_chart/range`, 10 more from onchain pool OHLCV. Needed 40. PASS by 4x on 5% of the set.
- Coingecko daily points per coin: 0 -> 33, 1-29 -> 13, 30-179 -> 64, 180-364 -> 71, 365+ -> 19. Every market_chart/range call on an inactive id answered 200 with the key (keyless: 404).
- Calls: Coingecko 201, onchain 131, 0 x 429, 0 errors, 127 s (about 160 calls/min, under a third of 500 RPM).
- Extrapolation: 82% usable -> about 3,000 of 3,743 inactive Solana coins. Full run: about 3,743 + ~700 onchain fallbacks, roughly 30 min at 300 RPM.

### "Dead": the precise definition and the death date
- DEAD-DELISTED = in `/coins/list?status=inactive` with a Solana platform address. That list has no delisting date.
- Probe finding that changes the plan: the last Coingecko point is NOT the delisting date. Most inactive series in the sample still run into 2026-06..2026-12, some to 2026-12-04 (`amber`: last point 12-04, 24h volume about $2, gaps up to 11 days; `ai-dragon`: market cap -1, gaps up to 13 days).
- So death_date = the earlier of:
  (a) zombie date: first UTC day D where trailing 14-day summed volume < $1,000 AND close <= 5% of the running max close, never followed by 7 straight days back above both; and
  (b) the last Coingecko daily point.
  death_price = close on death_date. Coins with neither (a) nor a last point before the window end are still DEAD-DELISTED by status, dated at the last point, and flagged `death_basis: status_only` so the UI can say so.
- DEAD-ZOMBIE (still listed) uses rule (a) only and is a label, not part of the headline gap.
- T2 note: inactive series have real 11-13 day gaps; the "carry max 7 days" rule must count these as gaps carried while volume is near zero, not as a death.

### Exact Pro calls (run from build/graveyard; the key never leaves the env)
```
secret-get coingecko-pro longtail-analyst --env COINGECKO_PRO_API_KEY -- \
  python3 probe/probe.py --platform solana --status inactive --limit 200        # T1 sample (done)
secret-get coingecko-pro longtail-analyst --env COINGECKO_PRO_API_KEY -- \
  python3 probe/probe.py --platform solana --status inactive --limit 4000 --tag=-full   # all 3,743
```
Endpoints used: `GET /coins/list?status=inactive&include_platform=true`, `GET /coins/{id}/market_chart/range?vs_currency=usd&from=&to=` (daily for > 90 days), `GET /onchain/networks/solana/tokens/{addr}/pools`, `GET /onchain/networks/solana/pools/{pool}/ohlcv/day?limit=1000&before_timestamp=`. Header `x-cg-pro-api-key`. Leak check: `grep -rn` for the key prefix over the repo and logs found nothing.
