<p align="center"><img src="docs/logo-mark.svg" alt="Graveyard logo" width="96"></p>

# Graveyard

A Solana trader testing a long-tail DEX strategy sees how much the dead coins change the result. Graveyard backtests weekly strategies on every CoinGecko coin with a Solana token address, including the 3,743 coins CoinGecko has delisted.

**Live:** https://graveyard-solana.pages.dev

The default view (row 21: Solana-native long-tail coins, top 20 by volume, bought every Monday from 6 Jan 2025 to 1 Dec 2026, 50 bps per side):

| line | $10,000 becomes | return |
|---|---|---|
| Full history incl. the graveyard (dead coins included) | $49 | -99.51% |
| Point-in-time survivors (dead coins left out) | $56 | -99.44% |
| Today's list (added after results: only coins in the last top-200 volume list) | $245 | -97.55% |

![Graveyard hero at 1440 px: $10,000 ends at $56 testing only coins still listed, $49 with the dead ones kept](docs/screenshots/hero-1440.png)

## Quick start

Prerequisites: Node 22.18 or newer (`.nvmrc`), npm. Python 3 is only needed for `make data`.

```sh
cp .env.example .env
make demo
```

Then open http://127.0.0.1:8788 (set another port with `make demo PORT=9000`).

`make demo` runs `npm ci`, builds the site and serves `dist/` with the `/api/token-ohlcv` and `/api/rpc` functions through `wrangler pages dev`.

Server environment (Cloudflare Pages secrets in production, `.dev.vars` locally; neither ever reaches the page):

- `COINGECKO_PRO_API_KEY`: CoinGecko Pro key for `/api/token-ohlcv`.
- `SOLANA_RPC_URL`: Solana RPC URL that the read-only relay `/api/rpc` forwards to (a keyed provider URL in production). Unset: `/api/rpc` answers 503 and the replay shows the labelled cached sample wallet. `make demo` fills it with the public mainnet RPC when `.env` leaves it empty.

- Without a key (leave `COINGECKO_PRO_API_KEY` empty): the whole backtest, every strategy row, the dead-coin table, the CSV downloads and the sample wallet replay work. The dataset ships in `public/data/`.
- With a CoinGecko Pro key in `.env`: a wallet replay can also fetch live daily prices for tokens that are not in the dataset. The key goes to the local server function through `.dev.vars` (gitignored) and never reaches the page.

## How CoinGecko API is used

All calls go to `https://pro-api.coingecko.com/api/v3` with the key in the `x-cg-pro-api-key` header (`pipeline/http.py`).

| endpoint | what it feeds | code |
|---|---|---|
| `/coins/list?include_platform=true` | every listed coin with a Solana token address: the universe | `pipeline/build.py` `load_list` |
| `/coins/list?status=inactive&include_platform=true` | the 3,743 delisted Solana coins: the graveyard | `pipeline/build.py` `load_list` |
| `/coins/{id}/market_chart/range` (daily, usd) | daily price, market cap and volume for listed and delisted coins: weekly rankings, death dates, backtest prices | `pipeline/build.py` `fetch_cg` |
| `/coins/{id}` (no market data, no tickers) | home chain and categories for the long-tail filter | `pipeline/longtail.py` `fetch_detail` |
| `/onchain/networks/solana/tokens/{address}/pools?include_inactive_source=true` | the deepest Solana DEX pool of a token | `pipeline/build.py` `fetch_gt` |
| `/onchain/networks/solana/pools/{pool}/ohlcv/day` | daily pool prices for 588 coins without a usable CoinGecko series | `pipeline/build.py` `fetch_gt` |
| `/onchain/networks/solana/tokens/{mint}/ohlcv/day?include_inactive_source=true` | live prices during a wallet replay, behind a server proxy | `functions/api/token-ohlcv.ts` |

The core result is impossible without CoinGecko: the dead coins come from the inactive-coin list, and their price histories come from the Pro historical chart endpoint. A survivors-only price feed cannot show what the dead coins cost.

