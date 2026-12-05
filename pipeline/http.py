"""Paced, retrying JSON client for the Coingecko Pro API (incl. /onchain).

The key is only ever sent as the `x-cg-pro-api-key` header. It is never put in a URL,
printed, logged or written. The transport is injectable so tests make no real calls.
"""
import json
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

CG_ROOT = "https://pro-api.coingecko.com/api/v3"
GT_ROOT = CG_ROOT + "/onchain"
UA = "graveyard-pipeline/0.1 (+hackathon entry)"


class FetchFailed(Exception):
    """Raised after `tries` failed attempts (429 / 5xx / network)."""

    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


def urllib_transport(url, headers, timeout):
    """Real HTTP. Returns (status, headers, body bytes); HTTP errors are returned, not raised."""
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers or {}), e.read()


class RateLimiter:
    """Global pacing shared by all worker threads; `pause` stops everyone (429 cool-down)."""

    def __init__(self, per_min):
        self.gap = 60.0 / per_min
        self.lock = threading.Lock()
        self.next = 0.0

    def wait(self, sleep):
        with self.lock:
            t = max(time.monotonic(), self.next)
            self.next = t + self.gap
        d = t - time.monotonic()
        if d > 0:
            sleep(d)

    def pause(self, seconds):
        with self.lock:
            self.next = max(self.next, time.monotonic() + seconds)


class Client:
    def __init__(self, key, per_min=250, transport=None, tries=6, backoff=(10.0, 120.0),
                 sleep=time.sleep, timeout=40, log=None):
        self.key = key
        self.transport = transport or urllib_transport
        self.tries = tries
        self.backoff = backoff
        self.sleep = sleep
        self.timeout = timeout
        self.limiter = RateLimiter(per_min)
        self.stats = {"cg": 0, "gt": 0, "429": 0, "5xx": 0, "net_err": 0}
        self._slock = threading.Lock()
        self.log = log or (lambda m: print(m, file=sys.stderr, flush=True))

    def _count(self, k):
        with self._slock:
            self.stats[k] += 1

    def get(self, kind, path, params=None):
        """GET JSON. Returns (status, parsed_json_or_None). Raises FetchFailed after `tries`."""
        base = CG_ROOT if kind == "cg" else GT_ROOT
        url = base + path + ("?" + urllib.parse.urlencode(params) if params else "")
        headers = {"Accept": "application/json", "User-Agent": UA, "x-cg-pro-api-key": self.key}
        delay, last = self.backoff[0], "error"
        for _ in range(self.tries):
            self.limiter.wait(self.sleep)
            self._count(kind)
            try:
                st, hd, body = self.transport(url, headers, self.timeout)
            except (urllib.error.URLError, TimeoutError, OSError):
                self._count("net_err")
                last = "network error"
                self.sleep(delay)
                delay = min(delay * 2, self.backoff[1])
                continue
            if st == 429 or st >= 500:
                self._count("429" if st == 429 else "5xx")
                last = f"HTTP {st}"
                ra = {k.lower(): v for k, v in (hd or {}).items()}.get("retry-after")
                try:
                    ra = float(ra)
                except (TypeError, ValueError):
                    ra = 0.0
                # GeckoTerminal may send Retry-After: 0 -> never wait less than our own backoff
                wait = max(ra, delay)
                if st == 429:
                    self.limiter.pause(wait)  # everyone backs off, not just this thread
                self.log(f"  [{kind}] {st} on {path[:70]} -> wait {wait:.0f}s")
                self.sleep(wait)
                delay = min(delay * 2, self.backoff[1])
                continue
            try:
                data = json.loads(body.decode("utf-8", errors="replace"))
            except ValueError:
                data = None
            return st, data
        raise FetchFailed(f"{last} x{self.tries}")
