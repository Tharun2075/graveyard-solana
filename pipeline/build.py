"""Graveyard dataset build: universe -> daily series -> death dates -> weekly ranks -> files.

Contract: DATA-PLAN.md sections 1-6 (+ "## Changes"). Stdlib only.
Value at date D always means "state at D 00:00 UTC" (Coingecko daily points; GeckoTerminal
day candles are shifted +1 day so candle D's close/volume sit at D+1 00:00).
"""
import concurrent.futures as cf
import csv
import datetime as dt
import io
import json
import os
import sys
import time
import urllib.parse
from collections import deque

from .http import FetchFailed
from .publish import atomic_write, publish, read_version

EPOCH = dt.date(1970, 1, 1).toordinal()
DAY_MS = 86400000
SOL_MINT = "So11111111111111111111111111111111111111112"
TOP = 200
KEEP_DEAD_CLOSES = 30
STATUS_ONLY_DAYS = 14   # inactive series still running within 14 days of the window end
ZOMBIE_VOL = 1000.0     # trailing 14-day summed volume, USD
ZOMBIE_FRAC = 0.05      # close <= 5% of running max close
REVIVE_DAYS = 7         # consecutive days back above both thresholds cancel a zombie date


def iso(o):
    return dt.date.fromordinal(o).isoformat()


def ordn(s):
    return dt.date.fromisoformat(s).toordinal()


def log(msg):
    print(msg, flush=True)


# ---------------- cache helpers ----------------

def _safe(name):
    return urllib.parse.quote(name, safe="-_.")


def _load(path):
    try:
        with open(path) as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return None


