# DATA-PLAN: Graveyard
Status: plan from the data probe, 2026-12-04. Numbers marked (probe) were measured today, keyless and with the Analyst key (T1 PASS: 164 of 200 inactive Solana coins usable, probe/PROBE.md section 4).

## Changes
- 2026-12-04 lt-pipeline (agreed with lt-engine): exact shapes in `public/data/`.
  - `version.json`: `{version, built_at, window:{start,end}, counts, source_calls, incomplete, fetch_failed:[{id, reason}], dups:[{id, date, removed}], content_hash, seconds}`. `reason` is `HTTP 429 x6` (Coingecko) or `onchain: HTTP 429 x6` (GeckoTerminal); `incomplete` is true when the list is not empty.
  - `universe.json`: array, position == `i`; section 6 fields plus `death_basis` (`zombie` | `last_point` | `status_only` | `no_data`), `onchain_vol14_usd`, `days` (daily points in the window) and `data` (`ok` | `none` | `fetch_failed`). Inactive coins with no prices at all stay in with `death_basis: no_data`, `death_date: null` (never dropped). `last_point` = inactive series stops > 14 days before the window end; `status_only` = inactive, no zombie date, series runs into the last 14 days.
  - `ranks.json`: `{"YYYY-MM-DD" (Sunday): {"volume": [i, ... <= 200], "market_cap": [i, ... <= 200]}}`.
  - `prices.json`: array by `i`: `[start_day_offset_from_window.start, close|null, ...]` (null inside = gap day) or `null`. Full closes for coins ever in a weekly top 200; last 30 closes up to `death_date` for other dead coins; `null` otherwise.
  - Value at date D = state at D 00:00 UTC. GeckoTerminal day candles are shifted +1 day (candle D close/volume -> D+1 00:00) to match Coingecko daily points.
  - Window end default = today - 3 days (last completed UTC day, minus the 2-day revision period).
  - The CSV is `public/data/graveyard.csv` (not `public/graveyard.csv`); extra columns `status`, `death_reason`, `death_basis`, `source`; one row per coin with a `death_date` (delisted and listed zombies).
  - 2026-12-05 lt-strategy: `public/data/longtail.json` = `{version, built_at, data_version, data_hash, rule, checked, classified_by_platforms_only, excluded_count, excluded:[{id, symbol, status, reason}], fetch_failed, incomplete}`, built by `python3 -m pipeline longtail` (one `/coins/{id}` call per listed coin ever in a weekly top 200, cached in `cache/coins/`; delisted coins answer 404 and are classified by their `/coins/list` platforms). Rule in STRATEGY.md axis 1. Engine option `universeFilter: "longtail"`, CLI `--filter longtail`.
  - 2026-12-05 lt-strategy: graveyard.csv text cells starting with `= + - @ TAB CR` get a leading `'` (coin names are attacker-controlled; spreadsheet formula injection). Numeric columns unchanged. `python3 -m pipeline build --offline --end <window end>` rebuilds from cache/ with no key and no network.
  - Onchain afterlife (`onchain_last_date`, `onchain_vol14_usd`) is fetched for inactive coins and for coins on the GT fallback only (call budget), not for listed zombies with full Coingecko data.

## 1. Universe
- A coin is a "Solana coin" when Coingecko lists a `solana` platform address for it (`/coins/list?include_platform=true`). Native SOL is added by hand (it has no platform address).
- Two universes, built from the same files:
  - SURVIVORS = Solana coins in today's active list (probe: 7,019-7,021 of 21,071 active coins carry a Solana address).
  - GRAVEYARD = SURVIVORS + Solana coins in `/coins/list?status=inactive&include_platform=true` (Analyst+; probe: 3,743 of 38,500 inactive coins carry a Solana address).
