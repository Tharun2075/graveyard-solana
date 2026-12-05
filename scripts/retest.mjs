#!/usr/bin/env node
// Checks 1-3 of retest/RETEST.md on the published rows 39 and 46, with the same engine as scripts/grid.mjs.
// Usage: node scripts/retest.mjs --out <dir> [--data public/data]
// Writes <dir>/results.json, <dir>/out/weeks-{A,B,C}.json, <dir>/out/check2-coins.json. No network.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDataset, runBacktest } from "../engine/index.ts";
import { dayIndex } from "../engine/dates.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (k, d) => { const j = process.argv.indexOf(k); return j > 0 ? process.argv[j + 1] : d; };
const dir = arg("--data", join(root, "public/data"));
const outDir = arg("--out", null);
if (!outDir) throw new Error("--out <dir> required");
mkdirSync(join(outDir, "out"), { recursive: true });
const read = (f) => JSON.parse(readFileSync(join(dir, f), "utf8"));
const raw = { version: read("version.json"), universe: read("universe.json"), ranks: read("ranks.json"), prices: read("prices.json"), longtail: read("longtail.json") };
const ds = loadDataset(raw);
const COST = 0.005;
const START = 10000;
const base = { strategy: "index-volume", n: 200, costBps: 50, deathMode: "exit", universeFilter: "longtail", skip: 50 };
const name = (i) => ds.universe[i].name ?? ds.universe[i].id;

// ---------- engine death price (same rule as deathOf in engine/backtest.ts) ----------
function lastCloseAtOrBefore(i, day) {
  const row = ds.closes[i];
  for (let d = Math.min(day, ds.days - 1); d >= 0; d--) if (!Number.isNaN(row[d])) return row[d];
  return NaN;
}
function engineDeath(i) {
  const c = ds.universe[i];
  if (c.status !== "inactive") return null;
  let day;
  if (c.death_date) day = dayIndex(ds.start, c.death_date);
  else if (ds.lastDay[i] >= 0) day = ds.lastDay[i];
  else return null;
  let price = c.death_price ?? NaN;
  if (!Number.isFinite(price)) price = lastCloseAtOrBefore(i, Math.min(day, ds.days - 1));
  return { day, price: Number.isFinite(price) ? price : 0 };
}

// ---------- traced run -> weekly table ----------
function traced(d, opts, which) {
  const ev = [];
  const r = runBacktest(d, { ...opts, trace: (e) => ev.push(e) }, which);
  const val = (e) => e.cash + e.held.reduce((s, h) => s + h.shares * h.lastPrice, 0);
  const pres = ev.filter((e) => e.phase === "pre");
  const posts = new Map(ev.filter((e) => e.phase === "post").map((e) => [e.day, e]));
  const end = ev.find((e) => e.phase === "end");
  const deadByCoin = new Map(r.deadEvents.map((x) => [x.coin, x]));
  const weeks = pres.map((pre, k) => {
    const post = posts.get(pre.day) ?? { ...pre, targets: [], noPrice: [], phase: "post" };
    const next = k + 1 < pres.length ? pres[k + 1] : end;
    const Vpre = val(pre), Vpost = val(post), Vnext = val(next);
    const nextShares = new Map(next.held.map((h) => [h.i, h]));
    const coins = post.held.map((h) => {
      const s = h.shares * h.lastPrice;
      let e;
      let died = null;
      const nh = nextShares.get(h.i);
      if (nh) e = nh.shares * nh.lastPrice;
      else {
        const de = deadByCoin.get(h.id);
        if (!de) throw new Error(`coin ${h.id} vanished in week ${pre.date} without a death`);
        e = opts.deathMode === "exit" ? de.value * (1 - COST) : 0;
        died = de.date;
      }
      return { i: h.i, id: h.id, w: s / Vpost, p: (e - s) / Vpre, died };
    });
    const r_w = Vnext / Vpre - 1;
    const costShare = (Vpre - Vpost) / Vpre;
    const resid = r_w - (-costShare + coins.reduce((s, c) => s + c.p, 0));
    return { monday: pre.date, Vpre, Vpost, Vnext, r: r_w, costShare, resid, n: coins.length, holdings: coins, noPrice: (post.noPrice ?? []).map((i) => ds.universe[i].id) };
  });
  const finalV = r.equity.at(-1).value;
  const prod = weeks.reduce((p, w) => p * (1 + w.r), 1);
  return { r, weeks, finalV, prodCheck: prod - finalV };
}

