#!/usr/bin/env node
// Graveyard CLI: runs the same engine as the web page and the tests.
// Usage: node cli.mjs --data public/data --strategy top-volume|top-mcap|band-volume|index-volume|fixed --n 20
//        [--filter all|longtail] [--survivors listed|today-top] [--skip 50] [--cost 50] [--death exit|zero] [--fixed id,id] [--json]
// Needs Node >= 22.18 (runs the TypeScript engine directly, types are stripped).
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDataset, runCompare, formatSummary } from "./engine/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const FALLBACK = join(here, "tests/engine/fixtures/hand3");

function parseArgs(argv) {
  const a = { data: "public/data", strategy: "top-volume", n: 20, cost: 50, death: "exit", filter: "all", skip: 50, survivors: "listed", fixed: [], json: false };
  for (let k = 0; k < argv.length; k++) {
    const key = argv[k];
    const val = () => {
      const v = argv[++k];
      if (v === undefined) throw new Error(`missing value for ${key}`);
      return v;
    };
    if (key === "--data") a.data = val();
    else if (key === "--strategy") a.strategy = val();
    else if (key === "--n") a.n = Number(val());
    else if (key === "--cost") a.cost = Number(val());
    else if (key === "--death") a.death = val();
    else if (key === "--filter") a.filter = val();
    else if (key === "--skip") a.skip = Number(val());
    else if (key === "--survivors") a.survivors = val();
    else if (key === "--fixed") a.fixed = val().split(",").filter(Boolean);
    else if (key === "--json") a.json = true;
    else if (key === "--help" || key === "-h") {
      console.log("node cli.mjs --data public/data --strategy top-volume|top-mcap|band-volume|index-volume|fixed --n 20 [--filter all|longtail] [--survivors listed|today-top] [--skip 50] [--cost 50] [--death exit|zero] [--fixed id,id] [--json]\n  --filter longtail: drop stablecoins, wrapped/bridged tokens and coins whose home chain is not Solana (public/data/longtail.json)\n  band-volume: skip the first --skip coins by volume, buy the next N; index-volume: every coin in the weekly top-200 volume list\n  --survivors today-top: biased run uses only the latest weekly top-200 list (look-ahead), not every listed coin");
      process.exit(0);
    } else throw new Error(`unknown option ${key}`);
  }
  if (!["top-volume", "top-mcap", "band-volume", "index-volume", "fixed"].includes(a.strategy)) throw new Error(`unknown strategy ${a.strategy}`);
  if (!["exit", "zero"].includes(a.death)) throw new Error(`unknown death mode ${a.death}`);
  if (!["all", "longtail"].includes(a.filter)) throw new Error(`unknown filter ${a.filter}`);
  if (!["listed", "today-top"].includes(a.survivors)) throw new Error(`unknown survivors set ${a.survivors}`);
  if (!Number.isInteger(a.skip) || a.skip < 0) throw new Error("--skip must be an integer >= 0");
  if (!Number.isInteger(a.n) || a.n < 1) throw new Error("--n must be a positive integer");
  if (!Number.isFinite(a.cost) || a.cost < 0) throw new Error("--cost must be >= 0 (bps per side)");
  return a;
}

function readDir(dir) {
  const read = (f) => JSON.parse(readFileSync(join(dir, f), "utf8"));
  const lt = join(dir, "longtail.json");
  return { version: read("version.json"), universe: read("universe.json"), ranks: read("ranks.json"), prices: read("prices.json"),
    longtail: existsSync(lt) ? JSON.parse(readFileSync(lt, "utf8")) : null };
}

try {
  const a = parseArgs(process.argv.slice(2));
  let dir = a.data;
  if (!existsSync(join(dir, "version.json"))) {
    console.error(`note: ${dir}/version.json not found, using fixture dataset ${FALLBACK}`);
    dir = FALLBACK;
  }
  const ds = loadDataset(readDir(dir));
  const r = runCompare(ds, { strategy: a.strategy, n: a.n, costBps: a.cost, deathMode: a.death, universeFilter: a.filter, survivorSet: a.survivors, skip: a.skip, fixed: a.fixed });
  if (a.json) {
    console.log(JSON.stringify({
      survivors: r.survivors.totalReturn,
      graveyard: r.graveyard.totalReturn,
      gap: r.gap,
      universe: r.options.universeFilter,
      filteredOut: r.filteredOut,
      deadHeld: r.graveyard.deadHeld,
      faults: r.graveyard.faults.map((f) => f.text),
      incomplete: r.incomplete,
    }));
  } else {
    console.log(formatSummary(r));
  }
} catch (e) {
  console.error(`error: ${e instanceof Error ? e.message : e}`);
  process.exit(2);
}