- Dates: 2025-01-01 to the last completed UTC day before the build (target 2026-11-30). If inactive history turns out to start later for most coins, the window starts where >= 40 dead coins have data (T1).
- Point in time: a coin enters the universe on its first daily point; nothing uses data from after the decision date (no look-ahead). The survivor run is the biased one on purpose: it ranks only among coins that are still listed today, which is what a backtest on today's coin list does.
- Zombies (still listed, but dead by the rule below) stay in both universes and trade at their market price; they are only labelled "dead at <date>" in the dead-coin list. The headline gap therefore measures delisting bias only, and is a lower bound.
- Probe finding (keyless, 2026-12-04): 4,012 of the 7,019 still-listed Solana coins are zombies by the snapshot rule (24h volume < $1k and <= -95% from ATH); 3,064 report zero 24h volume; 2,854 of the zombies peaked in 2025-2026. So the dead are the majority even before the delisted ones are added.
- Optional third line, buildable without Pro (fallback if T1 fails on delisted coins): TODAY'S-LIST = only coins in today's top 200 Solana coins by volume, ranked back in time. This is the look-ahead backtest most retail tools run, and the gap TODAY'S-LIST vs GRAVEYARD includes the zombies. Ship it only as a toggle; the headline stays SURVIVORS vs GRAVEYARD.

## 2. "Dead": exact definitions and the death date
- DELISTED (primary): the coin is in Coingecko's inactive list (the list carries no delisting date). Probe: inactive series often keep daily points to today (e.g. `amber` to 2026-12-04 with ~$2 daily volume), so the last point is NOT the death. death_date = the earlier of (a) the coin's zombie date (rule below, computed on its own series) and (b) its last daily point in `/coins/{id}/market_chart/range`. death_price = close on death_date. If (a) never fires, the coin is dated at its last point and flagged `death_basis: status_only`.
- ONCHAIN-AFTERLIFE: if GeckoTerminal still has a pool for the token after death_date, record `onchain_last_date` and `onchain_vol14_usd`; used for the sensitivity view and the CSV, not the headline.
- ZOMBIE (label only): still listed and, on some date D, (a) trailing 14-day summed volume < $1,000 (Coingecko `total_volumes`, else GeckoTerminal pool volume) and (b) close <= 5% of the running maximum close up to D. zombie_date = first such D that is never followed by 7 consecutive days back above both thresholds. Probe keyless used the snapshot form: 24h volume < $1,000 and `ath_change_percentage` <= -95.

## 3. Strategy rules (from IDEA.md)
- R1 top-N by 24h volume: every Monday 00:00 UTC, rank coins by the Sunday 00:00 UTC `total_volumes` point (24h volume known before the trade), buy the top N equal weight at the Monday 00:00 close, hold one week. N in {10, 20, 50}, default 20.
- R2 top-N by market cap: same, ranked by `market_caps` (coins with market cap 0 / missing are skipped that week; many meme coins report 0 when supply is unverified: say so on screen).
- R3 fixed list: user picks coins by symbol or address (dead ones allowed), equal weight, weekly rebalance.
- Costs: 50 bps per side default (DEX fee + slippage), editable. No leverage, no shorting, cash earns 0.
- Output per run: equity curve, total return, max drawdown, number of dead coins held, the fault table.

## 4. Historical ranks from market_chart
- One call per coin: `/coins/{id}/market_chart/range?vs_currency=usd&from=2025-01-01&to=<end>&interval=daily` (> 90 days -> daily 00:00 UTC points; docs). Gives `prices`, `market_caps`, `total_volumes`.
- Normalise: timestamp -> UTC date; drop the trailing intraday "now" point (not at 00:00); dedupe on (coin, date) keeping the last; values revised up to 2 days after the date (docs), so the build cuts at end - 2 days.
- Ranking is done once over GRAVEYARD per Sunday; the SURVIVORS ranking is the same order with inactive coins filtered out (no second pass, and the two runs cannot drift apart).
- Only coins that reach the top 200 by volume or market cap in any week keep full daily closes in the shipped dataset; the rest are dropped after ranking (they can never be bought by R1/R2 with N <= 50). Every dead coin keeps its last 30 closes and death data for the list and CSV.

