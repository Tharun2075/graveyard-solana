"""Long-tail universe filter: which ranked coins are NOT Solana long-tail tokens (STRATEGY.md, axis 1).

Data rule, no hand-picked list. A coin is excluded when
  (a) its home chain is not Solana: listed coins by Coingecko `/coins/{id}` `asset_platform_id`
      (SOL itself has none and is excluded); delisted coins (that endpoint answers 404) by the
      `/coins/list?status=inactive&include_platform=true` platforms: excluded when any platform
      other than `solana` carries an address; or
  (b) any Coingecko category name of a listed coin matches CATEGORY_RE (stablecoins, wrapped and
      bridged tokens, liquid-staking tokens, tokenized assets, restaking).
Only coins that ever appear in a weekly top-200 list are classified: no other coin can be bought.
Output `longtail.json` in the data dir: {version, rule, data_version, checked, excluded:[{id, reason}], ...}.
"""
import datetime as dt
import json
import os
import re
import urllib.parse

from .http import FetchFailed
from .publish import atomic_write

CATEGORY_RE = re.compile(r"stablecoin|wrapped|bridged|liquid stak|tokenized|restaking", re.I)
RULE = ("exclude when home chain != solana (listed: /coins/{id} asset_platform_id; delisted: any non-solana "
        "platform address in /coins/list?status=inactive) or a category name matches /" + CATEGORY_RE.pattern + "/i")
DETAIL = {"localization": "false", "tickers": "false", "market_data": "false",
          "community_data": "false", "developer_data": "false", "sparkline": "false"}
FILE_VERSION = 1


def _load(path):
    try:
        with open(path) as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return None


def ranked_indexes(ranks):
    out = set()
    for r in ranks.values():
        out.update(r.get("volume") or [])
        out.update(r.get("market_cap") or [])
    return sorted(out)


def classify(coin, detail, platforms):
    """Reason string when the coin is excluded, else None.

    coin: universe row; detail: (status, json) of /coins/{id} or None; platforms: dict from /coins/list.
    """
    if detail is not None and detail[0] == 200 and isinstance(detail[1], dict):
        d = detail[1]
        home = d.get("asset_platform_id")
        if home != "solana":
            return f"home chain {home or 'native (no platform)'}"
        cats = [c for c in (d.get("categories") or []) if isinstance(c, str)]
        hit = next((c for c in cats if CATEGORY_RE.search(c)), None)
        if hit:
            return f"category {hit}"
        return None
    other = sorted(p for p, a in (platforms or {}).items() if p and p != "solana" and a)
    if other:
        return "multi-chain: " + ",".join(other[:3]) + (" ..." if len(other) > 3 else "")
    return None


def fetch_detail(client, cid, cache_dir):
    path = os.path.join(cache_dir, "coins", urllib.parse.quote(cid, safe="-_.") + ".json")
    rec = _load(path)
    if rec is not None:
        return rec["status"], rec["data"]
    st, d = client.get("cg", f"/coins/{urllib.parse.quote(cid, safe='-_.')}", DETAIL)
    keep = None
    if st == 200 and isinstance(d, dict):
        keep = {"asset_platform_id": d.get("asset_platform_id"), "categories": d.get("categories") or []}
    os.makedirs(os.path.dirname(path), exist_ok=True)
    atomic_write(path, json.dumps({"status": st, "data": keep}).encode())
    return st, keep


def build(client, data_dir, cache_dir, log=print):
    universe = _load(os.path.join(data_dir, "universe.json"))
    ranks = _load(os.path.join(data_dir, "ranks.json"))
    version = _load(os.path.join(data_dir, "version.json")) or {}
    plats = {}
    for status in ("active", "inactive"):
        for c in _load(os.path.join(cache_dir, "lists", f"{status}.json")) or []:
            plats[c["id"]] = c.get("platforms") or {}
    idx = ranked_indexes(ranks)
    excluded, failed, no_detail = [], [], 0
    for n, i in enumerate(idx, 1):
        c = universe[i]
        detail = None
        if c["status"] == "active":
            try:
                detail = fetch_detail(client, c["id"], cache_dir)
            except FetchFailed as e:
                failed.append({"id": c["id"], "reason": e.reason})
        if detail is None or detail[0] != 200:
            no_detail += 1
        reason = classify(c, detail, plats.get(c["id"]))
        if reason:
            excluded.append({"id": c["id"], "symbol": c["symbol"], "status": c["status"], "reason": reason})
        if n % 200 == 0:
            log(f"  longtail {n}/{len(idx)}  excluded {len(excluded)}")
    out = {
        "version": FILE_VERSION,
        "built_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "data_version": version.get("version"),
        "data_hash": version.get("content_hash"),
        "rule": RULE,
        "checked": len(idx),
        "classified_by_platforms_only": no_detail,
        "excluded_count": len(excluded),
        "excluded": excluded,
        "fetch_failed": failed,
        "incomplete": bool(failed),
    }
    atomic_write(os.path.join(data_dir, "longtail.json"),
                 json.dumps(out, ensure_ascii=False, indent=0).encode())
    log(f"longtail: checked {len(idx)}, excluded {len(excluded)}, platform-only {no_detail}, failed {len(failed)}")
    return out
