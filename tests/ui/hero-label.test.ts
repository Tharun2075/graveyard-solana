// @vitest-environment happy-dom
// The hero money line (end-value view, added after results) renders its tag and the pre-declared pp gap right under it.
import { h, render } from "preact";
import { describe, expect, it } from "vitest";
import results from "../../STRATEGY-RESULTS.json" with { type: "json" };
import { HeroMoney } from "../../src/hero-money.tsx";
import { pp, usd } from "../../src/format.ts";
import { DEFAULT_OPTS, findRow, moneyGap } from "../../src/model.ts";
import type { GridRow } from "../../src/model.ts";

const rows = (results as unknown as { rows: GridRow[] }).rows;

describe("hero label", () => {
  it("the hero money line carries the after-results tag and the code-computed pp gap right under it", () => {
    const r = findRow(rows, DEFAULT_OPTS, "listed")!;
    const root = document.createElement("div");
    render(h(HeroMoney, { survivors: r.survivors, all: r.all }), root);
    const g = moneyGap(r.survivors, r.all);
    expect(root.querySelector("h1")!.textContent).toContain(usd(g.survivorsUsd));
    expect(root.querySelector("h1")!.textContent).toContain(usd(g.allUsd));
    const label = root.querySelector('[data-testid="hl-label"]')!;
    expect(root.querySelector("h1")!.nextElementSibling).toBe(label);
    expect(label.querySelector(".tag")!.textContent).toBe("added after results");
    expect(pp(r.all - r.survivors)).toBe("−0.07 pp");
    expect(label.textContent).toBe("End-value view added after results. Pre-declared gap: −0.07 pp.");
  });
});
