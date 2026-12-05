"""Fake Coingecko Pro API for pipeline tests: no network, no key. Window 2025-01-01..2025-03-31."""
import json
import urllib.parse

DAY = 86400000
T0 = 1735689600000  # 2025-01-01 00:00 UTC
START, END = "2025-01-01", "2025-03-31"


def _series(n, price, vol, mcap=lambda k: 1e7, first=0):
    ks = range(first, first + n)
    return {"prices": [[T0 + k * DAY, price(k)] for k in ks],
            "market_caps": [[T0 + k * DAY, mcap(k)] for k in ks],
            "total_volumes": [[T0 + k * DAY, vol(k)] for k in ks]}


ACTIVE = [
    {"id": "alive-a", "symbol": "a", "name": "Alive A", "platforms": {"solana": "AAAA1111"}},
    {"id": "eth-only", "symbol": "e", "name": "Eth only", "platforms": {"ethereum": "0xabc"}},
]
INACTIVE = [
    {"id": "dead-b", "symbol": "b", "name": "Dead B", "platforms": {"solana": "BBBB2222"}},
    {"id": "dead-c", "symbol": "c", "name": "Dead C", "platforms": {"solana": "CCCC3333"}},
]
SERIES = {
    "alive-a": _series(90, lambda k: 1.0, lambda k: 1e6),
    "solana": _series(90, lambda k: 200.0, lambda k: 1e9),
    "dead-b": _series(90, lambda k: 2.0, lambda k: 1e5),
    # $100 with volume for 30 days, then $1 and zero volume: zombie once the 14-day window is empty
    "dead-c": _series(60, lambda k: 100.0 if k < 30 else 1.0, lambda k: 1e6 if k < 30 else 0.0),
}


def make_transport(fail_ids=(), calls=None):
    def transport(url, headers, timeout):
        assert headers.get("x-cg-pro-api-key"), "key header missing"
        assert "x-cg-pro-api-key" not in url and "test-key" not in url, "key must never be in the URL"
        u = urllib.parse.urlparse(url)
        q = urllib.parse.parse_qs(u.query)
        if calls is not None:
            calls.append(u.path)
        if u.path.endswith("/coins/list"):
            body = INACTIVE if q.get("status") == ["inactive"] else ACTIVE
        elif "/market_chart/range" in u.path:
            cid = u.path.split("/coins/")[1].split("/")[0]
            if cid in fail_ids:
                return 429, {"Retry-After": "0"}, b'{"status":{"error_code":429}}'
            if cid not in SERIES:
                return 404, {}, b'{"error":"coin not found"}'
            body = SERIES[cid]
        else:  # onchain: no pools for the fake tokens
            return 404, {}, b'{"errors":[{"status":"404","title":"Not Found"}]}'
        return 200, {}, json.dumps(body).encode()
    return transport
