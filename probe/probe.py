#!/usr/bin/env python3
"""Graveyard data probe (T1 gate).

Counts dead Solana coins and how many days of daily prices we can get for them.

  python3 probe/probe.py --platform solana --status inactive [--limit 60]

Key: read from env COINGECKO_PRO_API_KEY when present (Pro root + onchain via Pro),
else keyless (api.coingecko.com, sleep >= 6 s; api.geckoterminal.com, ~2 s).
The key is only ever sent as a request header; it is never printed or written.

Modes
  Pro      : /coins/list?status=inactive&include_platform=true -> Solana addresses ->
             /coins/{id}/market_chart/range (daily) for each; fallback onchain token OHLCV.
  Keyless  : the inactive list is Pro-only (error 10005), so we measure a proxy:
             "zombie" coins still listed on Coingecko with a Solana address
             (24h volume < $1k and price <= -95% from ATH) -> GeckoTerminal pools ->
             daily pool OHLCV (keyless cap: past 180 days).
Output: probe/out/results-<mode>.json and a one-screen summary on stdout.
Stdlib only (no dependencies).
"""
import argparse
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
SAMPLES = os.path.join(HERE, "samples")
UA = "graveyard-probe/0.1 (+hackathon entry)"

KEY = os.environ.get("COINGECKO_PRO_API_KEY", "").strip()
PRO = bool(KEY)
CG = "https://pro-api.coingecko.com/api/v3" if PRO else "https://api.coingecko.com/api/v3"
GT = "https://pro-api.coingecko.com/api/v3/onchain" if PRO else "https://api.geckoterminal.com/api/v2"
CG_GAP = 0.3 if PRO else 6.5   # 500 RPM vs keyless
GT_GAP = 0.3 if PRO else 3.0   # 500 RPM vs keyless ~30/min (stay at 20/min)

_last = {"cg": 0.0, "gt": 0.0}
CALLS = {"cg": 0, "gt": 0, "429": 0, "err": 0}


def _redact(s):
    return s.replace(KEY, "***") if KEY else s


def get(kind, path, params=None, tries=6):
    """GET JSON with pacing and 429/5xx backoff. Returns (status, json_or_text)."""
    base = CG if kind == "cg" else GT
    gap = CG_GAP if kind == "cg" else GT_GAP
    url = base + path + ("?" + urllib.parse.urlencode(params) if params else "")
    hdr = {"Accept": "application/json", "User-Agent": UA}
    if PRO:
        hdr["x-cg-pro-api-key"] = KEY
    delay = 10.0
    for attempt in range(tries):
        wait = _last[kind] + gap - time.time()
        if wait > 0:
            time.sleep(wait)
        _last[kind] = time.time()
        CALLS[kind] += 1
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=hdr), timeout=40) as r:
                return r.status, json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            body = e.read().decode(errors="replace")[:400]
            if e.code == 429 or e.code >= 500:
                CALLS["429" if e.code == 429 else "err"] += 1
                ra = e.headers.get("Retry-After")
                # GeckoTerminal sends Retry-After: 0 -> never trust a value below our own backoff
                sl = max(float(ra) if ra and ra.isdigit() else 0.0, delay)
                print(f"  [{kind}] {e.code} on {path[:60]} -> sleep {sl:.0f}s", file=sys.stderr)
                time.sleep(sl)
                delay = min(delay * 2, 120)
                continue
            try:
                return e.code, json.loads(body)
            except ValueError:
                return e.code, _redact(body)
        except (urllib.error.URLError, TimeoutError) as e:
            CALLS["err"] += 1
            print(f"  [{kind}] net error {_redact(str(e))[:80]} -> retry", file=sys.stderr)
            time.sleep(delay)
            delay = min(delay * 2, 120)
    return 0, "gave up after retries"


def day(ts):
    return dt.datetime.fromtimestamp(ts, dt.timezone.utc).date().isoformat()


def save_sample(name, obj, max_items=5):
    """Keep samples small: trim long lists."""
    def trim(o):
        if isinstance(o, list):
            return [trim(x) for x in o[:max_items]] + ([f"... {len(o) - max_items} more"] if len(o) > max_items else [])
        if isinstance(o, dict):
            return {k: trim(v) for k, v in o.items()}
        return o
    os.makedirs(SAMPLES, exist_ok=True)
    with open(os.path.join(SAMPLES, name), "w") as f:
        json.dump(trim(obj), f, indent=1)


# ---------- GeckoTerminal (onchain) ----------

