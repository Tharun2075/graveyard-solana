// The graveyard: every dead coin in the dataset, searchable and sortable, linked to its CoinGecko page.
// Rows come from public/data/graveyard-list.json, which precompute builds from graveyard.csv (the download).
import { useEffect, useMemo, useState } from "preact/hooks";
import { Credit } from "./trust-box.tsx";
import type { DeathBandSummary, GraveRow } from "./messages.ts";
import type { DeadHeldEvent } from "./model.ts";
import { count, date as fmtDate, pct, price, usd } from "./format.ts";

type Filter = "dated" | "status" | "z" | "all";
type SortKey = "name" | "symbol" | "date" | "basis" | "price";

export function basisLabel(status: "d" | "z", basis: string): string {
  if (status === "z") return "Listed zombie";
  if (basis === "zombie") return "Delisted, zombie rule";
  if (basis === "last_point") return "Delisted, last price";
  if (basis === "status_only") return "Delisted, status only";
  return "Delisted";
}

const PAGE = 25;

/** "2025-01-03 to 2026-12-04 (700 days)" for a row's death-date band, or null when the band is a single day. */
/** "lo to hi (N days)" for a death-date error band, or null when it is a single day or unknown. */
export function bandText(lo: string | null | undefined, hi: string | null | undefined): string | null {
  if (!lo || !hi || lo === hi) return null;
  const days = Math.round((Date.parse(hi) - Date.parse(lo)) / 86_400_000);
  return `${lo} to ${hi} (${days} days)`;
}