## How Solana is used

- The universe is every CoinGecko coin with a Solana token address (native SOL included), from large caps to pump.fun-era tokens. Prices for coins CoinGecko does not chart come from Solana DEX pools through GeckoTerminal on-chain data.
- The wallet replay reads a wallet's token holdings through the site's read-only relay `/api/rpc` (`functions/api/rpc.ts`): it forwards only the two read methods below, refuses batches and bodies over 4 KB, and keeps the RPC provider URL and key on the server. Browsers cannot call the public Solana RPC directly: it answers 403 to any request with a web page's Origin. It is read only: no signature, no transaction. RPC methods (`replay/rpc.ts`):
  - `getTokenAccountsByOwner` for the Token and Token-2022 programs (empty accounts included, so coins sold long ago still count)
  - `getSignaturesForAddress` on each matched token account, to find when the wallet first held it
- "Connect wallet (read only)" finds Solana wallets through the Wallet Standard (`@wallet-standard/app`) and calls only `standard:connect` to read the public address into the replay field, exactly as if it had been pasted; it never requests a signature or a transaction (`src/wallet.ts`).
- Each mint address is matched to the dataset and the holdings are replayed with the same dead-coin rules. If the relay or its RPC answers 403, 429, 502 or 503 (503 also means `SOLANA_RPC_URL` is not set), a cached sample wallet is shown and labelled "not live data".
- Cached and live agree: the cached sample once differed from a live replay of the same wallet (-65% vs +99%) because it skipped the live path's price lookups for 12 coins outside the dataset, and live lookups that hit HTTP 429 silently lost first-seen dates; the sample now stores those price answers and the RPC client retries 429 with backoff (`replay/fetch-sample-prices.ts`, tested in `tests/replay/replay.test.ts`).
- After a replay you start (connect, paste, or the empty box for the sample), a "Your wallet" card at the top of the page gives your own two end values; before that a slim bar links to Connect. The automatic sample replay further down never fills it.

![Your wallet card after replaying the cached sample](docs/screenshots/wallet-card-1440.png)

## Method

Each Monday the strategy buys the top coins on the previous Sunday's list, in equal weight, and holds them for a week. It starts with $10,000 on 1 Jan 2025 (first trade Monday 6 Jan 2025) and stops on 1 Dec 2026. Trading costs 50 basis points (0.5%) per side.

Dataset v2 (content hash `3adce6079389`): 10,763 Solana coins, 3,743 delisted by CoinGecko, 3,511 delisted with a price history, 3,049 still listed but zombie, 100 weekly ranking lists, 1,401 coins that ever ranked. The long-tail universe drops 415 of the 1,401 ranked coins by a data rule (home chain not Solana, or a stablecoin, wrapped, bridged, liquid-staking, tokenized or restaking category); see `STRATEGY.md`.

1. Fees are charged on what changes hands. Coins kept from one week to the next are only topped up or trimmed back to equal weight, and only that difference pays the 0.5%.
2. "Today's list" is the volume list of the last Sunday, 29 Nov 2026. That line only lets the strategy pick coins in that list's top 200 by trading volume: the look-ahead shortcut many backtests take. It was added after the first results and is labelled so wherever it appears.
3. No Monday price, no trade. A ranked coin without a Monday close is not bought that week. A coin already held without a Monday close stays at its last close and is not traded until it has a price again.
4. The last day is valued, not sold. The run ends on Tuesday 1 Dec 2026 with every holding marked at its close. No final selling fee is charged; it would move results by about 0.02 points.
5. A delisted coin cannot be bought after its death date. If it is held on that date, it is sold at its death price (or, in "hold to zero" mode, written down to nothing).
6. Fewer coins than slots means bigger slices. When fewer than N coins can be bought, the money is split equally over the coins actually bought (1/k each), not left in cash.
7. Only delisted coins leave the full-history line. Zombies keep their death date in the data, but they still trade in both lines at market price and are only labelled. So the gap measures delisting bias alone and is a lower bound.

