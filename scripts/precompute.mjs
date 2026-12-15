#!/usr/bin/env node
// Build step for the web app (runs before `vite build`): writes two small files the page paints from first,
// before the 3 MB engine dataset is loaded.
//   public/data/view-default.json : the pre-declared default view (STRATEGY.md row 39, today's list row 46) computed by the engine,
//                                   the full STRATEGY-RESULTS grid, dataset counts and the first dead coins of the list.
//   public/data/graveyard-list.json : the dead-coin table, one row per row of public/data/graveyard.csv.
// No hand edits, no numbers typed in: everything comes from public/data and STRATEGY-RESULTS.json.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deathBand, loadDataset } from "../engine/index.ts";
import { dayIndex } from "../engine/dates.ts";
import { computeView, DEFAULT_OPTS, roundSeries } from "../src/model.ts";
import { trustFrom } from "../src/trust-data.ts";
import { parseCsv } from "../src/csvparse.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "public/data");
const read = (f) => JSON.parse(readFileSync(join(dir, f), "utf8"));
const raw = { version: read("version.json"), universe: read("universe.json"), ranks: read("ranks.json"), prices: read("prices.json"), longtail: read("longtail.json") };
const ds = loadDataset(raw);
const results = JSON.parse(readFileSync(join(root, "STRATEGY-RESULTS.json"), "utf8"));
const grid = results.rows.map((r) => ({
  row: r.row, universeFilter: r.universeFilter, strategy: r.strategy, n: r.n, deathMode: r.deathMode,
  ...(r.survivorSet ? { survivorSet: r.survivorSet } : {}), ...(r.added ? { added: true } : {}),
  survivors: r.survivors, all: r.all, gap: r.gap, deadHeld: r.deadHeld, endRatio: r.endRatio,
}));
if (results.dataHash !== raw.version.content_hash) {
  throw new Error(`STRATEGY-RESULTS.json is for data ${results.dataHash}, public/data is ${raw.version.content_hash}: re-run node scripts/grid.mjs`);
}

const view = computeView(ds, DEFAULT_OPTS, grid);
// Guard: the page must never disagree with STRATEGY-RESULTS (brief: stop and report).
const g = grid.find((r) => r.row === view.row);
const t = grid.find((r) => r.row === view.todayRow);
const off = (a, b) => Math.abs(a - b) * 100;
if (!g || !t || off(g.survivors, view.summary.pit.ret) > 0.01 || off(g.all, view.summary.full.ret) > 0.01 || off(t.survivors, view.summary.today.ret) > 0.01) {
  throw new Error("default view disagrees with STRATEGY-RESULTS.json (rows 39/46)");
}

// Trust box: every figure comes from retest/results.json (scripts/retest.mjs), never typed by hand. Guard: the retest's
// exact end values must equal the engine's default view, or the build stops.
const rt = JSON.parse(readFileSync(join(root, "retest/results.json"), "utf8"));
const ev = rt.endValuesUsd;
const offUsd = (a, b) => Math.abs(a - b) > 1e-6;
if (!rt.reproduction.reproOk || offUsd(ev.A_todayTop200, view.summary.today.endUsd) || offUsd(ev.B_stillListed, view.summary.pit.endUsd) || offUsd(ev.C_fullHistory, view.summary.full.endUsd)) {
  throw new Error("retest/results.json end values disagree with the default view: re-run node scripts/retest.mjs --out retest");
}
// Test count: retest/tests.json, written by scripts/test-stats.mjs (npm run stats) from a real `npm test` run.
const trust = trustFrom(rt, raw.version.counts.inactive, JSON.parse(readFileSync(join(root, "retest/tests.json"), "utf8")));