// ---------- reproduction gate ----------
const A = traced(ds, { ...base, survivorSet: "today-top" }, "survivors");
const B = traced(ds, { ...base, survivorSet: "listed" }, "survivors");
const C = traced(ds, { ...base, survivorSet: "listed" }, "graveyard");
const pct2 = (x) => (x * 100).toFixed(2);
const published = { A: "-71.62", B: "-98.84", C: "-99.37" };
const repro = { A: pct2(A.r.totalReturn), B: pct2(B.r.totalReturn), C: pct2(C.r.totalReturn) };
const reproOk = Object.keys(published).every((k) => repro[k] === published[k]);
const grid = JSON.parse(readFileSync(join(root, "STRATEGY-RESULTS.json"), "utf8")).rows;
const g = (n) => grid.find((x) => x.row === n);
const exactOk = A.r.totalReturn === g(46).survivors && B.r.totalReturn === g(39).survivors && C.r.totalReturn === g(39).all;
if (!reproOk) {
  writeFileSync(join(outDir, "results.json"), JSON.stringify({ reproOk, published, repro }, null, 1));
  console.error("REPRODUCTION FAILED", published, repro);
  process.exit(2);
}
const endUsd = (t) => START * (1 + t.r.totalReturn);

// ---------- check 1: log bridge ----------
const setOf = (w) => new Set(w.holdings.map((h) => h.id));
function bridge(X, Y, label) {
  const c = X.weeks.map((wx, k) => {
    const wy = Y.weeks[k];
    if (wx.monday !== wy.monday) throw new Error("week mismatch");
    return { k, monday: wx.monday, c: Math.log1p(wy.r) - Math.log1p(wx.r) };
  });
  const total = c.reduce((s, x) => s + x.c, 0);
  const exact = Math.log(Y.finalV / X.finalV);
  const sign = Math.sign(exact);
  const gross = c.reduce((s, x) => s + Math.abs(x.c), 0);
  let differ = 0;
  for (let k = 0; k < X.weeks.length; k++) {
    const a = setOf(X.weeks[k]), b = setOf(Y.weeks[k]);
    if (a.size !== b.size || [...a].some((x) => !b.has(x))) differ++;
  }
  const ranked = [...c].sort((p, q) => q.c * sign - p.c * sign);
  const top = ranked.slice(0, 5).map((x) => {
    const wx = X.weeks[x.k], wy = Y.weeks[x.k];
    const px = new Map(wx.holdings.map((h) => [h.id, h])), py = new Map(wy.holdings.map((h) => [h.id, h]));
    const ids = new Set([...px.keys(), ...py.keys()]);
    const drivers = [...ids].map((id) => {
      const hx = px.get(id), hy = py.get(id);
      return { id, inX: !!hx, inY: !!hy, wX: hx?.w ?? 0, wY: hy?.w ?? 0, pX: hx?.p ?? 0, pY: hy?.p ?? 0, diff: (hy?.p ?? 0) - (hx?.p ?? 0), died: hy?.died ?? hx?.died ?? null };
    }).sort((p, q) => Math.abs(q.diff) - Math.abs(p.diff)).slice(0, 5);
    return { monday: x.monday, c: x.c, share: x.c / exact, grossShare: Math.abs(x.c) / gross, rX: wx.r, rY: wy.r, nX: wx.n, nY: wy.n,
      costDiff: -(wy.costShare - wx.costShare), drivers };
  });
  return { step: label, endX: X.finalV * START, endY: Y.finalV * START, lnRatio: exact, sumC: total, bridgeResidual: total - exact, weeks: c.length, weeksHoldingsDiffer: differ,
    top1Share: top[0].c / exact, top5Share: top.reduce((s, x) => s + x.c, 0) / exact,
    top1GrossShare: top[0].grossShare, top5GrossShare: top.reduce((s, x) => s + x.grossShare, 0), top, weekly: c };
}
const AB = bridge(A, B, "A->B (today's top 200 -> still listed)");
const BC = bridge(B, C, "B->C (still listed -> full history)");

