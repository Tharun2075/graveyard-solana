// First screen: the pre-declared rows where the dead coins move the money most (rows 33-38, long-tail volume ranks 51 and down),
// one trader verdict, and when the CoinGecko data was pulled. Every number comes from the grid (STRATEGY-RESULTS.json via boot).
import type { GridRow } from "./model.ts";
import { START_USD } from "./model.ts";
import { date as fmtDate, usd } from "./format.ts";

export const LEAD_ROWS = [33, 35, 37];
const ALL_LEAD = [33, 34, 35, 36, 37, 38];

/** "5 Dec 2026, 00:14 UTC" */
export function stamp(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return iso;
  const d = t.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const h = t.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
  return `${d}, ${h} UTC`;
}

export function LeadRow({ grid, builtAt, windowEnd, onShow }: {
  grid: GridRow[]; builtAt: string; windowEnd: string; onShow: (r: GridRow) => void;
}) {
  const rows = LEAD_ROWS.map((n) => grid.find((r) => r.row === n)).filter((r): r is GridRow => !!r);
  const ratios = ALL_LEAD.map((n) => grid.find((r) => r.row === n)).filter((r): r is GridRow => !!r).map((r) => (1 + r.survivors) / (1 + r.all));
  if (!rows.length || !ratios.length) return null;
  const lo = Math.min(...ratios).toFixed(1);
  const hi = Math.max(...ratios).toFixed(1);
  return (
    <section class="lead" aria-labelledby="lead-h" data-testid="lead-row">
      <p class="kicker">Rows 33 to 38, declared before any result: long-tail Solana coins, volume ranks 51 and down, bought every Monday</p>
      <h2 id="lead-h" class="lead-h">Leave the dead coins out and this backtest ends with <span class="lead-x">{lo}×</span> to <span class="lead-x">{hi}×</span> the money it really made.</h2>
      <ul class="lead-rows">
        {rows.map((r) => (
          <li key={r.row}>
            <button type="button" onClick={() => onShow(r)} aria-label={`Load row ${r.row} into the chart`}>
              <span class="lr-name">Row {r.row}: ranks 51-{50 + (r.n ?? 0)}</span>
              <span class="lr-money num">$10,000 → <s>{usd((1 + r.survivors) * START_USD)}</s> <b>{usd((1 + r.all) * START_USD)}</b></span>
              <span class="lr-meta">still-listed only, then with dead coins</span>
            </button>
          </li>
        ))}
      </ul>
      <p class="lead-verdict"><b>Trader verdict:</b> if a small-cap Solana backtest skips delisted coins, divide its ending balance by 2 to 3 before you trust it.
        {" "}And this rule lost over 98% either way: buying the long tail by volume did not pay in 2025-26.</p>
      <p class="small lead-meta"><span class="tag">money comparison added after results</span>{" "}
        Sell-at-death rows shown; write-to-zero rows 34, 36, 38 are within a dollar. <span data-testid="data-stamp">Data from CoinGecko, last refreshed {stamp(builtAt)}; prices to {fmtDate(windowEnd)}.</span></p>
    </section>
  );
}
