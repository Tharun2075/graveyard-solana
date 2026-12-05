import type { CompareResult } from "./types.ts";

/** Fraction -> signed percentage string with 2 decimals, e.g. 0.255625 -> "+25.56%". */
export function pct(x: number): string {
  const s = (x * 100).toFixed(2);
  return (x >= 0 ? "+" : "") + s + "%";
}

/** Plain-text summary printed by the CLI (also used by the CLI test). */
export function formatSummary(r: CompareResult): string {
  const o = r.options;
  const lines = [
    `strategy ${o.strategy}${o.strategy === "fixed" ? ` [${o.fixed.join(",")}]` : o.strategy === "index-volume" ? "" : ` n=${o.n}`}${o.strategy === "band-volume" ? ` skip=${o.skip}` : ""} universe=${o.universeFilter}${o.universeFilter === "longtail" ? ` (${r.filteredOut} coins excluded)` : ""} cost=${o.costBps}bps/side death=${o.deathMode} data=v${r.dataVersion}${r.incomplete ? " (INCOMPLETE dataset)" : ""}`,
    `survivors-only${o.survivorSet === "today-top" ? " (today's top-200 list, look-ahead)" : ""}: ${pct(r.survivors.totalReturn)}`,
    `with dead coins: ${pct(r.graveyard.totalReturn)}`,
    `gap: ${(r.gap * 100 >= 0 ? "+" : "") + (r.gap * 100).toFixed(2)} pp`,
    `dead coins held: ${r.graveyard.deadHeld}; dead coins in dataset: ${r.deadCoins.length}`,
    `fault table (${r.graveyard.faults.length} rows, full-universe run):`,
    ...(r.graveyard.faults.length ? r.graveyard.faults.map((f) => `  ${f.text}`) : ["  (empty)"]),
  ];
  return lines.join("\n");
}
