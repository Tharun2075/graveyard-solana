// Hand-checked 3-coin case (fixture tests/engine/fixtures/hand3), plus CLI == engine.
//
// Window 2025-01-05 (Sun) .. 2025-01-19 (Sun). Trade Mondays 01-06 and 01-13. top-volume, N = 2.
// Coins: A active, B active, C inactive (delisted), death_date 2025-01-09 (Thu), death_price 0.5.
// Closes used:   01-06   01-13   01-19
//            A    10      12      15
//            B     4       5       4
//            C     2      (dead)
// Volume ranks on both Sundays: C, A, B.
//
// --- costs 0 ---
// SURVIVORS (C filtered out -> A, B):
//   01-06 buy A 0.5/10 = 0.05 sh, B 0.5/4 = 0.125 sh
//   01-13 A 0.05*12 = 0.6, B 0.125*5 = 0.625, V = 1.225 -> 0.6125 each: A 0.6125/12 sh, B 0.6125/5 = 0.1225 sh
//   01-19 A 0.6125*15/12 = 0.765625, B 0.1225*4 = 0.49 -> V = 1.255625 -> +25.5625 %
// GRAVEYARD (C, A):
//   01-06 buy C 0.5/2 = 0.25 sh, A 0.05 sh
//   01-09 C dies: sold 0.25 * 0.5 = 0.125 cash
//   01-13 A 0.6 + cash 0.125 = 0.725; C is dead -> A, B at 0.3625 each
//   01-19 A 0.3625*15/12 = 0.453125, B 0.3625*4/5 = 0.29 -> V = 0.743125 -> -25.6875 %
// GAP = -25.6875 - 25.5625 = -51.25 percentage points
//
// --- costs 50 bps per side (c = 0.005); value after costs V' solves V' = V - c * turnover ---
// SURVIVORS: 01-06 V' = 1 - c*V'  ->  V' = 1/1.005.
//   01-13 holdings 0.6V', 0.625V' (V = 1.225V'); target t = V''/2 lies between them, so
//   turnover = (t - 0.6V') + (0.625V' - t) = 0.025V'  ->  V'' = 1.225V' - 0.005*0.025V' = 1.224875V'
//   01-19 A t*15/12 + B t*4/5 = 2.05t = 1.025V''  ->  end = 1.025 * 1.224875 / 1.005
// GRAVEYARD: 01-06 V' = 1/1.005; C gets 0.5V' at 2 -> V'/4 sh; A gets 0.5V' at 10 -> V'/20 sh
//   01-09 C sold: 0.125V' - 0.005*0.125V' = 0.124375V' cash
//   01-13 V = 0.6V' + 0.124375V' = 0.724375V'; target t ~ 0.36V' < 0.6V' held in A, B new:
//   turnover = (0.6V' - t) + t = 0.6V'  ->  V'' = 0.724375V' - 0.003V' = 0.721375V'
//   01-19 end = 1.025 * V'' = 1.025 * 0.721375 / 1.005
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadDataset, runCompare } from "../../engine/index.ts";
import { FIXTURES, readFixture } from "./helpers.ts";

const ds = loadDataset(readFixture("hand3"));
const ROOT = join(import.meta.dirname, "../..");

describe("hand-checked 3-coin case, costs 0", () => {
  const r = runCompare(ds, { strategy: "top-volume", n: 2, costBps: 0 });
  it("matches the hand math", () => {
    expect(r.survivors.totalReturn).toBeCloseTo(0.255625, 12);
    expect(r.graveyard.totalReturn).toBeCloseTo(-0.256875, 12);
    expect(r.gap).toBeCloseTo(-0.5125, 12);
  });
  it("logs the death and only the death", () => {
    expect(r.graveyard.faults.map((f) => f.text)).toEqual(["dead coin-c at 2025-01-09 price 0.5"]);
    expect(r.survivors.faults).toEqual([]);
    expect(r.graveyard.deadEvents[0]!.text).toBe("dead at 2025-01-09, last price 0.5");
    expect(r.deadCoins).toHaveLength(1);
  });
});

describe("hand-checked 3-coin case, costs 50 bps per side", () => {
  const r = runCompare(ds, { strategy: "top-volume", n: 2, costBps: 50 });
  it("matches the hand math", () => {
    expect(r.survivors.totalReturn).toBeCloseTo((1.025 * 1.224875) / 1.005 - 1, 12);
    expect(r.graveyard.totalReturn).toBeCloseTo((1.025 * 0.721375) / 1.005 - 1, 12);
  });
});

describe("other strategies on the same fixture", () => {
  it("top-mcap ranks A, B (C last) so both universes match", () => {
    const r = runCompare(ds, { strategy: "top-mcap", n: 2, costBps: 0 });
    expect(r.graveyard.totalReturn).toBeCloseTo(0.255625, 12);
    expect(r.gap).toBeCloseTo(0, 12);
  });
  it("fixed list keeps the dead coin only in the graveyard run", () => {
    const r = runCompare(ds, { strategy: "fixed", fixed: ["CCC", "coin-a"], n: 2, costBps: 0 });
    // survivors: A only: 15/10 - 1 = +50 %. graveyard: C+A as above, then A alone from 01-13:
    // 0.725 at 12 -> 0.725 * 15/12 = 0.90625 -> -9.375 %
    expect(r.survivors.totalReturn).toBeCloseTo(0.5, 12);
    expect(r.graveyard.totalReturn).toBeCloseTo(-0.09375, 12);
  });
});

describe("CLI prints the same numbers as the engine", () => {
  for (const cost of [0, 50]) {
    it(`cost ${cost} bps`, () => {
      const out = execFileSync(process.execPath, [
        join(ROOT, "cli.mjs"), "--data", join(FIXTURES, "hand3"), "--strategy", "top-volume", "--n", "2", "--cost", String(cost), "--json",
      ], { encoding: "utf8" });
      const cli = JSON.parse(out);
      const r = runCompare(ds, { strategy: "top-volume", n: 2, costBps: cost });
      expect(cli.survivors).toBe(r.survivors.totalReturn);
      expect(cli.graveyard).toBe(r.graveyard.totalReturn);
      expect(cli.gap).toBe(r.gap);
    });
  }
  it("human output shows the two percentages and the gap", () => {
    const out = execFileSync(process.execPath, [
      join(ROOT, "cli.mjs"), "--data", join(FIXTURES, "hand3"), "--strategy", "top-volume", "--n", "2", "--cost", "0",
    ], { encoding: "utf8" });
    expect(out).toContain("survivors-only: +25.56%");
    expect(out).toContain("with dead coins: -25.69%");
    expect(out).toContain("gap: -51.25 pp");
  });
});