The strategy grid and the default row were declared in `STRATEGY.md` before any grid run.

## Results

Copied from `STRATEGY-RESULTS.md` (generated by `node scripts/grid.mjs`, not edited by hand). Gap = with dead coins minus survivors, in percentage points. `exit` sells a dying coin at its death price; `zero` holds it to nothing.

### Pre-declared rows (survivors = every coin still listed today)

| # | universe | strategy | N | death | survivors | all (with dead) | gap pp | dead held | end value vs survivors (added after results) |
|---|---|---|---|---|---|---|---|---|---|
| 1 | all | top-volume | 20 | exit | -90.27% | -90.27% | +0.00 | 0 | +0.00% |
| 2 | all | top-volume | 20 | zero | -90.27% | -90.27% | +0.00 | 0 | +0.00% |
| 3 | all | top-volume | 50 | exit | -95.17% | -95.43% | -0.27 | 0 | -5.49% |
| 4 | all | top-volume | 50 | zero | -95.17% | -95.43% | -0.27 | 0 | -5.49% |
| 5 | all | top-volume | 100 | exit | -94.77% | -95.04% | -0.27 | 0 | -5.20% |
| 6 | all | top-volume | 100 | zero | -94.77% | -95.04% | -0.27 | 0 | -5.20% |
| 7 | all | top-mcap | 20 | exit | -63.98% | -63.98% | +0.00 | 0 | +0.00% |
| 8 | all | top-mcap | 20 | zero | -63.98% | -63.98% | +0.00 | 0 | +0.00% |
| 9 | all | top-mcap | 50 | exit | -71.49% | -71.46% | +0.03 | 0 | +0.10% |
| 10 | all | top-mcap | 50 | zero | -71.49% | -71.46% | +0.03 | 0 | +0.10% |
| 11 | all | top-mcap | 100 | exit | -73.33% | -73.51% | -0.18 | 1 | -0.67% |
| 12 | all | top-mcap | 100 | zero | -73.33% | -73.51% | -0.18 | 1 | -0.67% |
| 13 | all | band-volume | 20 | exit | -97.27% | -97.36% | -0.09 | 0 | -3.32% |
| 14 | all | band-volume | 20 | zero | -97.27% | -97.36% | -0.09 | 0 | -3.32% |
| 15 | all | band-volume | 50 | exit | -95.97% | -96.17% | -0.20 | 0 | -4.90% |
| 16 | all | band-volume | 50 | zero | -95.97% | -96.17% | -0.20 | 0 | -4.90% |
| 17 | all | band-volume | 100 | exit | -93.41% | -95.12% | -1.71 | 0 | -25.98% |
| 18 | all | band-volume | 100 | zero | -93.41% | -95.12% | -1.71 | 0 | -25.98% |
| 19 | all | index-volume | all | exit | -93.97% | -95.51% | -1.55 | 1 | -25.61% |
| 20 | all | index-volume | all | zero | -93.97% | -95.55% | -1.58 | 1 | -26.24% |
| 21 | longtail | top-volume | 20 | exit | -99.44% | -99.51% | -0.07 | 0 | -12.19% |
| 22 | longtail | top-volume | 20 | zero | -99.44% | -99.51% | -0.07 | 0 | -12.19% |
| 23 | longtail | top-volume | 50 | exit | -99.03% | -99.18% | -0.15 | 0 | -15.06% |
| 24 | longtail | top-volume | 50 | zero | -99.03% | -99.18% | -0.15 | 0 | -15.06% |
| 25 | longtail | top-volume | 100 | exit | -98.86% | -99.38% | -0.51 | 1 | -45.13% |
| 26 | longtail | top-volume | 100 | zero | -98.86% | -99.39% | -0.52 | 1 | -46.00% |
| 27 | longtail | top-mcap | 20 | exit | -94.08% | -94.39% | -0.30 | 0 | -5.10% |
| 28 | longtail | top-mcap | 20 | zero | -94.08% | -94.39% | -0.30 | 0 | -5.10% |
| 29 | longtail | top-mcap | 50 | exit | -89.62% | -89.85% | -0.23 | 4 | -2.24% |
| 30 | longtail | top-mcap | 50 | zero | -89.62% | -90.42% | -0.80 | 4 | -7.70% |
| 31 | longtail | top-mcap | 100 | exit | -91.70% | -92.20% | -0.50 | 5 | -6.06% |
| 32 | longtail | top-mcap | 100 | zero | -91.70% | -92.65% | -0.95 | 5 | -11.49% |
| 33 | longtail | band-volume | 20 | exit | -98.87% | -99.50% | -0.63 | 0 | -55.51% |
| 34 | longtail | band-volume | 20 | zero | -98.87% | -99.50% | -0.63 | 0 | -55.51% |
| 35 | longtail | band-volume | 50 | exit | -99.27% | -99.77% | -0.50 | 1 | -68.51% |
| 36 | longtail | band-volume | 50 | zero | -99.27% | -99.78% | -0.51 | 1 | -69.39% |
| 37 | longtail | band-volume | 100 | exit | -99.25% | -99.76% | -0.51 | 1 | -67.95% |
| 38 | longtail | band-volume | 100 | zero | -99.25% | -99.77% | -0.52 | 1 | -68.81% |
| 39 | longtail | index-volume | all | exit | -98.84% | -99.37% | -0.52 | 1 | -45.29% |
| 40 | longtail | index-volume | all | zero | -98.84% | -99.38% | -0.53 | 1 | -46.14% |