// dead coins held in C
const lnBC = Math.log(C.finalV / B.finalV);
const deadHeld = C.r.deadEvents.map((de) => {
  const i = ds.universe.findIndex((u) => u.id === de.coin);
  const held = C.weeks.filter((w) => w.holdings.some((h) => h.id === de.coin));
  const within = held.reduce((s, w) => { const p = w.holdings.find((h) => h.id === de.coin).p; return s + Math.log1p(w.r) - Math.log1p(w.r - p); }, 0);
  const loo = { ...ds, longtail: { ...ds.longtail, excluded: new Map([...ds.longtail.excluded, [i, "retest leave-one-out"]]) } };
  const rl = runBacktest(loo, { ...base, survivorSet: "listed" }, "graveyard");
  const looV = 1 + rl.totalReturn;
  const ent = ds.universe[i];
  return { id: de.coin, symbol: ent.symbol, name: name(i), deathDate: de.date, deathPrice: de.price, deathBasis: ent.death_basis,
    weeksHeld: held.length, firstWeek: held[0]?.monday, lastWeek: held.at(-1)?.monday, weightsHeld: held.map((w) => w.holdings.find((h) => h.id === de.coin).w),
    pnlShares: held.map((w) => w.holdings.find((h) => h.id === de.coin).p),
    withinLogContribution: within, withinShareOfBC: within / lnBC,
    looEndUsd: looV * START, looLogContribution: Math.log(C.finalV / looV), looShareOfBC: Math.log(C.finalV / looV) / lnBC };
});

// ---------- check 3: dead-coin price rule ----------
function scaledDs(f) {
  const universe = ds.universe.map((c, i) => {
    const d = engineDeath(i);
    return d ? { ...c, death_price: f * d.price } : c;
  });
  return { ...ds, universe };
}
const check3 = [1, 0.5, 0].map((f) => {
  const r = runBacktest(scaledDs(f), { ...base, survivorSet: "listed" }, "graveyard");
  const cV = 1 + r.totalReturn, aV = A.finalV, bV = B.finalV;
  return { f, endUsd: cV * START, totalReturn: r.totalReturn, gapVsB_pp: (r.totalReturn - B.r.totalReturn) * 100, gapVsA_pp: (r.totalReturn - A.r.totalReturn) * 100,
    endRatioVsB: cV / bV - 1, endRatioVsA: cV / aV - 1, deadHeld: r.deadHeld, deadEvents: r.deadEvents.map((x) => ({ coin: x.coin, date: x.date, price: x.price, value: x.value })) };
});
const zeroMode = runBacktest(ds, { ...base, deathMode: "zero", survivorSet: "listed" }, "graveyard");
const check3checks = { f1EqualsRow39All: check3[0].totalReturn === g(39).all, f0EqualsRow40All: check3[2].totalReturn === g(40).all, f0MinusRow40: check3[2].totalReturn - g(40).all, zeroModeEngine: zeroMode.totalReturn };