def gt_best_pool(addr, network):
    st, d = get("gt", f"/networks/{network}/tokens/{addr}/pools", {"page": 1})
    if st != 200 or not isinstance(d, dict) or not d.get("data"):
        return None
    pools = d["data"]
    # most liquid pool first (reserve), then oldest
    pools.sort(key=lambda p: float(p["attributes"].get("reserve_in_usd") or 0), reverse=True)
    a = pools[0]["attributes"]
    return {"pool": a["address"], "name": a.get("name"), "created": a.get("pool_created_at"),
            "reserve_usd": float(a.get("reserve_in_usd") or 0),
            "vol24_usd": float((a.get("volume_usd") or {}).get("h24") or 0), "n_pools": len(pools)}


def gt_daily(network, pool, start_ts):
    """All daily candles back to start_ts, paging with before_timestamp (Pro) or one page (keyless)."""
    rows, before = {}, None
    for _ in range(6 if PRO else 1):
        p = {"limit": 1000, "currency": "usd"}
        if before:
            p["before_timestamp"] = before
        st, d = get("gt", f"/networks/{network}/pools/{pool}/ohlcv/day", p)
        if st != 200 or not isinstance(d, dict):
            break
        lst = d["data"]["attributes"]["ohlcv_list"]
        for r in lst:
            rows[r[0]] = r  # dedupe on timestamp
        if not lst or min(r[0] for r in lst) <= start_ts:
            break
        before = min(r[0] for r in lst)
    out = sorted(v for k, v in rows.items() if k >= start_ts)
    return out


# ---------- Coingecko ----------

def cg_daily(cid, start, end):
    st, d = get("cg", f"/coins/{cid}/market_chart/range",
                {"vs_currency": "usd", "from": start, "to": end, "interval": "daily"})
    if st != 200 or not isinstance(d, dict) or "prices" not in d:
        return st, None
    return st, d


def solana_list(status):
    params = {"include_platform": "true"}
    if status == "inactive":
        params["status"] = "inactive"
    st, d = get("cg", "/coins/list", params)
    return st, d


def run_pro(a):
    st, lst = solana_list("inactive")
    if st != 200:
        print(f"inactive list failed: HTTP {st} {str(lst)[:200]}")
        return {"mode": "pro", "error": f"inactive list HTTP {st}"}
    sol = [c for c in lst if (c.get("platforms") or {}).get(a.platform)]
    save_sample("pro_inactive_solana_sample.json", sol)
    print(f"inactive coins: {len(lst)}; with {a.platform} address: {len(sol)}")
    res = []
    for c in sol[: a.limit]:
        addr = c["platforms"][a.platform]
        st, d = cg_daily(c["id"], a.start, a.end)
        n, first, last = 0, None, None
        if d and d["prices"]:
            n = len(d["prices"])
            first, last = day(d["prices"][0][0] / 1000), day(d["prices"][-1][0] / 1000)
            if not res:
                save_sample("pro_market_chart_range_inactive.json", d)
        row = {"id": c["id"], "symbol": c["symbol"], "addr": addr, "cg_http": st,
               "cg_days": n, "cg_first": first, "cg_last_death": last}
        if n < a.min_days:  # fallback: onchain token OHLCV via its pools
            bp = gt_best_pool(addr, a.network)
            if bp:
                start_ts = int(dt.datetime.fromisoformat(a.start).replace(tzinfo=dt.timezone.utc).timestamp())
                rows = gt_daily(a.network, bp["pool"], start_ts)
                row.update({"gt_pool": bp["pool"], "gt_days": len(rows),
                            "gt_first": day(rows[0][0]) if rows else None,
                            "gt_last": day(rows[-1][0]) if rows else None})
        row["usable"] = max(row.get("cg_days", 0), row.get("gt_days", 0)) >= a.min_days
        res.append(row)
        print(f"  {c['id'][:30]:30} cg={n:4d} gt={row.get('gt_days', '-')!s:>4} death~{last}")
    return {"mode": "pro", "inactive_total": len(lst), "inactive_solana": len(sol),
            "tested": len(res), "usable": sum(r["usable"] for r in res), "rows": res}