### Rows ADDED AFTER RESULTS (survivors = only coins in the latest weekly top-200 list: the look-ahead list a retail backtest starts from)

| # | universe | strategy | N | death | survivors (today's top 200) | all (with dead) | gap pp | dead held | end value vs survivors |
|---|---|---|---|---|---|---|---|---|---|
| 41 | all | top-volume | 20 | exit | -88.14% | -90.27% | -2.12 | 0 | -17.92% |
| 42 | all | top-mcap | 20 | exit | -67.50% | -63.98% | +3.52 | 0 | +10.82% |
| 43 | all | index-volume | all | exit | -67.55% | -95.51% | -27.96 | 1 | -86.17% |
| 44 | longtail | top-volume | 20 | exit | -97.55% | -99.51% | -1.97 | 0 | -80.09% |
| 45 | longtail | top-mcap | 20 | exit | -90.45% | -94.39% | -3.94 | 0 | -41.21% |
| 46 | longtail | index-volume | all | exit | -71.62% | -99.37% | -27.75 | 1 | -97.77% |

## Rebuild the data

```sh
make data
```

Needs a CoinGecko Pro key in `.env` (or in the environment as `COINGECKO_PRO_API_KEY`). About 25,000 calls; answers are cached in `cache/`, so a stopped run resumes where it left off. It writes `public/data/` (universe, prices, weekly ranks, graveyard CSV, version file). Then `node scripts/grid.mjs` regenerates `STRATEGY-RESULTS.md`.

## Tests

```sh
make test        # typecheck + vitest: engine (hand-computed 3-coin case, faults, long-tail filter), wallet replay and price proxy, UI smoke
make leakcheck   # fails if anything that looks like a key is in src/ or dist/
make test-pipeline   # pytest with a fake API, no key, no network: versioned publish, 429 storms, death dates, CSV formula cells, long-tail rule
```

![Graveyard at 390 px, dark theme](docs/screenshots/graveyard-390-dark-fold.png)

## Limits

- Some coins have gaps in their price history, and some delisted coins have none (232 of 3,743). Survivorship-corrected results are estimates, and the gap is a lower bound (see method item 7).
- Death dates for delisted coins are inferred from the price series (zombie rule, else the last data point), not from an official delisting date.
- This is a research tool, not investment advice.

## Attribution

[Data provided by Coingecko](https://www.coingecko.com/en/api)

[On-chain data provided by GeckoTerminal](https://www.geckoterminal.com)

## License

MIT. See [LICENSE](LICENSE).
