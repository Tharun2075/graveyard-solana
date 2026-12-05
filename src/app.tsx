import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Chart, SERIES, Swatch } from "./chart.tsx";
import { EngineClient } from "./client.ts";
import { Graveyard } from "./graveyard.tsx";
import { Logo } from "./logo.tsx";
import { Method } from "./method.tsx";
import { ReplayPanel } from "./replay-panel.tsx";
import { WalletTop } from "./wallet-card.tsx";
import { cutWords, DEFAULT_OPTS, DISCLAIMER, equityCsv, maxCutRow, moneyGap, preDeclared, viewKey } from "./model.ts";
import type { GridRow, ViewOpts, ViewResult } from "./model.ts";
import type { Boot, ReplayView } from "./messages.ts";
import { count, date as fmtDate, pct, pp, usd } from "./format.ts";

const UNIVERSES: [ViewOpts["universeFilter"], string][] = [["longtail", "Long tail"], ["all", "All Solana coins"]];
const STRATEGIES: [ViewOpts["strategy"], string][] = [
  ["top-volume", "Top by volume"], ["top-mcap", "Top by market cap"], ["band-volume", "Volume ranks 51 and down"], ["index-volume", "Whole weekly top 200"],
];
const NS = [20, 50, 100];
const DEATHS: [ViewOpts["deathMode"], string][] = [["exit", "Sell at death price"], ["zero", "Write down to zero"]];

function describe(o: ViewOpts): string {
  const uni = o.universeFilter === "longtail" ? "long-tail " : "";
  switch (o.strategy) {
    case "top-volume": return `the ${o.n} ${uni}Solana coins with the most trading volume`;
    case "top-mcap": return `the ${o.n} ${uni}Solana coins with the largest market cap`;
    case "band-volume": return `${uni}Solana coins ranked 51 to ${50 + o.n} by trading volume`;
    default: return `every ${uni}Solana coin in the weekly top 200 by trading volume`;
  }
}

function strategyName(r: GridRow): string {
  const s = STRATEGIES.find(([k]) => k === r.strategy)?.[1] ?? r.strategy;
  return r.strategy === "band-volume" ? `Volume ranks 51-${50 + (r.n ?? 0)}` : r.strategy === "index-volume" ? s : `${s}, ${r.n}`;
}

function optsOf(r: GridRow): ViewOpts {
  return { universeFilter: r.universeFilter, strategy: r.strategy as ViewOpts["strategy"], n: r.n ?? 20, deathMode: r.deathMode };
}

/** "12% less": how much smaller the honest ending balance is than another line's. */
function less(full: number, other: number): string {
  if (other <= 0) return "n/a";
  const f = 1 - full / other;
  return f >= 0 ? `${Math.round(f * 100)}% less` : `${Math.round(-f * 100)}% more`;
}

function Seg<T extends string | number>({ label, value, options, onPick, disabled }: {
  label: string; value: T; options: [T, string][]; onPick: (v: T) => void; disabled?: boolean;
}) {
  return (
    <fieldset class="seg" disabled={disabled}>
      <legend>{label}</legend>
      <div class="seg-row">
        {options.map(([v, l]) => (
          <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => onPick(v)}>{l}</button>
        ))}
      </div>
    </fieldset>
  );
}

