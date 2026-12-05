"""T3 compare-and-set + fault-case tests for the pipeline. No real HTTP calls.
Run: python3 -m pytest tests/pipeline -q   (or: make test-pipeline)"""
import glob
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path[:0] = [ROOT, HERE]

import fake_api  # noqa: E402
from pipeline.build import run  # noqa: E402
from pipeline.http import Client  # noqa: E402
from pipeline.publish import publish, read_version  # noqa: E402

CHILD = r"""
import json, sys
sys.path[:0] = [{root!r}, {here!r}]
import fake_api
from pipeline.http import Client
from pipeline.build import run
c = Client("test-key", per_min=60000, transport=fake_api.make_transport(), sleep=lambda s: None)
res, _ = run(c, {out!r}, {cache!r}, fake_api.START, fake_api.END, workers=2, review_dir={review!r})
print("RESULT " + json.dumps(res))
"""


def _client(**kw):
    return Client("test-key", per_min=60000, transport=fake_api.make_transport(**kw),
                  sleep=lambda s: None, backoff=(0.0, 0.0))


def _assert_clean(out):
    assert not glob.glob(os.path.join(out, "*.tmp")) and not glob.glob(os.path.join(out, ".*.tmp"))
    assert not os.path.exists(os.path.join(out, ".publish.lock"))
    for name in ("universe.json", "ranks.json", "prices.json", "version.json"):
        with open(os.path.join(out, name)) as f:
            json.load(f)  # every file whole and parseable


def test_two_runs_within_one_second_bump_version_once(tmp_path):
    out, cache, review = str(tmp_path / "data"), str(tmp_path / "cache"), str(tmp_path / "review")
    code = CHILD.format(root=ROOT, here=HERE, out=out, cache=cache, review=review)
    env = dict(os.environ, GRAVEYARD_PUBLISH_HOLD="1.0")  # hold the lock 1 s so the runs overlap
    procs = []
    t0 = time.time()
    for _ in range(2):
        procs.append(subprocess.Popen([sys.executable, "-c", code], env=env, cwd=ROOT,
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True))
        time.sleep(0.2)
    assert time.time() - t0 < 1.0  # both started within 1 s
    results = []
    for p in procs:
        so, se = p.communicate(timeout=60)
        assert p.returncode == 0, se
        results.append(json.loads(so.split("RESULT ", 1)[1]))
    assert sorted(r["result"] for r in results) == ["published", "same"]
    assert all(r["version"] == 1 for r in results)
    assert read_version(out)["version"] == 1  # counter moved exactly once
    assert not os.path.exists(os.path.join(out, "REVIEW-NEEDED.md"))
    _assert_clean(out)


def test_conflict_writes_review_needed_and_never_merges(tmp_path):
    out, review = str(tmp_path / "data"), str(tmp_path / "review")
    a = {"universe.json": b'[{"i":0,"id":"a"}]', "ranks.json": b"{}", "prices.json": b"[null]"}
    b = {"universe.json": b'[{"i":0,"id":"b"}]', "ranks.json": b"{}", "prices.json": b"[null]"}
    assert publish(out, a, {"built_at": "A"}, base_version=0)["result"] == "published"
    r = publish(out, b, {"built_at": "B"}, base_version=0, review_dir=review)  # started from v0 too
    assert r["result"] == "conflict"
    assert os.path.exists(os.path.join(out, "REVIEW-NEEDED.md"))
    assert read_version(out)["version"] == 1
    with open(os.path.join(out, "universe.json"), "rb") as f:
        assert f.read() == a["universe.json"]  # first run's data untouched, nothing merged
    saved = glob.glob(os.path.join(review, "candidate-*", "universe.json"))
    assert len(saved) == 1 and open(saved[0], "rb").read() == b["universe.json"]
    assert not os.path.exists(os.path.join(out, ".publish.lock"))


def test_429_storm_marks_coin_fetch_failed(tmp_path):
    out, cache = str(tmp_path / "data"), str(tmp_path / "cache")
    calls = []
    c = Client("test-key", per_min=60000, transport=fake_api.make_transport(fail_ids={"dead-b"}, calls=calls),
               sleep=lambda s: None, backoff=(0.0, 0.0))
    res, meta = run(c, out, cache, fake_api.START, fake_api.END, workers=2)
    assert res["result"] == "published"
    v = read_version(out)
    assert v["incomplete"] is True
    assert v["fetch_failed"] == [{"id": "dead-b", "reason": "HTTP 429 x6"}]
    assert sum("/coins/dead-b/market_chart" in p for p in calls) == 6
    u = {x["id"]: x for x in json.load(open(os.path.join(out, "universe.json")))}
    assert u["dead-b"]["data"] == "fetch_failed"  # listed, never silently dropped
    assert "eth-only" not in u and {"alive-a", "dead-b", "dead-c", "solana"} <= set(u)
    # failed fetch is not cached: a re-run retries the coin and clears the flag
    run(_client(), out, cache, fake_api.START, fake_api.END, workers=2)
    v2 = read_version(out)
    assert v2["fetch_failed"] == [] and v2["incomplete"] is False and v2["version"] == 2
    _assert_clean(out)


def test_death_dates(tmp_path):
    out, cache = str(tmp_path / "data"), str(tmp_path / "cache")
    run(_client(), out, cache, fake_api.START, fake_api.END, workers=2)
    u = {x["id"]: x for x in json.load(open(os.path.join(out, "universe.json")))}
    # dead-c: $1 from day 30, volume 0 -> 14-day volume first < $1k on day 43 = 2025-02-13
    assert (u["dead-c"]["death_date"], u["dead-c"]["death_price"]) == ("2025-02-13", 1.0)
    assert (u["dead-c"]["death_reason"], u["dead-c"]["death_basis"]) == ("delisted", "zombie")
    # dead-b: inactive, never a zombie, series runs to the window end -> dated at last point, status_only
    assert (u["dead-b"]["death_date"], u["dead-b"]["death_basis"]) == ("2025-03-31", "status_only")
    assert u["alive-a"]["death_date"] is None
    csv_ids = [ln.split(",")[0] for ln in open(os.path.join(out, "graveyard.csv")) if not ln.startswith("#")][1:]
    assert sorted(csv_ids) == ["dead-b", "dead-c"]


def test_zombie_revival_and_last_point():
    from pipeline.build import death_info, ordn
    s0 = ordn("2025-01-01")
    # dies (day 20-39), revives 10 days (40-49), dies again from day 50 -> zombie date after the revival
    s = {}
    for k in range(80):
        if k < 20 or 40 <= k < 50:
            s[s0 + k] = [100.0, None, 1e6]
        else:
            s[s0 + k] = [1.0, None, 0.0]
    d, p, reason, basis = death_info(s, "active", s0 + 200)
    assert basis == "zombie" and d >= s0 + 50
    # inactive, healthy, series stops 60 days before the window end -> last_point
    h = {s0 + k: [5.0, None, 1e6] for k in range(30)}
    d, p, reason, basis = death_info(h, "inactive", s0 + 90)
    assert (d, p, reason, basis) == (s0 + 29, 5.0, "delisted", "last_point")
