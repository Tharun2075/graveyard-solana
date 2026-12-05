"""graveyard.csv formula neutralisation + long-tail classification. No real HTTP calls."""
import csv
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path[:0] = [ROOT, HERE]

import fake_api  # noqa: E402
from pipeline.build import csv_text, run  # noqa: E402
from pipeline.http import Client  # noqa: E402
from pipeline.longtail import classify  # noqa: E402


def test_csv_text_cells_cannot_become_formulas(tmp_path, monkeypatch):
    evil = [dict(fake_api.INACTIVE[0]), dict(fake_api.INACTIVE[1])]
    evil[1]["name"] = '=HYPERLINK("http://x.test","click")'
    evil[1]["symbol"] = "@sum"
    evil[0]["name"] = "\tTab"
    monkeypatch.setattr(fake_api, "INACTIVE", evil)
    out, cache = str(tmp_path / "data"), str(tmp_path / "cache")
    c = Client("test-key", per_min=60000, transport=fake_api.make_transport(), sleep=lambda s: None)
    run(c, out, cache, fake_api.START, fake_api.END, workers=2)
    rows = [r for r in csv.DictReader(ln for ln in open(os.path.join(out, "graveyard.csv")) if not ln.startswith("#"))]
    by_id = {r["id"]: r for r in rows}
    assert by_id["dead-c"]["name"] == "'" + evil[1]["name"]
    assert by_id["dead-c"]["symbol"] == "'@sum"
    assert by_id["dead-b"]["name"] == "'\tTab"
    # numeric columns untouched: negative drawdown stays a plain number
    assert float(by_id["dead-c"]["drawdown"]) < 0 and not by_id["dead-c"]["drawdown"].startswith("'")
    for r in rows:
        for k, v in r.items():
            assert not v.startswith(("=", "+", "@", "\t", "\r")), (k, v)
    assert csv_text("-5") == "'-5" and csv_text("plain") == "plain" and csv_text(None) == ""


def test_longtail_classify_rule():
    meme = {"id": "wif", "status": "active"}
    ok = (200, {"asset_platform_id": "solana", "categories": ["Solana Meme", "Meme"]})
    assert classify(meme, ok, {"solana": "X"}) is None
    assert classify(meme, (200, {"asset_platform_id": None, "categories": []}), {}) == "home chain native (no platform)"
    assert classify(meme, (200, {"asset_platform_id": "ethereum", "categories": []}), {}) == "home chain ethereum"
    assert classify(meme, (200, {"asset_platform_id": "solana", "categories": ["Stablecoins"]}), {}) == "category Stablecoins"
    assert classify(meme, (200, {"asset_platform_id": "solana", "categories": ["Liquid Staking Tokens"]}), {}).startswith("category")
    dead = {"id": "x", "status": "inactive"}
    assert classify(dead, (404, None), {"solana": "X"}) is None
    assert classify(dead, (404, None), {"solana": "X", "ethereum": "0x1"}) == "multi-chain: ethereum"
    assert classify(dead, None, {"solana": "X", "ethereum": ""}) is None