// Dead-coin table: the CSV is the source (so the table and the download always agree); display name/symbol come
// from universe.json because the CSV neutralises cells that start with = + - @ (spreadsheet formula injection).
const csvText = readFileSync(join(dir, "graveyard.csv"), "utf8");
const rows = parseCsv(csvText.split("\n").filter((l) => !l.startsWith("#")).join("\n"));
const header = rows.shift();
const col = Object.fromEntries(header.map((h, k) => [h, k]));
const byId = new Map(raw.universe.map((c) => [c.id, c]));
const indexById = new Map(ds.universe.map((c, i) => [c.id, i]));
const num = (s) => (s === "" || s == null ? null : Number(s));
// Error band on each inferred death date (engine deathBand): earliest and latest plausible death day.
const band = (id, date) => {
  const i = indexById.get(id);
  if (i === undefined) return [null, null];
  const b = deathBand(ds, i, date ? dayIndex(ds.start, date) : null);
  return [b.death_earliest, b.death_latest];
};
const list = rows.filter((r) => r.length > 1).map((r) => {
  const id = r[col.id];
  const u = byId.get(id);
  return [
    id,
    u?.symbol ?? r[col.symbol],
    u?.name ?? r[col.name],
    r[col.status] === "inactive" ? "d" : "z", // d = delisted, z = still listed zombie
    r[col.death_basis],
    r[col.death_date],
    num(r[col.death_price]),
    num(r[col.drawdown]),
    ...band(id, r[col.death_date]),
  ];
});
list.sort((a, b) => (a[5] < b[5] ? 1 : a[5] > b[5] ? -1 : 0));
writeFileSync(join(dir, "graveyard-list.json"), JSON.stringify({
  columns: ["id", "symbol", "name", "status", "basis", "death_date", "last_price", "drawdown", "death_earliest", "death_latest"],
  rows: list,
}));

// Band summary shown next to the dead-coin counts: how many dates have a band, the median width, and how many are
// tight (<= 7 days) or wide (> 90 days: mostly zombies that still trade on-chain long after CoinGecko's last price).
// oneSignal: no on-chain trade date and the dated death equals the last price day, so a 0-day band means "unchecked", not "exact".
function bandSummary(rows) {
  const banded = rows.filter((r) => r[8] && r[9]);
  const oneSignal = banded.filter((r) => r[8] === r[9] && !byId.get(r[0])?.onchain_last_date).length;
  const w = banded.map((r) => (Date.parse(r[9]) - Date.parse(r[8])) / 86_400_000).sort((a, b) => a - b);
  const mid = w.length ? (w.length % 2 ? w[(w.length - 1) / 2] : (w[w.length / 2 - 1] + w[w.length / 2]) / 2) : null;
  return { banded: w.length, oneSignal, medianDays: mid, tight7: w.filter((x) => x <= 7).length, wide90: w.filter((x) => x > 90).length };
}

const v = raw.version;
const out = {
  generated: "scripts/precompute.mjs (do not edit)",
  data: {
    version: v.version, built_at: v.built_at, window: v.window, hash: String(v.content_hash).slice(0, 12), counts: v.counts,
    incomplete: Boolean(v.incomplete), longtailExcluded: raw.longtail.excluded.length, longtailChecked: raw.longtail.checked,
    lastSunday: Object.keys(raw.ranks).sort().at(-1) ?? null,
    deadListed: list.length,
    delistedNoData: raw.universe.filter((c) => c.status === "inactive" && !c.death_date).length,
    deathBand: bandSummary(list),
  },
  grid,
  view: { ...view, lines: { today: roundSeries(view.lines.today), pit: roundSeries(view.lines.pit), full: roundSeries(view.lines.full) } },
  trust,
  featured: list.filter((r) => r[3] === "d" && r[4] !== "status_only").slice(0, 12),
};
writeFileSync(join(dir, "view-default.json"), JSON.stringify(out));
console.log(`precompute: row ${view.row} survivors ${(view.summary.pit.ret * 100).toFixed(2)}% full ${(view.summary.full.ret * 100).toFixed(2)}% today's list (row ${view.todayRow}) ${(view.summary.today.ret * 100).toFixed(2)}%; ${list.length} dead coins in the table`);