// ---------- check 2: delisted-coin event study ----------
const ranked = new Set();
for (const r of ds.ranks.values()) { r.volume.forEach((i) => ranked.add(i)); r.market_cap.forEach((i) => ranked.add(i)); }
const coins2 = [];
let noHistory = 0;
const noHistoryBasis = {};
ds.universe.forEach((c, i) => {
  if (c.status !== "inactive") return;
  if (ds.firstDay[i] < 0) { noHistory++; noHistoryBasis[c.death_basis ?? "null"] = (noHistoryBasis[c.death_basis ?? "null"] ?? 0) + 1; return; }
  const d = engineDeath(i);
  const D = d.day, PD = d.price;
  const row = ds.closes[i];
  let p84 = null, p84Day = null, reason = null;
  const t = D - 84;
  if (t < 0) reason = "before-window";
  else if (t > ds.days - 1 + 3) reason = "after-window";
  else {
    for (const off of [0, -1, 1, -2, 2, -3, 3]) {
      const dd = t + off;
      if (dd < 0 || dd >= ds.days) continue;
      if (!Number.isNaN(row[dd])) { p84 = row[dd]; p84Day = dd; break; }
    }
    if (p84 === null) reason = "no-close-within-3-days";
    else if (!(p84 > 0)) { reason = "p84-not-positive"; }
  }
  let H = -Infinity;
  for (let dd = 0; dd <= Math.min(D, ds.days - 1); dd++) if (!Number.isNaN(row[dd]) && row[dd] > H) H = row[dd];
  const covered = reason === null && p84 !== null;
  coins2.push({ id: c.id, ranked: ranked.has(i), deathDate: c.death_date ?? null, deathDay: D, deathBasis: c.death_basis, lastPrice: PD,
    p84: covered ? p84 : null, p84Offset: covered ? p84Day - t : null, ret84: covered ? PD / p84 - 1 : null, reason,
    high: Number.isFinite(H) ? H : null, lastOverHigh: Number.isFinite(H) && H > 0 ? PD / H : null });
});
const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n === 0 ? null : n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
function summary(list) {
  const cov = list.filter((x) => x.ret84 !== null);
  const rets = cov.map((x) => x.ret84);
  const withH = list.filter((x) => x.lastOverHigh !== null);
  const reasons = {};
  for (const x of list) if (x.ret84 === null) reasons[x.reason ?? "unknown"] = (reasons[x.reason ?? "unknown"] ?? 0) + 1;
  const basis = {};
  for (const x of list) basis[x.deathBasis ?? "null"] = (basis[x.deathBasis ?? "null"] ?? 0) + 1;
  return { coins: list.length, deathBasis: basis, covered: cov.length, notCovered: reasons, medianRet84: median(rets),
    pctLost90: cov.length ? cov.filter((x) => x.ret84 <= -0.9).length / cov.length : null, nLost90: cov.filter((x) => x.ret84 <= -0.9).length,
    pctRose: cov.length ? cov.filter((x) => x.ret84 > 0).length / cov.length : null,
    withHigh: withH.length, pctUnder1pctOfHigh: withH.length ? withH.filter((x) => x.lastOverHigh < 0.01).length / withH.length : null, nUnder1pctOfHigh: withH.filter((x) => x.lastOverHigh < 0.01).length,
    medianLastOverHigh: median(withH.map((x) => x.lastOverHigh)), lastPriceZero: list.filter((x) => x.lastPrice === 0).length };
}
const check2 = { all: summary(coins2), everRanked: summary(coins2.filter((x) => x.ranked)), noHistory, noHistoryBasis, rankedUnion: ranked.size };

