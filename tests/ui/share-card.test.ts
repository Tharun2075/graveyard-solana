// Share card: the PNG beside the CSV button carries the lead numbers of the run on screen, the wallet replay result when
// one ran, the site URL and the CoinGecko credit, and draws only with BRAND.lock colours read from CSS variables.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { loadDataset } from "../../engine/index.ts";
import type { Dataset, RawDataset } from "../../engine/index.ts";
import { computeView, DEFAULT_OPTS, START_USD } from "../../src/model.ts";
import type { GridRow, ViewResult } from "../../src/model.ts";
import type { ReplayView } from "../../src/messages.ts";
import { usd } from "../../src/format.ts";
import { cardText, CARD_CREDIT, SITE_URL } from "../../src/share-card.tsx";

const root = join(import.meta.dirname, "../..");
const readJson = <T>(f: string): T => JSON.parse(readFileSync(join(root, f), "utf8")) as T;
let view: ViewResult;
let rows: GridRow[];

beforeAll(() => {
  const raw: RawDataset = {
    version: readJson("public/data/version.json"), universe: readJson("public/data/universe.json"), ranks: readJson("public/data/ranks.json"),
    prices: readJson("public/data/prices.json"), longtail: readJson("public/data/longtail.json"),
  };
  const ds: Dataset = loadDataset(raw);
  rows = readJson<{ rows: GridRow[] }>("STRATEGY-RESULTS.json").rows;
  view = computeView(ds, DEFAULT_OPTS, rows);
}, 120_000);

describe("share card", () => {
  it("leads with the run's two ending balances, matching the published row, plus URL and credit", () => {
    const t = cardText(view, "the long-tail coins", null);
    const r = rows.find((x) => x.row === view.row)!;
    expect(t.headline).toContain(usd((1 + r.survivors) * START_USD));
    expect(t.headline).toContain(usd((1 + r.all) * START_USD));
    expect(t.kicker).toBe("$10,000 in the long-tail coins");
    expect(t.url).toBe(SITE_URL);
    expect(t.credit).toBe(CARD_CREDIT);
    expect(t.wallet).toBeNull();
  });

  it("adds the wallet replay result when one ran", () => {
    const mine = { address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", live: true, basis: "equal-weight-fallback", real: null,
      backtest: { startDate: "2025-01-06", endDate: "2026-11-30", coins: 4, survivorCoins: 3, survivorsReturn: 0.2, allReturn: -0.1, gap: 0.3 } } as unknown as ReplayView;
    const t = cardText(view, "x", mine);
    expect(t.wallet).toContain(usd(12_000));
    expect(t.wallet).toContain(usd(9_000));
    expect(t.wallet).toContain("25% less");
  });

  it("uses no hard-coded colours (BRAND.lock tokens only)", () => {
    const src = readFileSync(join(root, "src/share-card.tsx"), "utf8");
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    for (const v of ["--surface", "--ink", "--muted", "--accent", "--line", "--tint"]) expect(src).toContain(`"${v}"`);
  });
});
