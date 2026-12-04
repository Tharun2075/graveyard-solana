# ARCH: Graveyard (Solana DEX backtester that keeps the dead coins)
Status: proposal from the data probe, 2026-12-04. BUILD: INTERNAL hackathon entry, public MIT repo; every dependency MIT / Apache-2.0 / BSD / ISC.
Tool rung: (1) CLI + scripts. No MCP, no code-mode: the product is a batch pipeline plus a static page.

## Shape in one picture
```
 offline (our Mac or CI, key in env)            Cloudflare free tier                      browser
 ------------------------------------          ---------------------------------         -----------------------------
 pipeline/ (Python stdlib)                     Pages: static site + data/*.json  ----->  TS backtest engine (same code
   coins/list?status=inactive + active list       (dataset is a build artefact)            as the Node CLI/tests) runs
   market_chart/range daily per Solana coin                                                 both universes, draws chart
   GT/onchain pool OHLCV fallback              Pages Function /api/* (key = secret) <-->  wallet replay: price of mints
   -> data/universe.json, prices, ranks          onchain token OHLCV, Cache API 24h        not in the static dataset
   -> public/graveyard.csv                                                                  Solana RPC (public, CORS *)
                                                                                           getTokenAccountsByOwner,
                                                                                           getSignaturesForAddress
```
The Coingecko key never reaches the browser: the browser only reads static files and calls `/api/*` on our own origin; the Function adds `x-cg-pro-api-key` from `env.COINGECKO_PRO_API_KEY` (set with `wrangler pages secret put`). Coingecko blocks direct browser calls anyway (CORS / error 1020, PITFALLS.md).

## Parts -> what we reuse (REUSE first)
| part | REUSE -> | licence | why / rejected |
|---|---|---|---|
| data fetch + cache | Python 3 stdlib (`urllib`, `json`, `fcntl`, `os.replace`), extended from `probe/probe.py` | PSF | already proven against both APIs today; rejected the official `coingecko` Python SDK only because the probe needs no dependency; switch if it saves code (SDK is Apache-2.0) |
| compare-and-set cache (T3) | `os.open(O_CREAT|O_EXCL)` lock file + write to temp + `os.replace` + `version.json` counter | stdlib | atomic rename = no partial file; conflict -> `REVIEW-NEEDED.md`, never merge |
| backtest engine | own TypeScript module `engine/` (pure functions, no deps) | ours (MIT) | rejected backtrader / vectorbt (Python-only, GPL / commercial-licence parts) and bt.js libs (none handle delisting); ~300 lines, must run in browser and Node with identical numbers |
| engine tests (T2) | Vitest | MIT | fault fixtures for gap, delist, duplicate, 429 log |
| front end build | Vite + TypeScript | MIT / Apache-2.0 | static output for Pages |
| UI | Preact | MIT | 4 KB; one screen does not need React |
| the chart + split animation | d3-scale, d3-shape, d3-axis (SVG) | ISC | one signature effect (line splits in 900 ms) is a path tween; rejected uPlot (canvas, harder to animate the split) and Chart.js (template look) |
| Solana RPC | `@solana/kit` | MIT | typed RPC calls; or raw `fetch` JSON-RPC (2 methods only) if bundle size matters |
| wallet connect (read-only) | `@wallet-standard/app` (+ Phantom via Wallet Standard) | Apache-2.0 | `connect` only, never `signMessage` / `signTransaction`; paste-address works without any wallet |
| hosting | Cloudflare Pages (static) + Pages Functions | free plan | limits checked (context7, developers.cloudflare.com/pages/platform/limits): 25 MiB per file, 20,000 files, Functions share the Workers free 100,000 requests/day |
| deploy | `wrangler` CLI with our THATCHED Cloudflare token | MIT/Apache | `wrangler pages deploy dist` |
| fonts | Instrument Serif, Geist, Geist Mono, Inter (OFL), self-hosted | OFL | from IDEA.md LOOK |

