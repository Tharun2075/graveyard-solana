"""CLI: python3 -m pipeline build [--start 2025-01-01] [--end YYYY-MM-DD] [--offline] ...
       python3 -m pipeline longtail   (long-tail universe filter -> public/data/longtail.json)

The key is read from env COINGECKO_PRO_API_KEY only (never from argv). Use:
  secret-get coingecko-pro longtail-analyst --env COINGECKO_PRO_API_KEY -- python3 -m pipeline build
Exit codes: 0 published or unchanged, 2 no key, 3 version conflict (see public/data/REVIEW-NEEDED.md).
"""
import argparse
import datetime as dt
import os
import sys

from .build import run
from .http import Client
from . import longtail


def _offline_transport(url, headers, timeout):
    raise RuntimeError("offline rebuild: a fetch was needed that is not in cache/ (no network calls allowed)")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main(argv=None):
    sys.stdout.reconfigure(line_buffering=True)
    today = dt.datetime.now(dt.timezone.utc).date()
    ap = argparse.ArgumentParser(prog="python3 -m pipeline", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build", help="fetch (resumable) and publish the dataset")
    b.add_argument("--start", default="2025-01-01")
    # last completed UTC day is today-1; values are revised for 2 days -> cut at today-3
    b.add_argument("--end", default=(today - dt.timedelta(days=3)).isoformat())
    b.add_argument("--out", default=os.path.join(ROOT, "public", "data"))
    b.add_argument("--cache", default=os.path.join(ROOT, "cache"))
    b.add_argument("--per-min", type=float, default=250, help="request pace (Analyst limit 500/min)")
    b.add_argument("--workers", type=int, default=8)
    b.add_argument("--min-days", type=int, default=30)
    b.add_argument("--limit", type=int, default=0, help="smoke run: first N coins per status")
    b.add_argument("--offline", action="store_true",
                   help="rebuild from cache/ only (no key, no network; fails if anything is missing)")
    lt = sub.add_parser("longtail", help="classify ranked coins for the long-tail filter (STRATEGY.md)")
    lt.add_argument("--data", default=os.path.join(ROOT, "public", "data"))
    lt.add_argument("--cache", default=os.path.join(ROOT, "cache"))
    lt.add_argument("--per-min", type=float, default=240)
    a = ap.parse_args(argv)
    if a.cmd == "build" and a.offline:
        client = Client("offline", per_min=10**9, transport=_offline_transport, tries=1)
        res, _ = run(client, a.out, a.cache, a.start, a.end, min_days=a.min_days, workers=a.workers,
                     limit=a.limit, review_dir=os.path.join(a.cache, "review"), list_max_age=float("inf"))
        return 3 if res["result"] == "conflict" else 0
    key = os.environ.get("COINGECKO_PRO_API_KEY", "").strip()
    if not key or key == "YOUR_API_KEY":
        print("COINGECKO_PRO_API_KEY is not set (put it in .env or use secret-get --env).", file=sys.stderr)
        return 2
    client = Client(key, per_min=a.per_min)
    if a.cmd == "longtail":
        out = longtail.build(client, a.data, a.cache)
        return 0 if not out["incomplete"] else 4
    res, _ = run(client, a.out, a.cache, a.start, a.end, min_days=a.min_days, workers=a.workers,
                 limit=a.limit, review_dir=os.path.join(a.cache, "review"))
    return 3 if res["result"] == "conflict" else 0


if __name__ == "__main__":
    sys.exit(main())
