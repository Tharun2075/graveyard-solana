// @vitest-environment happy-dom
// Trust box figures come from retest/results.json through the build (boot.trust); wallet counts are mutually exclusive.
import { h, render } from "preact";
import { describe, expect, it } from "vitest";
import { TrustBox } from "../../src/trust-box.tsx";
import { walletCounts } from "../../src/wallet-counts.ts";
import { trustFrom } from "../../src/trust-data.ts";
import rt from "../../retest/results.json" with { type: "json" };
import wc from "../../retest/out/wallet-counts.json" with { type: "json" };
import version from "../../public/data/version.json" with { type: "json" };
import tests from "../../retest/tests.json" with { type: "json" };
import readme from "../../README.md?raw";

describe("trust box", () => {
  it("copies the retest figures exactly", () => {
    const t = trustFrom(rt, version.counts.inactive, tests);
    expect(t.endUsd).toEqual({ A: rt.endValuesUsd.A_todayTop200, B: rt.endValuesUsd.B_stillListed, C: rt.endValuesUsd.C_fullHistory });
    expect([t.ab.differ, t.bc.differ, t.delistedHeld.coins, t.delistedHeld.coinWeeks, t.delistedHeld.onDeathDay]).toEqual([99, 74, 80, 200, 1]);
    expect(t.delisted).toEqual({ total: 3743, withHistory: 3511, noHistory: 232 });
    const el = document.createElement("div");
    render(h(TrustBox, { t }), el);
    const txt = el.textContent!;
    expect(txt).toContain("All three ending values reproduce exactly before rounding ($2,838.43, $115.69, $63.29)");
    expect(txt).toContain(`${tests.passed}/${tests.total} tests pass.`);
    // Test count: retest/tests.json (npm run stats) is all-pass and every README marker shows the same count.
    expect(tests.total).toBeGreaterThan(0);
    expect(tests.passed).toBe(tests.total);
    const shown = [...readme.matchAll(/<!--tests-->(\d+\/\d+)<!--\/tests-->/g)].map((m) => m[1]);
    expect(shown.length).toBeGreaterThanOrEqual(2);
    for (const s of shown) expect(s).toBe(`${tests.passed}/${tests.total}`);
    expect(txt).toContain("A→B: holdings differ in 99/100 weeks, largest week 7.61% of the gap.");
    expect(txt).toContain("B→C: 74/100 weeks, largest week 8.05%.");
    expect(txt).toContain("80 distinct later-delisted coins held over 200 coin-weeks added after results; only one was still held on its inferred death day.");
    expect(txt).toContain("Death-sale recovery 100% → 0% of inferred death price: C $63.29 → $62.31 in this run.");
    expect(txt).toContain("3,743 delisted = 3,511 with price history + 232 without (counted, not tradable).");
    expect(txt).not.toMatch(/collapse/i);
    expect(el.querySelector("a")!.getAttribute("href")).toBe("https://github.com/Tharun2075/graveyard-solana/blob/main/retest/RESULTS.md");
  });
});

describe("wallet counts", () => {
  it("sample wallet: 72 matched = 20 delisted + 22 zombies + 30 alive (retest/out/wallet-counts.json)", () => {
    const touched = [
      ...Array.from({ length: 20 }, () => ({ dead: true, status: "inactive" })),
      ...Array.from({ length: 22 }, () => ({ dead: true, status: "active" })),
      ...Array.from({ length: 30 }, () => ({ dead: false, status: "active" })),
    ];
    const c = walletCounts({ touched } as never);
    expect(c).toEqual({ matched: wc.touched, delisted: wc.deadDelisted, zombies: wc.deadZombieListed, alive: wc.listedAlive });
    expect(c.delisted + c.zombies + c.alive).toBe(c.matched);
  });
});