## What runs where
- Offline pipeline (needs the Pro key): builds the dataset once (~25k calls, ~1 h, see DATA-PLAN.md), writes versioned files, and the `graveyard.csv` export. Re-run before the final deploy.
- Client side: the whole backtest. The dataset is small enough (target < 8 MB brotli, see DATA-PLAN.md) that both runs take < 1 s in the browser; this keeps the live URL fast, costs no Worker requests, and makes "the numbers are right" checkable: the same engine runs in `npm test` and `node cli.mjs`.
- Server side (Pages Function, only what must be live): `GET /api/token-ohlcv?mint=<base58>` -> Pro `onchain/networks/solana/tokens/{mint}/ohlcv/day?include_inactive_source=true&limit=1000` (Analyst+), cached 24 h in the Cache API, mint validated (base58, 32-44 chars), per-IP soft limit. Used by wallet replay for mints that are not in the static dataset. Nothing else is proxied.
- Solana RPC: called from the browser directly to `https://api.mainnet-beta.solana.com` (probe 2026-12-04: returns `access-control-allow-origin: *`; `getTokenAccountsByOwner` jsonParsed returned 671 accounts and `getSignaturesForAddress limit 1000` returned 1000 for a normal wallet; it answered 403 "Access forbidden" for a giant exchange-style wallet). Per-user IP limits then apply to each visitor, not to us. Both token programs must be queried: Token (`TokenkegQ...`) and Token-2022 (`TokenzQdB...`, many pump.fun-era mints).
  - Other free keyless RPCs tested the same day: `solana-rpc.publicnode.com` (CORS *, signatures OK but `getTokenAccountsByOwner` "Request blocked"), `solana.drpc.org` ("not available on free plan"), `rpc.ankr.com/solana` (needs key). No sign-up for any RPC (rule). Fallback for the demo: one sample wallet's RPC answers cached as JSON in the repo with the fetch date shown on screen ("cached on <date>", not presented as live).
- Wallet replay v1 (cut-safe): mints the wallet holds or held (token accounts incl. zero balance) -> matched to the dataset by Solana address -> "of the coins you touched, K are dead; equal-weight hold since first seen: survivors +X% vs all -Y%". v2 (if time): last <= 200 signatures -> `getTransaction` (jsonParsed) pre/post token balances -> real buy/sell dates, throttled to ~4 req/s with a progress bar.

## README "one command"
- `make demo` on a clean clone: `npm ci && npm run build && npx wrangler pages dev dist` (or `vite preview`), serving the committed dataset snapshot in `public/data/` (real pipeline output, build date shown in the footer). No key needed to see the chart; with `.env` holding `COINGECKO_PRO_API_KEY` the wallet-replay price proxy also works locally (`wrangler pages dev` reads `.dev.vars`; the Makefile copies `.env` -> `.dev.vars`, both gitignored). Target < 5 min (T4).
- `make data`: runs the pipeline with the key (about 1 h), then `make test` (Vitest engine faults + a dataset sanity check), then `make demo`.
- `make deploy`: `wrangler pages deploy dist --project-name graveyard`, after `make leakcheck` (`git grep -n -i -E "cg-[a-z0-9]{10,}|x-cg-pro-api-key: ?[A-Za-z0-9]"` must return nothing; T7).
- Judges re-running after 2026-12-31 need their own key (Analyst access ends then): README says so (PITFALLS.md).

## Risks found by the probe
- Inactive data is Pro-only end to end: keyless `/coins/list?status=inactive` and `/coins/{inactive}/history` both answer 401 error 10005; keyless `/coins/{inactive}/market_chart` answers 404 "coin not found". With the Analyst key (2026-12-04) the same calls answer 200: 3,743 inactive Solana coins, T1 PASS 164/200 usable, 0 x 429 at ~160 calls/min (PROBE.md section 4). The pipeline gets the key only via `secret-get coingecko-pro longtail-analyst --env COINGECKO_PRO_API_KEY -- ...`.
- Publishing `graveyard.csv` = redistributing derived Coingecko data. RULES.md forbids "use it to resell Coingecko data"; a small free CSV with attribution is likely fine but read the API Terms before shipping the download (open item, not blocking the build).
- api.mainnet-beta.solana.com is documented as not for production and may rate-limit a judge; the cached sample wallet keeps the demo working.