// ---------- ADDED AFTER RESULTS (2026-12-05, see retest/RETEST.md "Added after results") ----------
// (a) check 2: split "no close within +-3 days" into "series starts after D-81" (coin's priced life too short) and "gap".
for (const x of coins2) {
  if (x.reason !== "no-close-within-3-days") continue;
  const i = ds.universe.findIndex((u) => u.id === x.id);
  x.reasonDetail = ds.firstDay[i] > x.deathDay - 84 + 3 ? "series-starts-after-D-81" : "gap-around-D-84";
}
const split = (list) => { const o = {}; for (const x of list) if (x.reasonDetail) o[x.reasonDetail] = (o[x.reasonDetail] ?? 0) + 1; return o; };
const lifeDays = (list) => median(list.map((x) => { const i = ds.universe.findIndex((u) => u.id === x.id); return x.deathDay - ds.firstDay[i]; }));
// (b) check 1 B->C: delisted coins ever held by C (whether or not held on their death day) and their joint log contribution.
const inactiveIds = new Set(ds.universe.filter((u) => u.status === "inactive").map((u) => u.id));
const delistedHeld = new Map();
let jointLog = 0;
for (const w of C.weeks) {
  let pSum = 0;
  for (const h of w.holdings) if (inactiveIds.has(h.id)) { pSum += h.p; const e = delistedHeld.get(h.id) ?? { weeks: 0, p: 0 }; e.weeks++; e.p += h.p; delistedHeld.set(h.id, e); }
  jointLog += Math.log1p(w.r) - Math.log1p(w.r - pSum);
}
const topDelisted = [...delistedHeld].map(([id, e]) => ({ id, weeksHeld: e.weeks, sumPnlShare: e.p, deathDate: ds.universe.find((u) => u.id === id).death_date }))
  .sort((p, q) => p.sumPnlShare - q.sumPnlShare).slice(0, 10);
const addedAfterResults = {
  check2NotCoveredSplit: { all: split(coins2), everRanked: split(coins2.filter((x) => x.ranked)), medianPricedLifeDaysAll: lifeDays(coins2), medianPricedLifeDaysEverRanked: lifeDays(coins2.filter((x) => x.ranked)) },
  check1DelistedHeldInC: { distinctDelistedCoinsHeld: delistedHeld.size, weekSlotsHeld: [...delistedHeld.values()].reduce((s, e) => s + e.weeks, 0), heldOnDeathDay: C.r.deadHeld,
    jointWithinLogContribution: jointLog, jointShareOfBC: jointLog / lnBC, note: "within-week rule of check 1 (i) applied to all delisted coins at once; not an exact split of B->C because C also spreads money thinner over the coins B holds", worst10: topDelisted },
};

// ---------- write ----------
const strip = (t) => t.weeks.map((w) => ({ ...w, holdings: w.holdings.map((h) => ({ id: h.id, w: h.w, p: h.p, died: h.died })) }));
for (const [k, t] of Object.entries({ A, B, C })) writeFileSync(join(outDir, "out", `weeks-${k}.json`), JSON.stringify({ line: k, finalValue: t.finalV, productCheck: t.prodCheck, maxResid: Math.max(...t.weeks.map((w) => Math.abs(w.resid))), weeks: strip(t) }));
writeFileSync(join(outDir, "out", "check2-coins.json"), JSON.stringify(coins2));
const results = {
  generatedAt: new Date().toISOString(), dataHash: ds.version.content_hash, script: "scripts/retest.mjs",
  reproduction: { published, repro, reproOk, exactlyEqualsStrategyResultsJson: exactOk },
  endValuesUsd: { A_todayTop200: endUsd(A), B_stillListed: endUsd(B), C_fullHistory: endUsd(C) },
  lineChecks: Object.fromEntries(Object.entries({ A, B, C }).map(([k, t]) => [k, { weeks: t.weeks.length, productMinusFinal: t.prodCheck, maxWeeklyResidual: Math.max(...t.weeks.map((w) => Math.abs(w.resid))), deadHeld: t.r.deadHeld,
    meanHoldings: t.weeks.reduce((s, w) => s + w.n, 0) / t.weeks.length, totalNoPriceSkips: t.weeks.reduce((s, w) => s + w.noPrice.length, 0) }])),
  check1: { AB: { ...AB, weekly: undefined }, BC: { ...BC, weekly: undefined }, weeklyBridge: AB.weekly.map((x, k) => ({ monday: x.monday, cAB: x.c, cBC: BC.weekly[k].c })), deadHeldInC: deadHeld },
  check2, check3, check3checks, addedAfterResults,
};
writeFileSync(join(outDir, "results.json"), JSON.stringify(results, null, 1));
console.log(JSON.stringify({ reproduction: results.reproduction, endValuesUsd: results.endValuesUsd }, null, 1));
