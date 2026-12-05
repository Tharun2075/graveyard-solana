// @vitest-environment happy-dom
// Hero: three coin lists from the default view, each with its row label; line A carries "added after results",
// the whole view carries "includes a comparison added after results", and the dates and 50 bps sit under it.
import { h, render } from "preact";
import { describe, expect, it } from "vitest";
import { HeroLines } from "../../src/hero-money.tsx";
import rt from "../../retest/results.json" with { type: "json" };

const ev = rt.endValuesUsd;
const sum = (endUsd: number) => ({ ret: endUsd / 10_000 - 1, endUsd, maxDrawdown: 0 });

describe("hero lines", () => {
  it("shows A $2,838 / B $116 / C $63 with honest labels", () => {
    const root = document.createElement("div");
    const summary = { today: sum(ev.A_todayTop200), pit: sum(ev.B_stillListed), full: sum(ev.C_fullHistory) };
    render(h(HeroLines, { summary, row: 39, todayRow: 46, lastSunday: "2026-11-29", index: true, start: "2025-01-06", end: "2026-12-01" }), root);
    const line = (k: string) => root.querySelector(`[data-testid="line-${k}"]`)!.textContent;
    expect(line("A")).toBe("A$2,83829 Nov 2026 top 200; look-ahead; row 46, added after results");
    expect(line("B")).toBe("B$116still listed today; weekly point-in-time top 200; row 39, pre-declared");
    expect(line("C")).toBe("C$63full priced history incl. later-delisted; row 39, pre-declared");
    expect(root.querySelector('[data-testid="hl-added"]')!.textContent).toBe("includes a comparison added after results");
    expect(root.querySelector('[data-testid="hl-same"]')!.textContent).toBe("Same strategy, same $10,000. Only the coin list changes.");
    expect(root.querySelector('[data-testid="hl-label"]')!.textContent).toBe(
      "Rounded ending values. $10,000 on 6 Jan 2025, valued on 1 Dec 2026, rebalanced weekly, 50 bps per side.");
  });
});