## 5. Call budget (Analyst: 500,000 calls / month, 500 RPM)
| step | calls (est) |
|---|---|
| `/coins/list` active + inactive, `include_platform=true` | 2 |
| market_chart/range, one per Solana coin (7,021 active + 3,743 inactive, probe) | ~10,800 |
| fallback for coins with < 30 Coingecko days: onchain `tokens/{addr}/pools` + `pools/{pool}/ohlcv/day` (<= 4 pages of 6 months; probe: 23% of inactive coins need it, 131 GT calls per 200 coins) | ~2,500 inactive + ~2,000 active fallbacks x ~3 = ~13,500 |
| `/coins/markets` today, 250 ids per call (labels, current status) | ~50 |
| total one full build | ~24,400 (4.9% of the month) |
- Pace 400 RPM (80% of 500) -> about 1 hour per full build; 4 full builds before 12-14 stay under 100k. Wallet replay proxy: 1 call per new mint per day, cached 24 h.
- Checkpointing: each coin's raw reply is cached as `cache/cg/<id>.json`; a re-run skips cached coins, so a crash or 429 storm resumes, not restarts.

## 6. Dataset files (shipped in `public/data/`, versioned)
- `version.json`: `{version, built_at, window, counts, source_calls}`; bumped once per build by compare-and-set (T3).
- `universe.json`: array of `{i, id, symbol, name, addr, status: active|inactive, first_date, death_date, death_price, death_reason: delisted|zombie|null, onchain_last_date, source: cg|gt}`.
- `ranks.json`: per Sunday, top-200 coin indexes by volume and by market cap (GRAVEYARD order).
- `prices.json`: per coin index `[start_day_offset, close, close, ...]` (Float, 6 significant digits), `null` for no data.
- `public/graveyard.csv`: one row per dead Solana coin: id, symbol, name, address, death_date, death_price, peak_price, peak_date, drawdown, onchain_last_date. Attribution line in the header comment (licence check open, ARCH.md).
- Size target < 25 MiB per file (Pages limit), < 8 MB brotli total. Raw cache stays out of git.

## 7. Dead coins entering and leaving a portfolio (the honest choice)
- Entering: a coin can be bought only if it has a point on the ranking Sunday and on the Monday trade day.
- Dying while held (headline): the position is sold at death_price on death_date and the cash waits for the next Monday. This is optimistic for the dead coin (a real holder often could not exit at the last quote), so the survivorship gap we show is a LOWER BOUND. The screen says this in one line.
- Sensitivity toggle: "mark to zero after death" (pessimistic upper bound) and "follow onchain price" (GeckoTerminal close after delisting, when a pool still trades). The CSV and the chart footnote name which mode produced the numbers.

## 8. Fault cases (T2) and what the engine does
| case | rule | shows in fault table as |
|---|---|---|
| (a) gap in a held coin's prices | carry the last close through the gap; gaps up to 14 days are normal in inactive series (probe: 11-13 days), so a gap never kills a coin by itself; death comes only from the death_date rule in section 2 | `gap <coin> <from>..<to> (n days, carried)` |
| (a') gap on a ranking Sunday | coin not rankable that week (no volume point), cannot be bought; held position still valued at last close | `unranked <coin> <date>` |
| (b) delisted mid-week | sold at death_price on death_date (or zero in sensitivity mode); cash until next Monday; never dropped silently | `dead <coin> at <date> price <p>` |
| (c) 429 mid-run | pipeline only: Retry-After / exponential backoff (10 s to 120 s), resume from cache; after 6 failed tries the coin is listed as `fetch_failed` in `version.json` and the build is marked incomplete (UI banner), never silently shorter | `fetch_failed <coin> (HTTP 429 x6)` |
| (d) duplicated price point | dedupe on (coin, UTC date), keep last; count logged | `dup <coin> <date> (n removed)` |
- The engine never removes a coin from history; every run ends with the fault table, even when it is empty.

## 9. The moment the Pro key arrives (in order)
1. Done 2026-12-04: `secret-get coingecko-pro longtail-analyst --env COINGECKO_PRO_API_KEY -- python3 probe/probe.py --platform solana --status inactive --limit 200` -> T1 PASS, 164/200 usable, 0 x 429 at ~160 calls/min.
2. Next: the pipeline (`make data`) runs the same way, the key only injected by `secret-get ... --env`, never exported into a file; cache per coin so a re-run resumes.
3. Then T2/T3 tests; the fault table must show `status_only` deaths and long carried gaps.
