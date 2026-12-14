# Graveyard. Web app: `make demo`, `make test`, `make leakcheck`. Pipeline: `make data`, `make test-pipeline`.
SHELL := /bin/bash
PY ?= python3

.PHONY: demo build test leakcheck data test-pipeline reproduce

# Builds public/data/ from the Coingecko Pro API (~25k calls, resumable via cache/).
# Key source, in order: COINGECKO_PRO_API_KEY already in the environment; .env
# (judges: copy .env.example to .env and paste your key); our keychain via secret-get.
# The key is passed only through the environment, never on the command line.
data:
	@if [ -n "$$COINGECKO_PRO_API_KEY" ]; then \
	  $(PY) -m pipeline build $(ARGS); \
	elif [ -f .env ] && grep -q '^COINGECKO_PRO_API_KEY=' .env; then \
	  set -a; . ./.env; set +a; $(PY) -m pipeline build $(ARGS); \
	elif command -v secret-get >/dev/null 2>&1; then \
	  secret-get coingecko-pro longtail-analyst --env COINGECKO_PRO_API_KEY -- $(PY) -m pipeline build $(ARGS); \
	else \
	  echo "No key: copy .env.example to .env and set COINGECKO_PRO_API_KEY"; exit 2; \
	fi

# Pipeline tests (fake HTTP, no key, no network): T3 compare-and-set, 429 storm, death dates.
test-pipeline:
	$(PY) -m pytest tests/pipeline -q

# Clean install, build, serve dist/ with the /api/token-ohlcv and /api/rpc Pages Functions on http://127.0.0.1:$(PORT).
# Works with no key at all (the page, the chart, the graveyard and the cached sample wallet need none). For live
# wallet prices of coins outside the dataset, copy .env.example to .env and set COINGECKO_PRO_API_KEY: the key is
# handed to the local Function through .dev.vars (gitignored) and never reaches the page.
PORT ?= 8788
demo:
	npm ci
	npm run build
	@: > .dev.vars
	@if [ -f .env ] && grep -q '^COINGECKO_PRO_API_KEY=.' .env; then \
	  grep '^COINGECKO_PRO_API_KEY=' .env >> .dev.vars; echo "demo: price proxy key taken from .env (not printed)"; \
	else echo "demo: no key in .env, serving without the live price proxy (sample wallet still works)"; fi
	@if [ -f .env ] && grep -q '^SOLANA_RPC_URL=.' .env; then \
	  grep '^SOLANA_RPC_URL=' .env >> .dev.vars; echo "demo: Solana RPC relay upstream taken from .env (not printed)"; \
	else echo "SOLANA_RPC_URL=https://api.mainnet-beta.solana.com" >> .dev.vars; echo "demo: Solana RPC relay uses the public mainnet RPC"; fi
	WRANGLER_SEND_METRICS=false npx wrangler pages dev dist --ip 127.0.0.1 --port $(PORT)

# Rebuild the three ending values (A, B, C) from the committed snapshot in public/data. No key, no network.
reproduce:
	@out=$$(mktemp -d) && node scripts/retest.mjs --out $$out >/dev/null && node -e 'const r=require(process.argv[1]); const v=r.endValuesUsd, f=(x)=>"$$"+x.toFixed(2); console.log("A today top 200 "+f(v.A_todayTop200)+"\nB still listed  "+f(v.B_stillListed)+"\nC full history  "+f(v.C_fullHistory)+"\nmatches STRATEGY-RESULTS.json: "+r.reproduction.exactlyEqualsStrategyResultsJson)' $$out/results.json; rc=$$?; rm -rf "$$out"; exit $$rc

build:
	npm run build

test:
	npm run typecheck
	npm test

# No key may ever reach the repo sources or the built site.
leakcheck:
	@if grep -ri "cg-" dist/ src/; then echo "leakcheck: FAIL"; exit 1; else echo "leakcheck: ok"; fi