export function Graveyard({ featured, counts, held, total, band }: {
  featured: GraveRow[];
  band?: DeathBandSummary;
  counts: { delisted: number; statusOnly: number; zombies: number; noData: number };
  held: DeadHeldEvent[];
  total: number;
}) {
  const [rows, setRows] = useState<GraveRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("dated");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "date", desc: true });
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    let live = true;
    const load = () => fetch("/data/graveyard-list.json")
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<{ rows: GraveRow[] }>; })
      .then((j) => { if (live) setRows(j.rows); })
      .catch(() => { if (live) setFailed(true); });
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(load, { timeout: 1500 }); else setTimeout(load, 300);
    return () => { live = false; };
  }, []);

  const list = useMemo(() => {
    const src = rows ?? featured;
    const needle = q.trim().toLowerCase();
    const keep = (r: GraveRow) => filter === "all" || (filter === "z" ? r[3] === "z"
      : r[3] === "d" && (filter === "status") === (r[4] === "status_only"));
    const out = src.filter((r) => keep(r)
      && (!needle || r[2].toLowerCase().includes(needle) || r[1].toLowerCase().includes(needle) || r[0].includes(needle)));
    const key = (r: GraveRow): string | number => {
      switch (sort.key) {
        case "name": return r[2].toLowerCase();
        case "symbol": return r[1].toLowerCase();
        case "basis": return basisLabel(r[3], r[4]);
        case "price": return r[6] ?? -1;
        default: return r[5];
      }
    };
    out.sort((a, b) => { const x = key(a), y = key(b); const c = x < y ? -1 : x > y ? 1 : 0; return sort.desc ? -c : c; });
    return out;
  }, [rows, featured, q, filter, sort]);

  useEffect(() => setShown(PAGE), [q, filter, sort]);

  const th = (key: SortKey, label: string, cls = "") => {
    const on = sort.key === key;
    return (
      <th class={cls} aria-sort={on ? (sort.desc ? "descending" : "ascending") : "none"}>
        <button type="button" onClick={() => setSort({ key, desc: on ? !sort.desc : key === "date" || key === "price" })}>
          {label}<span class="sort" aria-hidden="true">{on ? (sort.desc ? "▾" : "▴") : ""}</span>
        </button>
      </th>
    );
  };

  const chips: [Filter, string, number][] = [
    ["dated", "Delisted, dated by its prices", counts.delisted - counts.statusOnly],
    ["status", "Delisted, status only", counts.statusOnly],
    ["z", "Still listed, zombie", counts.zombies],
    ["all", "All", counts.delisted + counts.zombies],
  ];

  return (
    <section id="graveyard" class="section">
      <h2>The graveyard</h2>
      <p class="lede">
        {count(total)} Solana coins in the data died between Jan 2025 and Dec 2026. {count(counts.delisted)} were delisted by CoinGecko;
        their price history stays in the full-history line until the day they died. {count(counts.zombies)} are still listed but dead by
        the zombie rule (under $1,000 traded in 14 days and 95% below their high); they stay in both lines and are only labelled here.
      </p>
      {band && (
        <p class="band-note">
          Death dates are inferred, so each has an error band: earliest = the dated death or the last CoinGecko price, latest = the
          last on-chain trade (or price) day. {count(band.tight7)} of {count(band.banded)} dates are pinned within 7 days;{" "}
          {count(band.wide90)} could be off by more than 90 days (mostly zombies that still trade on-chain); {count(band.oneSignal)} rest on
          one signal only (no on-chain trade found), so their band is unchecked, not exact. Each row shows its band under the date.
        </p>
      )}
      <p class="held" role="status">
        {held.length === 0
          ? "In the run shown above, the portfolio never held a coin on the day it died: this strategy avoided the graveyard, it still lost."
          : `In the run shown above, the portfolio held ${held.length} coin${held.length > 1 ? "s" : ""} on the day ${held.length > 1 ? "they" : "it"} died: `
            + held.slice(0, 6).map((e) => `${e.symbol.toUpperCase()} on ${fmtDate(e.date)} (${usd(e.valueUsd)} of the portfolio)`).join("; ")
            + (held.length > 6 ? `; and ${held.length - 6} more.` : ".")}
      </p>
      <div class="table-tools">
        <label class="search">
          <span class="visually-hidden">Search dead coins</span>
          <input type="search" placeholder="Search by name or symbol" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        </label>
        <div class="chips" role="group" aria-label="Which dead coins">
          {chips.map(([f, l, n]) => (
            <button key={f} type="button" class="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {l} <span class="num">{count(n)}</span>
            </button>
          ))}
        </div>
      </div>
      <div class="table-wrap">
        <table class="dead">
          <thead>
            <tr>
              {th("name", "Coin")}
              {th("symbol", "Symbol", "col-sym")}
              {th("date", "Death date")}
              {th("basis", "Death basis", "col-basis")}
              {th("price", "Last price", "num")}
              <th class="col-link"><span class="visually-hidden">CoinGecko page</span></th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, shown).map((r) => (
              <tr key={r[0]}>
                <td class="coin"><a class="coin-link" href={`https://www.coingecko.com/en/coins/${encodeURIComponent(r[0])}`} target="_blank" rel="noopener noreferrer">{r[2]}</a><span class="sym-inline">{r[1].toUpperCase()}</span></td>
                <td class="col-sym mono">{r[1].toUpperCase()}</td>
                <td class="mono nowrap">{r[5]}{bandText(r[8], r[9]) && <span class="band-inline" title="Earliest to latest plausible death day">{bandText(r[8], r[9])}</span>}<span class={`basis-inline basis-${r[3] === "z" ? "z" : r[4]}`}>{basisLabel(r[3], r[4])}</span></td>
                <td class={`col-basis basis-${r[3] === "z" ? "z" : r[4]}`}>{basisLabel(r[3], r[4])}</td>
                <td class="num mono" title={r[7] != null ? `${pct(r[7], 1)} from its high in the window` : undefined}>{price(r[6])}</td>
                <td class="col-link"><a href={`https://www.coingecko.com/en/coins/${encodeURIComponent(r[0])}`} target="_blank" rel="noopener noreferrer">CoinGecko</a></td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr><td colSpan={6} class="empty">{rows ? `No dead coin matches "${q}". Try a shorter name or the symbol.` : "Loading the full list."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div class="table-foot">
        <span>
          {rows ? `${count(Math.min(shown, list.length))} of ${count(list.length)} shown` : failed ? "The full list did not load; the download below has every row." : "Loading the full list of dead coins."}
        </span>
        {rows && shown < list.length && <button type="button" class="btn-quiet" onClick={() => setShown(shown + 100)}>Show 100 more</button>}
        <a class="btn" href="/data/graveyard.csv" download="graveyard.csv">Download graveyard.csv</a>
      </div>
      <dl class="basis-key">
        <div><dt>Delisted, zombie rule</dt><dd>Removed from CoinGecko. Dated on the first day it fell below $1,000 traded in 14 days and 95% under its running high, for good.</dd></div>
        <div><dt>Delisted, last price</dt><dd>Removed from CoinGecko. Dated on its last daily price, which stops more than 14 days before the window ends.</dd></div>
        <div><dt>Delisted, status only</dt><dd>Removed from CoinGecko, but its price runs into the last 14 days and never met the zombie rule. Dated at its last price; weak evidence, so read it as "delisted by now".</dd></div>
        <div><dt>Listed zombie</dt><dd>Still listed and still traded in both lines; the date is when it met the zombie rule. Labelled, never removed.</dd></div>
      </dl>
      {counts.noData > 0 && (
        <p class="small">{count(counts.noData)} more delisted coins have no price data at all, so they have no death date and are not in this table or in any backtest.</p>
      )}
      <Credit onchain />
    </section>
  );
}
