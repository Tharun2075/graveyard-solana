// Graveyard backtest engine: pure functions, no runtime dependencies.
// Same code runs in the browser, in `node cli.mjs` and in `npm test`, so the numbers match.
export { loadDataset, fixOneDayGlitches } from "./dataset.ts";
export { resolveCoin, runBacktest, runCompare, listDeadCoins, deathBand, deathBandSummary } from "./backtest.ts";
export { formatSummary, pct } from "./format.ts";
export type * from "./types.ts";
