// Builds the trust-box figures from retest/results.json (scripts/retest.mjs output) and retest/tests.json
// (scripts/test-stats.mjs: the `npm test` count). Used by scripts/precompute.mjs
// (which writes them into view-default.json) and by the tests, so no figure is ever typed by hand.
import type { Trust } from "./messages.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function trustFrom(rt: any, delistedTotal: number, tests: { passed: number; total: number }): Trust {
  const rec = (f: number): number => rt.check3.find((x: { f: number }) => x.f === f).endUsd;
  const held = rt.addedAfterResults.check1DelistedHeldInC;
  const ev = rt.endValuesUsd;
  const t: Trust = {
    endUsd: { A: ev.A_todayTop200, B: ev.B_stillListed, C: ev.C_fullHistory },
    ab: { weeks: rt.check1.AB.weeks, differ: rt.check1.AB.weeksHoldingsDiffer, top1: rt.check1.AB.top1Share },
    bc: { weeks: rt.check1.BC.weeks, differ: rt.check1.BC.weeksHoldingsDiffer, top1: rt.check1.BC.top1Share },
    delistedHeld: { coins: held.distinctDelistedCoinsHeld, coinWeeks: held.weekSlotsHeld, onDeathDay: held.heldOnDeathDay },
    recovery: { full: rec(1), half: rec(0.5), zero: rec(0) },
    delisted: { total: delistedTotal, withHistory: rt.check2.all.coins, noHistory: rt.check2.noHistory },
    tests: { passed: tests.passed, total: tests.total },
  };
  if (t.delisted.withHistory + t.delisted.noHistory !== t.delisted.total) throw new Error("retest delisted counts do not add up to the dataset's");
  if (!(t.tests.total > 0 && t.tests.passed === t.tests.total)) throw new Error("retest/tests.json: not every test passed; run npm run stats");
  return t;
}