def _save(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    atomic_write(path, json.dumps(obj, separators=(",", ":")).encode())


# ---------------- fetch ----------------

def load_list(client, status, cache_dir, max_age=86400):
    path = os.path.join(cache_dir, "lists", f"{status}.json")
    if os.path.exists(path) and time.time() - os.path.getmtime(path) < max_age:
        d = _load(path)
        if isinstance(d, list):
            return d
    params = {"include_platform": "true"}
    if status == "inactive":
        params["status"] = "inactive"
    st, d = client.get("cg", "/coins/list", params)
    if st != 200 or not isinstance(d, list):
        raise SystemExit(f"/coins/list status={status} failed: HTTP {st}")
    _save(path, d)
    return d


def fetch_cg(client, cid, start, end, path):
    rec = _load(path)
    if rec is not None:
        return rec, True
    to = iso(ordn(end) + 1)  # inclusive of the end day's 00:00 point
    st, d = client.get("cg", f"/coins/{_safe(cid)}/market_chart/range",
                       {"vs_currency": "usd", "from": start, "to": to, "interval": "daily"})
    ok = st == 200 and isinstance(d, dict) and "prices" in d
    rec = {"status": st, "data": d if ok else None,
           "error": None if ok else (str(d)[:200] if d is not None else f"HTTP {st}")}
    _save(path, rec)  # definitive answers (200/4xx) are cached; FetchFailed is not -> re-run retries
    return rec, False


def fetch_gt(client, addr, start_ts, need_hist, path):
    rec = _load(path)
    if rec is not None and (rec.get("history") or not need_hist):
        return rec, True
    st, d = client.get("gt", f"/networks/solana/tokens/{_safe(addr)}/pools",
                       {"page": 1, "include_inactive_source": "true"})
    rec = {"pools_status": st, "pool": None, "n_pools": 0, "candles": [], "history": need_hist}
    if st == 200 and isinstance(d, dict) and d.get("data"):
        pools = d["data"]

        def key(p):
            a = p.get("attributes") or {}
            return (float(a.get("reserve_in_usd") or 0), float((a.get("volume_usd") or {}).get("h24") or 0))

        pools.sort(key=key, reverse=True)
        rec["pool"] = (pools[0].get("attributes") or {}).get("address")
        rec["n_pools"] = len(pools)
        rows, before = {}, None
        for _ in range(6 if need_hist else 1):
            p = {"limit": 1000, "currency": "usd"}
            if before:
                p["before_timestamp"] = before
            st2, d2 = client.get("gt", f"/networks/solana/pools/{_safe(rec['pool'])}/ohlcv/day", p)
            if st2 != 200 or not isinstance(d2, dict):
                rec["ohlcv_status"] = st2
                break
            lst = (((d2.get("data") or {}).get("attributes") or {}).get("ohlcv_list")) or []
            for r in lst:
                rows[int(r[0])] = r
            if not lst or min(r[0] for r in lst) <= start_ts:
                break
            before = int(min(r[0] for r in lst))
        rec["candles"] = [rows[k] for k in sorted(rows)]
    _save(path, rec)
    return rec, False


# ---------------- normalise ----------------

def norm_cg(d, start_o, end_o):
    """-> ({ord: [close, mcap, vol]}, {ord: removed_dups})"""
    out, dups = {}, {}
    for slot, key in ((0, "prices"), (1, "market_caps"), (2, "total_volumes")):
        arr = d.get(key) or []
        n, seen = len(arr), set()
        for j, pt in enumerate(arr):
            if not isinstance(pt, list) or len(pt) < 2 or pt[0] is None:
                continue
            ts = int(pt[0])
            if ts % DAY_MS and j == n - 1:
                continue  # trailing intraday "now" point
            o = EPOCH + ts // DAY_MS
            if o < start_o or o > end_o:
                continue
            if slot == 0:
                if o in seen:
                    dups[o] = dups.get(o, 0) + 1
                seen.add(o)
            row = out.setdefault(o, [None, None, None])
            row[slot] = None if pt[1] is None else float(pt[1])  # keep last
    return {o: r for o, r in out.items() if r[0] is not None and r[0] >= 0}, dups


def norm_gt(candles, start_o, end_o):
    out = {}
    for c in candles:
        o = EPOCH + int(c[0]) // 86400 + 1  # candle D -> state at D+1 00:00
        if start_o <= o <= end_o and c[4] is not None:
            out[o] = [float(c[4]), None, float(c[5] or 0)]
    return out


# ---------------- death rule (DATA-PLAN section 2) ----------------

def zombie_date(series):
    """First day D with trailing-14-day volume < $1k and close <= 5% of running max close,
    never followed by 7 consecutive days back above both thresholds. None if never."""
    win, wsum, runmax, cand, streak = deque(), 0.0, 0.0, None, 0
    for o in sorted(series):
        c, _, v = series[o]
        v = v or 0.0
        win.append((o, v))
        wsum += v
        while win[0][0] <= o - 14:
            wsum -= win.popleft()[1]
        runmax = max(runmax, c)
        if wsum < ZOMBIE_VOL and c <= ZOMBIE_FRAC * runmax:
            streak = 0
            if cand is None:
                cand = o
        elif wsum >= ZOMBIE_VOL and c > ZOMBIE_FRAC * runmax:
            streak += 1
            if streak >= REVIVE_DAYS:
                cand = None
        else:
            streak = 0
    return cand


def death_info(series, status, end_o):
    """-> (death_ord, death_price, death_reason, death_basis)"""
    if not series:
        return (None, None, "delisted", "no_data") if status == "inactive" else (None, None, None, None)
    z = zombie_date(series)
    if status == "inactive":
        last = max(series)
        if z is not None:
            d, basis = z, "zombie"
        elif last < end_o - STATUS_ONLY_DAYS:
            d, basis = last, "last_point"
        else:
            d, basis = last, "status_only"
        return d, series[d][0], "delisted", basis
    if z is not None:
        return z, series[z][0], "zombie", "zombie"
    return None, None, None, None


FORMULA_LEAD = ("=", "+", "-", "@", "\t", "\r")


def csv_text(v):
    """Neutralise a TEXT cell for spreadsheets: coin names/symbols are attacker-controlled, so a
    value starting with = + - @ TAB or CR gets a leading single quote (never a formula in Excel).
    Only for string fields; numbers are written as numbers (negative values stay numeric)."""
    if v is None:
        return ""
    v = str(v)
    return "'" + v if v.startswith(FORMULA_LEAD) else v


def sig6(x):
    return None if x is None else float(f"{x:.6g}")


# ---------------- run ----------------

def solana_coins(active, inactive):
    coins = {}
    for status, lst in (("inactive", inactive), ("active", active)):  # active wins on overlap
        for c in lst:
            addr = (c.get("platforms") or {}).get("solana")
            if addr:
                coins[c["id"]] = {"id": c["id"], "symbol": c.get("symbol"), "name": c.get("name"),
                                  "addr": addr, "status": status}
    if "solana" not in coins:  # native SOL has no platform address
        coins["solana"] = {"id": "solana", "symbol": "sol", "name": "Solana", "addr": SOL_MINT, "status": "active"}
    return coins


def run(client, out_dir, cache_dir, start, end, min_days=30, workers=8, limit=0, review_dir=None, list_max_age=86400):
    t0 = time.time()
    start_o, end_o = ordn(start), ordn(end)
    base_version = int(read_version(out_dir).get("version") or 0)  # CAS: read before any work
    active = load_list(client, "active", cache_dir, max_age=list_max_age)
    inactive = load_list(client, "inactive", cache_dir, max_age=list_max_age)
    coins = solana_coins(active, inactive)
    ids = sorted(coins)
    if limit:  # smoke runs only: first N of each status
        a = [i for i in ids if coins[i]["status"] == "active"][:limit]
        b = [i for i in ids if coins[i]["status"] == "inactive"][:limit]
        ids = sorted(a + b)
    n_act = sum(coins[i]["status"] == "active" for i in ids)
    log(f"universe: {len(ids)} Solana coins ({n_act} active, {len(ids) - n_act} inactive); "
        f"window {start}..{end}; base version {base_version}")
    wkey = f"{start}_{end}"
    start_ts = (start_o - EPOCH) * 86400

    def do_coin(cid):
        c = coins[cid]
        res = {"cg": None, "gt": None, "fails": [], "cached": 0}
        try:
            res["cg"], hit = fetch_cg(client, cid, start, end, os.path.join(cache_dir, "cg", wkey, _safe(cid) + ".json"))
            res["cached"] += hit
        except FetchFailed as e:
            res["fails"].append(e.reason)
        cg_days = len(((res["cg"] or {}).get("data") or {}).get("prices") or [])
        need_hist = cg_days < min_days and (res["cg"] is not None or c["status"] == "inactive")
        if c["status"] == "inactive" or need_hist:
            try:
                res["gt"], hit = fetch_gt(client, c["addr"], start_ts, need_hist,
                                          os.path.join(cache_dir, "gt", wkey, _safe(c["addr"]) + ".json"))
                res["cached"] += hit
            except FetchFailed as e:
                res["fails"].append("onchain: " + e.reason)
        return cid, res

    results, done = {}, 0
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        for cid, res in ex.map(do_coin, ids):
            results[cid] = res
            done += 1
            if done % 250 == 0 or done == len(ids):
                s = client.stats
                log(f"  {done}/{len(ids)} coins  calls cg={s['cg']} gt={s['gt']} 429={s['429']} "
                    f"5xx={s['5xx']} net={s['net_err']}  {time.time() - t0:.0f}s")

    # ---- per-coin series, death, onchain afterlife ----
    universe, series_of, fetch_failed, dups_out = [], [], [], []
    for i, cid in enumerate(ids):
        c, r = coins[cid], results[cid]
        cg_s, dups = {}, {}
        if r["cg"] and r["cg"].get("data"):
            cg_s, dups = norm_cg(r["cg"]["data"], start_o, end_o)
        gt_s = norm_gt(r["gt"]["candles"], start_o, end_o) if r["gt"] else {}
        if cg_s and (len(cg_s) >= min_days or len(cg_s) >= len(gt_s)):
            s, src = cg_s, "cg"
        elif gt_s:
            s, src = gt_s, "gt"
        else:
            s, src = {}, None
        for o, n in sorted(dups.items()):
            dups_out.append({"id": cid, "date": iso(o), "removed": n})
        for reason in r["fails"]:
            fetch_failed.append({"id": cid, "reason": reason})
        d_o, d_p, d_reason, d_basis = death_info(s, c["status"], end_o)
        on_last, on_vol14 = None, None
        if r["gt"] and r["gt"].get("pool"):
            traded = [EPOCH + int(x[0]) // 86400 for x in r["gt"]["candles"] if (x[5] or 0) > 0]
            on_last = iso(max(traded)) if traded else None
            on_vol14 = round(sum(float(x[5] or 0) for x in r["gt"]["candles"]
                                 if end_o - 14 < EPOCH + int(x[0]) // 86400 <= end_o), 2)
        universe.append({
            "i": i, "id": cid, "symbol": c["symbol"], "name": c["name"], "addr": c["addr"],
            "status": c["status"], "first_date": iso(min(s)) if s else None,
            "death_date": iso(d_o) if d_o is not None else None, "death_price": sig6(d_p),
            "death_reason": d_reason, "death_basis": d_basis,
            "onchain_last_date": on_last, "onchain_vol14_usd": on_vol14, "source": src,
            "days": len(s), "data": "ok" if s else ("fetch_failed" if r["fails"] else "none"),
        })
        series_of.append(s)

    # ---- weekly ranks (GRAVEYARD order; SURVIVORS = same order minus inactive) ----
    ranks, ranked = {}, set()
    sun = start_o + (6 - dt.date.fromordinal(start_o).weekday()) % 7
    while sun <= end_o:
        vol = sorted(((s[sun][2], i) for i, s in enumerate(series_of) if sun in s and (s[sun][2] or 0) > 0),
                     key=lambda t: (-t[0], t[1]))[:TOP]
        mc = sorted(((s[sun][1], i) for i, s in enumerate(series_of) if sun in s and (s[sun][1] or 0) > 0),
                    key=lambda t: (-t[0], t[1]))[:TOP]
        ranks[iso(sun)] = {"volume": [i for _, i in vol], "market_cap": [i for _, i in mc]}
        ranked.update(i for _, i in vol)
        ranked.update(i for _, i in mc)
        sun += 7

    # ---- prices: full closes for ranked coins, last 30 closes up to death for other dead coins ----
    prices = []
    for i, s in enumerate(series_of):
        u = universe[i]
        if not s:
            prices.append(None)
            continue
        days = sorted(s)
        if i in ranked:
            lo, hi = days[0], days[-1]
        elif u["death_date"]:
            dd = ordn(u["death_date"])
            keep = [o for o in days if o <= dd][-KEEP_DEAD_CLOSES:]
            lo, hi = keep[0], keep[-1]
        else:
            prices.append(None)
            continue
        prices.append([lo - start_o] + [sig6(s[o][0]) if o in s else None for o in range(lo, hi + 1)])

    # ---- graveyard.csv ----
    buf = io.StringIO()
    buf.write(f"# Graveyard: dead Solana coins, window {start}..{end}. Data provided by CoinGecko "
              "(https://www.coingecko.com). On-chain data provided by GeckoTerminal "
              "(https://www.geckoterminal.com). Past performance, not investment advice.\n")
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["id", "symbol", "name", "address", "status", "death_reason", "death_basis", "death_date",
                "death_price", "peak_price", "peak_date", "drawdown", "onchain_last_date", "source"])
    dead = sorted((u for u in universe if u["death_date"]), key=lambda u: (u["death_date"], u["id"]))
    for u in dead:
        s = series_of[u["i"]]
        dd = ordn(u["death_date"])
        pk_o = max((o for o in s if o <= dd), key=lambda o: (s[o][0], -o))
        pk = s[pk_o][0]
        dd_pct = round(u["death_price"] / pk - 1, 4) if pk else None
        t = csv_text
        w.writerow([t(u["id"]), t(u["symbol"]), t(u["name"]), t(u["addr"]), t(u["status"]), t(u["death_reason"]),
                    t(u["death_basis"]), t(u["death_date"]), u["death_price"], sig6(pk), t(iso(pk_o)), dd_pct,
                    t(u["onchain_last_date"]), t(u["source"])])

    files = {
        "universe.json": json.dumps(universe, separators=(",", ":"), ensure_ascii=False).encode(),
        "ranks.json": json.dumps(ranks, separators=(",", ":")).encode(),
        "prices.json": json.dumps(prices, separators=(",", ":")).encode(),
        "graveyard.csv": buf.getvalue().encode(),
    }
    inact = [u for u in universe if u["status"] == "inactive"]
    act = [u for u in universe if u["status"] == "active"]
    counts = {
        "coins": len(universe), "active": len(act), "inactive": len(inact),
        "active_with_data": sum(u["days"] > 0 for u in act),
        "inactive_with_data": sum(u["days"] > 0 for u in inact),
        "inactive_usable": sum(u["days"] >= min_days for u in inact),
        "dead_delisted": sum(u["death_reason"] == "delisted" and u["death_date"] is not None for u in universe),
        "dead_zombie_listed": sum(u["death_reason"] == "zombie" for u in universe),
        "death_basis": {b: sum(u["death_basis"] == b for u in universe)
                        for b in ("zombie", "last_point", "status_only", "no_data")},
        "source_gt": sum(u["source"] == "gt" for u in universe),
        "ranked_coins": len(ranked), "sundays": len(ranks),
        "fetch_failed_coins": len({f["id"] for f in fetch_failed}),
        "dup_points_removed": sum(d["removed"] for d in dups_out),
        "min_days_usable": min_days,
    }
    meta = {
        "built_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "window": {"start": start, "end": end},
        "counts": counts,
        "source_calls": dict(client.stats, cached_fetches=sum(r["cached"] for r in results.values())),
        "incomplete": bool(fetch_failed),
        "fetch_failed": fetch_failed,
        "dups": dups_out,
        "seconds": round(time.time() - t0),
    }
    res = publish(out_dir, files, meta, base_version, review_dir=review_dir)
    log(f"publish: {res['result']} version {res['version']}")
    log("counts: " + json.dumps(counts))
    log("calls: " + json.dumps(meta["source_calls"]))
    for name, data in files.items():
        log(f"  {name}: {len(data):,} bytes")
    return res, meta
