// Hero: the same strategy and the same $10,000 on three coin lists (A today's top 200, B still listed, C full history).
// Line A is the look-ahead list added after results; B and C are the pre-declared pair. Values come from the engine's view.
import type { LineSummary } from "./model.ts";
import { date as fmtDate, usd } from "./format.ts";

export interface HeroLinesProps {
  summary: { today: LineSummary; pit: LineSummary; full: LineSummary };
  /** Grid row of the point-in-time pair (B and C), or null when computed live. */
  row: number | null;
  /** Grid row of the today's-list line (A), or null when computed live. */
  todayRow: number | null;
  /** The Sunday whose top-200 volume list is "today's list". */
  lastSunday: string | null;
  /** True for the whole-weekly-top-200 rule, where B ranks the weekly top 200. */
  index: boolean;
  start: string | null;
  end: string | null;
}

export function HeroLines({ summary, row, todayRow, lastSunday, index, start, end }: HeroLinesProps) {
  const pair = row != null ? `row ${row}, pre-declared` : "computed live";
  const lines = [
    { k: "A", cls: "today", usd: summary.today.endUsd, label: <>{fmtDate(lastSunday)} top 200; look-ahead; {todayRow != null ? `row ${todayRow}, ` : ""}<span class="tag">added after results</span></> },
    { k: "B", cls: "pit", usd: summary.pit.endUsd, label: <>still listed today; weekly point-in-time {index ? "top 200" : "rankings"}; {pair}</> },
    { k: "C", cls: "full", usd: summary.full.endUsd, label: <>full priced history incl. later-delisted; {pair}</> },
  ];
  return (
    <>
      <p class="hl-added" data-testid="hl-added"><span class="tag">includes a comparison added after results</span></p>
      <h1 id="headline" class="lines">
        <span class="visually-hidden">$10,000 on three coin lists: </span>
        {lines.map((l) => (
          <span key={l.k} class={`line s-${l.cls}`} data-testid={`line-${l.k}`}>
            <span class="line-k" aria-hidden="true">{l.k}</span>
            <span class="line-usd num">{usd(l.usd)}</span>
            <span class="line-label">{l.label}</span>
          </span>
        ))}
      </h1>
      <p class="hl-same" data-testid="hl-same">Same strategy, same $10,000. Only the coin list changes.</p>
      <p class="hl-label small" data-testid="hl-label">
        Rounded ending values. $10,000 on {fmtDate(start)}, valued on {fmtDate(end)}, rebalanced weekly, 50 bps per side.
      </p>
    </>
  );
}
