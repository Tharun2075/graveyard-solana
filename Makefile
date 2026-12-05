# Graveyard. Pipeline targets: `make data`, `make test-pipeline`.
SHELL := /bin/bash
PY ?= python3

.PHONY: data test-pipeline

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