export function App({ boot }: { boot: Boot }) {
  const engine = useMemo(() => new EngineClient(boot.grid), [boot]);
  const cache = useRef(new Map<string, ViewResult>([[boot.view.key, boot.view]]));
  const [opts, setOpts] = useState<ViewOpts>(DEFAULT_OPTS);
  const [view, setView] = useState<ViewResult>(boot.view);
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [, tick] = useState(0);
  const [mine, setMine] = useState<ReplayView | null>(null);
  const latest = useRef(viewKey(DEFAULT_OPTS));
  const d = boot.data;

  useEffect(() => {
    engine.onState = () => tick((n) => n + 1);
    // Load the engine and its 3 MB of data only after the page has painted and the browser is idle.
    const go = () => {
      const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
      if (ric) ric(() => engine.start(), { timeout: 3000 }); else setTimeout(() => engine.start(), 1000);
    };
    if (document.readyState === "complete") go(); else addEventListener("load", go, { once: true });
  }, [engine]);

  const pick = (patch: Partial<ViewOpts>) => {
    const o = { ...opts, ...patch };
    setOpts(o);
    const key = viewKey(o);
    latest.current = key;
    const hit = cache.current.get(key);
    if (hit) { setView(hit); setPending(false); setErr(null); return; }
    setPending(true);
    engine.view(o).then((v) => {
      cache.current.set(key, v);
      if (latest.current === key) { setView(v); setPending(false); setErr(null); }
    }, (e: Error) => { if (latest.current === key) { setPending(false); setErr(e.message); } });
  };

  const s = view.summary;
  const row = boot.grid.find((r) => r.row === view.row) ?? null;
  const todayRow = boot.grid.find((r) => r.row === view.todayRow) ?? null;
  const agrees = row ? Math.abs(row.survivors - s.pit.ret) * 100 <= 0.01 && Math.abs(row.all - s.full.ret) * 100 <= 0.01 : true;
  const killer = s.full.ret < -0.5 && s.pit.ret < -0.5 && s.today.ret < -0.5;
  const gapPit = s.full.ret - s.pit.ret;
  const gapToday = s.full.ret - s.today.ret;

  const csvHref = useMemo(() => {
    const blob = new Blob([equityCsv(view)], { type: "text/csv" });
    return URL.createObjectURL(blob);
  }, [view]);
  useEffect(() => () => URL.revokeObjectURL(csvHref), [csvHref]);
  const csvName = `graveyard-run-${view.opts.universeFilter}-${view.opts.strategy}${view.opts.strategy === "index-volume" ? "" : `-${view.opts.n}`}-${view.opts.deathMode}.csv`;

  const show = (r: GridRow) => {
    pick(optsOf(r));
    document.getElementById("result")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  };
  const g = (n: number) => boot.grid.find((r) => r.row === n);
  const callouts = [1, 33, 39, 46].map(g).filter((r): r is GridRow => !!r);
  const gap = moneyGap(s.pit.ret, s.full.ret);
  const maxRow = useMemo(() => maxCutRow(boot.grid), [boot]);
  const nDeclared = useMemo(() => preDeclared(boot.grid).length, [boot]);

  return (
    <>
      <a class="skip" href="#result">Skip to the result</a>
      <header class="top">
        <a class="brand" href="/" aria-label="Graveyard, home"><Logo /><span>Graveyard</span></a>
        <nav aria-label="Sections">
          <a href="#graveyard">Dead coins</a>
          <a href="#wallet">Wallet</a>
          <a href="#method">Method</a>
        </nav>
      </header>

      <main>
        <WalletTop res={mine} />
        <section id="result" class="hero" aria-labelledby="headline">
          <p class="kicker">A Solana backtest that puts back the {count(d.counts.inactive_with_data)} delisted coins CoinGecko still has prices for</p>
          <h1 id="headline">
            $10,000 → <span class="num">{usd(gap.survivorsUsd)}</span> testing only coins still listed; → <span class="num">{usd(gap.allUsd)}</span> with
            the dead ones kept: <span class="hl-cut">{cutWords(gap.cut)} money</span>.
          </h1>
          <p class="standfirst">
            Buying {describe(view.opts)} every Monday from {fmtDate(view.dates[0] ?? null)} to {fmtDate(view.dates[view.dates.length - 1] ?? null)}.
            {view.key === viewKey(DEFAULT_OPTS) ? " This is the pre-declared default, fixed before any result." : ""} Start from today's list of winners
            and the same test says {usd(s.today.endUsd)} <span class="tag">added after results</span>.
          </p>
          {maxRow && (
            <p class="maxcut" data-testid="maxcut">
              Across the {nDeclared} pre-declared rows, dead coins cut the ending balance by up to{" "}
              <b class="num">{Math.round(-moneyGap(maxRow.survivors, maxRow.all).cut * 100)}%</b> (row {maxRow.row}).{" "}
              <button type="button" class="linkish" onClick={() => show(maxRow)}>Load row {maxRow.row}</button>{" "}
              <span class="tag">added after results</span>
            </p>
          )}

          <div class="hero-grid">
            <Chart view={view} busy={pending} />
            <div class="ledger-col">
              <ol class="ledger" aria-label="Ending balances">
                {SERIES.map((x) => {
                  const sum = s[x.key];
                  const gap = x.key === "today" ? gapToday : x.key === "pit" ? gapPit : null;
                  return (
                    <li key={x.key} class={`led s-${x.key}`}>
                      <div class="led-name"><Swatch k={x.key} /><span>{x.name}</span>{x.added && <span class="tag">added after results</span>}</div>
                      <div class="led-money num"><span class="from">$10,000 →</span> <b>{usd(sum.endUsd)}</b></div>
                      <div class="led-meta num">
                        <span>{pct(sum.ret)}</span>
                        {gap != null
                          ? <span class="gap" title="Full-history return minus this line's return">gap {pp(gap)}</span>
                          : <span class="gap gap-base">the honest line</span>}
                      </div>
                    </li>
                  );
                })}
              </ol>
              <p class="verdict">
                Counting the dead coins leaves {less(s.full.endUsd, s.pit.endUsd)} money than the survivors-only test
                and {less(s.full.endUsd, s.today.endUsd)} than starting from today's list.{" "}
                {killer
                  ? "Here the strategy is the killer, not the bias: every version loses more than half, so fixing the bias cannot rescue it."
                  : gapPit < -0.01
                    ? `Here the bias is real: leaving the dead coins out flatters the result by ${pp(-gapPit).replace("+", "")}.`
                    : "Here the bias is small; the dead coins barely move this rule."}
              </p>
            </div>
          </div>

          <div class="controls" aria-label="Change the backtest">
            <Seg label="Coins" value={opts.universeFilter} options={UNIVERSES} onPick={(v) => pick({ universeFilter: v })} />
            <Seg label="Rule" value={opts.strategy} options={STRATEGIES} onPick={(v) => pick({ strategy: v })} />
            <Seg label="How many" value={opts.n} options={NS.map((n) => [n, String(n)] as [number, string])} onPick={(v) => pick({ n: v })}
              disabled={opts.strategy === "index-volume"} />
            <Seg label="A held coin dies" value={opts.deathMode} options={DEATHS} onPick={(v) => pick({ deathMode: v })} />
          </div>

          <p class="rowline small" role="status">
            {pending
              ? engine.ready ? "Running the backtest in your browser." : "Loading 3 MB of price history to run this combination in your browser."
              : err ? `This combination did not run: ${err}`
              : <>
                  {row ? <>Row {row.row} of the strategy grid, declared before any result{agrees ? ", same numbers as the published table." : ". This live run differs from the published table; report it."}</> : "Computed live in your browser."}{" "}
                  Today's-list line: {todayRow ? `row ${todayRow.row}` : "computed live"}, <span class="tag">added after results</span>.
                  {view.key === viewKey(DEFAULT_OPTS) ? " This is the pre-declared default." : <> <button type="button" class="linkish" onClick={() => pick(DEFAULT_OPTS)}>Back to the pre-declared default</button>.</>}
                </>}
          </p>

          <p class="disclaimer">{DISCLAIMER}</p>
          <div class="downloads">
            <a class="btn" href={csvHref} download={csvName}>Download this run (weekly CSV)</a>
            <a class="btn btn-quiet" href="/data/graveyard.csv" download>Download graveyard.csv ({count(d.deadListed)} dead coins)</a>
          </div>

          <div class="featured">
            <h2 class="h-small">Latest deaths in the data</h2>
            <ul>
              {boot.featured.slice(0, 3).map((r) => (
                <li key={r[0]}>
                  <a href={`https://www.coingecko.com/en/coins/${encodeURIComponent(r[0])}`} target="_blank" rel="noopener noreferrer">{r[2]}</a>{" "}
                  <span class="mono">{r[1].toUpperCase()}</span>, delisted, dead on <b>{fmtDate(r[5])}</b>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section class="section findings" aria-labelledby="findings">
          <h2 id="findings">What the whole grid says</h2>
          <p class="lede">
            The graveyard barely changes big-cap and top-volume rules, because coins fall out of the top lists long before CoinGecko delists them.
            The gap grows as the rule reaches down the liquidity ladder, and it is largest when a backtest starts from today's list.
          </p>
          <ul class="callouts">
            {callouts.map((r) => (
              <li key={r.row}>
                <button type="button" onClick={() => show(r)}>
                  <span class="c-row">Row {r.row}{r.added && <span class="tag">added after results</span>}</span>
                  <span class="c-name">{r.universeFilter === "longtail" ? "Long tail" : "All coins"}, {strategyName(r)}{r.survivorSet ? ", today's list" : ""}</span>
                  <span class="c-num num">{pct(r.survivors)} survivors, {pct(r.all)} with dead coins</span>
                  <span class="c-gap num">ending balance {Math.round(Math.abs(r.endRatio) * 100)}% smaller, gap {pp(r.gap)}</span>
                </button>
              </li>
            ))}
          </ul>
          <details class="grid-table">
            <summary>All {boot.grid.length} rows we ran</summary>
            <p class="small">Rows 1 to 40 were declared before any result. Rows 41 to 46 start from today's list and were added after. Pick a row to load it into the chart.</p>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr><th>Row</th><th>Coins</th><th>Rule</th><th>Dead coin</th><th class="num">Survivors</th><th class="num">With dead coins</th><th class="num">Gap</th><th class="num">Dead held</th></tr>
                </thead>
                <tbody>
                  {boot.grid.map((r) => (
                    <tr key={r.row} class={view.row === r.row || view.todayRow === r.row ? "on" : ""}>
                      <td><button type="button" class="linkish" onClick={() => show(r)}>{r.row}</button></td>
                      <td>{r.universeFilter === "longtail" ? "Long tail" : "All"}</td>
                      <td>{strategyName(r)}{r.survivorSet && <> <span class="tag">today's list, added after results</span></>}</td>
                      <td>{r.deathMode === "exit" ? "Sell" : "Zero"}</td>
                      <td class="num mono">{pct(r.survivors)}</td>
                      <td class="num mono">{pct(r.all)}</td>
                      <td class="num mono">{pp(r.gap)}</td>
                      <td class="num mono">{r.deadHeld}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <p class="disclaimer">{DISCLAIMER}</p>
        </section>

        <Graveyard featured={boot.featured} total={d.deadListed}
          counts={{ delisted: d.counts.dead_delisted, statusOnly: d.counts.death_basis.status_only, zombies: d.counts.dead_zombie_listed, noData: d.delistedNoData }}
          held={view.deadEvents} />

        <ReplayPanel engine={engine} onResult={setMine} />

        <Method d={d} />
      </main>

      <footer class="foot">
        <p class="attr">
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">Data provided by Coingecko</a>
          <a href="https://www.geckoterminal.com" target="_blank" rel="noopener noreferrer">On-chain data provided by GeckoTerminal</a>
        </p>
        <p class="small">
          Graveyard is open source under the MIT licence (<a href="https://github.com/Tharun2075/graveyard-solana" target="_blank" rel="noopener noreferrer">Source code</a>). Dataset v{d.version}, {fmtDate(d.window.start)} to {fmtDate(d.window.end)}.
          {engine.ready ? ` Engine loaded in ${(engine.readyMs / 1000).toFixed(1)} s.` : ""}
        </p>
      </footer>
    </>
  );
}