def run_keyless(a):
    out = {"mode": "keyless"}
    st, d = solana_list("inactive")
    out["inactive_list_http"] = st
    out["inactive_list_reply"] = d if st != 200 else f"{len(d)} coins"
    print(f"inactive list keyless: HTTP {st} {str(d)[:160]}")
    st, lst = solana_list("active")
    if st != 200:
        out["error"] = f"active list HTTP {st}"
        return out
    sol = {c["id"]: c["platforms"][a.platform] for c in lst if (c.get("platforms") or {}).get(a.platform)}
    out["active_total"], out["active_solana"] = len(lst), len(sol)
    print(f"active coins {len(lst)}; with {a.platform} address {len(sol)}")
    # market data for all listed Solana coins, 250 ids per call (cached for a day: ~10 min keyless)
    ids, mk = list(sol), []
    mcache = os.path.join(OUT, "markets-keyless.json")
    if os.path.exists(mcache) and time.time() - os.path.getmtime(mcache) < 86400:
        mk = json.load(open(mcache))
        print(f"  markets from cache {mcache} ({len(mk)} rows)")
    for i in (range(0, len(ids), 250) if not mk else []):
        st, d = get("cg", "/coins/markets", {"vs_currency": "usd", "ids": ",".join(ids[i:i + 250]),
                                             "per_page": 250, "page": 1})
        if st == 200 and isinstance(d, list):
            mk.extend(d)
        print(f"  markets batch {i // 250 + 1}/{(len(ids) + 249) // 250}: HTTP {st}, have {len(mk)}", file=sys.stderr)
    if mk:
        save_sample("keyless_markets_solana_sample.json", mk)
        os.makedirs(OUT, exist_ok=True)
        with open(mcache, "w") as f:
            json.dump(mk, f)
    nodata = len(ids) - len(mk)
    zombies = [m for m in mk if (m.get("total_volume") or 0) < a.zombie_vol
               and (m.get("ath_change_percentage") is not None and m["ath_change_percentage"] <= -95)]
    out.update({"markets_rows": len(mk), "no_market_row": nodata, "zombies": len(zombies),
                "zombie_rule": f"24h vol < ${a.zombie_vol:g} and price <= -95% from ATH"})
    print(f"market rows {len(mk)} (no row {nodata}); zombies {len(zombies)}")
    zombies.sort(key=lambda m: m.get("ath_date") or "", reverse=a.recent)
    if a.recent:  # meme-era sample: peaked inside the backtest window, oldest first within it
        zombies = sorted([m for m in zombies if (m.get("ath_date") or "") >= a.start], key=lambda m: m["ath_date"])
    start_ts = int(time.time()) - 180 * 86400
    rows = []
    for m in zombies[: a.limit]:
        addr = sol[m["id"]]
        bp = gt_best_pool(addr, a.network)
        r = {"id": m["id"], "symbol": m["symbol"], "addr": addr, "vol24": m.get("total_volume"),
             "ath_chg": m.get("ath_change_percentage"), "ath_date": (m.get("ath_date") or "")[:10]}
        if bp:
            c = gt_daily(a.network, bp["pool"], start_ts)
            if c and not rows:
                save_sample("keyless_gt_ohlcv_zombie.json", {"pool": bp, "ohlcv_list": c})
            vol14 = sum(x[5] for x in c if x[0] >= time.time() - 14 * 86400)
            r.update({"gt_pool": bp["pool"], "gt_days": len(c), "gt_first": day(c[0][0]) if c else None,
                      "gt_last": day(c[-1][0]) if c else None, "gt_vol14_usd": round(vol14, 2)})
        r["usable"] = r.get("gt_days", 0) >= a.min_days
        rows.append(r)
        print(f"  {m['id'][:30]:30} vol24={m.get('total_volume')!s:>10} gt_days={r.get('gt_days', '-')}")
    out.update({"tested": len(rows), "usable": sum(r["usable"] for r in rows), "rows": rows})
    return out


def main():
    sys.stdout.reconfigure(line_buffering=True)
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--platform", default="solana", help="Coingecko asset platform id")
    ap.add_argument("--network", default="solana", help="GeckoTerminal network id")
    ap.add_argument("--status", default="inactive", choices=["inactive"])
    ap.add_argument("--start", default="2025-01-01")
    ap.add_argument("--end", default=dt.date.today().isoformat())
    ap.add_argument("--limit", type=int, default=60, help="coins to fetch history for")
    ap.add_argument("--min-days", type=int, default=30)
    ap.add_argument("--zombie-vol", type=float, default=1000.0)
    ap.add_argument("--recent", action="store_true", help="keyless: test zombies whose ATH is inside the window")
    ap.add_argument("--tag", default="", help="suffix for the results file")
    a = ap.parse_args()
    print(f"mode: {'PRO (key from env, not shown)' if PRO else 'KEYLESS'}")
    t0 = time.time()
    res = run_pro(a) if PRO else run_keyless(a)
    res.update({"args": vars(a), "calls": CALLS, "seconds": round(time.time() - t0),
                "run_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")})
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, f"results-{res['mode']}{a.tag}.json")
    with open(path, "w") as f:
        f.write(_redact(json.dumps(res, indent=1)))
    verdict = "PASS" if res.get("usable", 0) >= 40 else "BELOW 40"
    print(f"\nT1 ({res['mode']}): usable {res.get('usable', 0)}/{res.get('tested', 0)} tested "
          f"(>= {a.min_days} daily points) -> {verdict}. calls {CALLS}. saved {path}")


if __name__ == "__main__":
    main()
