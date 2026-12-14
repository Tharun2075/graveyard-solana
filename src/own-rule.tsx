// "Try your own rule": the trader picks every input, the engine runs it in the worker (data loads only when the panel opens).
// Same-as-grid inputs name their pre-declared row; anything else is labelled "your rule, not pre-declared".
import { useState } from "preact/hooks";
import type { EngineClient } from "./client.ts";
import { BAND_SKIP, BASKET_MAX, COST_BPS, DEFAULT_CUSTOM, DISCLAIMER, gridRowFor } from "./model.ts";
import type { CustomOpts, CustomResult, GridRow } from "./model.ts";
import { date as fmtDate, pct, usd } from "./format.ts";

const RULES: [CustomOpts["strategy"], string][] = [
  ["index-volume", "Whole weekly top 200 by volume"], ["top-volume", "Top N by volume"],
  ["top-mcap", "Top N by market cap"], ["band-volume", "Volume ranks, skip the top"],
];
/** Sample basket: two coins still listed (by mint and by symbol) and one that died, bought later. */
export const SAMPLE_BASKET = [
  "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  "JUP",
  "oxynABVJXUEc9PLNx4m1XVdiFtRhStzRXG1G6qosni1, 2025-10-06",
].join("\n");
const EVERY: [number, string][] = [[1, "Every week"], [2, "Every 2 weeks"], [4, "Every 4 weeks"]];

const clampInt = (v: string, lo: number, hi: number, dflt: number) => {
  const x = Math.round(Number(v));
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : dflt;
};

export function OwnRule({ engine, grid, start, end }: { engine: EngineClient; grid: GridRow[]; start: string; end: string }) {
  const [o, setO] = useState<CustomOpts>(DEFAULT_CUSTOM);
  const [res, setRes] = useState<CustomResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const set = (p: Partial<CustomOpts>) => setO((x) => ({ ...x, ...p }));
  const [family, setFamily] = useState<"rank" | "basket">("rank");
  const [basketText, setBasketText] = useState("");
  const isBasket = family === "basket";
  const current = (): CustomOpts => ({ ...o, basket: isBasket ? basketText : "" });

  const run = (opts: CustomOpts) => {
    setBusy(true); setErr(null);
    engine.custom(opts).then((r) => { setRes(r); setBusy(false); }, (e: Error) => { setErr(e.message); setBusy(false); });
  };
  const onToggle = (ev: Event) => {
    if ((ev.currentTarget as HTMLDetailsElement).open && !opened) { setOpened(true); run(current()); }
  };
  const submit = (ev: Event) => {
    ev.preventDefault();
    if (isBasket && !basketText.trim()) { setErr("paste at least one coin, or press \"Fill a sample basket\""); return; }
    run(current());
  };

  const row = res ? gridRowFor(grid, res.opts) : null;
  const ratio = res && Number.isFinite(res.cut) ? res.cut : null;
  const index = o.strategy === "index-volume";

  return (
    <section id="own-rule" class="section">
      <details class="own-rule" onToggle={onToggle}>
        <summary><h2>Try your own rule</h2></summary>
        <p class="lede">
          Pick the coins, how deep down the volume list to buy, how often, the trading cost, the dates and what happens when a held coin dies.
          The same engine runs your rule twice in your browser: once on the still-listed coins only, once with the dead coins kept.
        </p>
        <form class="own-form" onSubmit={submit}>
          <fieldset class="own-family">
            <legend>Rule family</legend>
            <label class="radio"><input type="radio" name="family" checked={!isBasket} onChange={() => setFamily("rank")} /> Buy by weekly rank</label>
            <label class="radio"><input type="radio" name="family" checked={isBasket} onChange={() => setFamily("basket")} /> Your own basket</label>
          </fieldset>
          {isBasket && (
            <label class="own-basket">Your coins: one token mint, CoinGecko coin id or symbol per line, then an optional entry date (YYYY-MM-DD). Up to {BASKET_MAX} coins.
              <textarea rows={5} spellcheck={false} placeholder={SAMPLE_BASKET} value={basketText}
                onInput={(e) => setBasketText((e.currentTarget as HTMLTextAreaElement).value)} />
              <span class="small">Equal weight, rebalanced on the buy day. A coin joins at the first buy day on or after its entry date. The still-listed run drops the coins that died; the full run keeps them until death.</span>
            </label>
          )}
          <label>Coins
            <select value={o.universeFilter} disabled={isBasket} onChange={(e) => set({ universeFilter: (e.currentTarget as HTMLSelectElement).value as CustomOpts["universeFilter"] })}>
              <option value="longtail">Long tail</option><option value="all">All Solana coins</option>
            </select>
          </label>
          <label>Rank band
            <select value={o.strategy} disabled={isBasket} onChange={(e) => set({ strategy: (e.currentTarget as HTMLSelectElement).value as CustomOpts["strategy"] })}>
              {RULES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label>How many coins (N)
            <input type="number" min={1} max={200} value={index ? 200 : o.n} disabled={index || isBasket}
              onChange={(e) => set({ n: clampInt((e.currentTarget as HTMLInputElement).value, 1, 200, 20) })} />
          </label>
          <label>Skip the top (ranks)
            <input type="number" min={0} max={190} value={o.skip} disabled={isBasket || o.strategy !== "band-volume"}
              onChange={(e) => set({ skip: clampInt((e.currentTarget as HTMLInputElement).value, 0, 190, BAND_SKIP) })} />
          </label>
          <label>Buy day
            <select value={o.everyWeeks} onChange={(e) => set({ everyWeeks: Number((e.currentTarget as HTMLSelectElement).value) })}>
              {EVERY.map(([v, l]) => <option key={v} value={v}>{l}, Monday</option>)}
            </select>
          </label>
          <label>Trading cost per side (basis points)
            <input type="number" min={0} max={500} value={o.costBps}
              onChange={(e) => set({ costBps: clampInt((e.currentTarget as HTMLInputElement).value, 0, 500, COST_BPS) })} />
          </label>
          <label>Start date
            <input type="date" min={start} max={end} value={o.startDate || start}
              onChange={(e) => { const v = (e.currentTarget as HTMLInputElement).value; set({ startDate: v && v !== start ? v : "" }); }} />
          </label>
          <label>End date
            <input type="date" min={start} max={end} value={o.endDate || end}
              onChange={(e) => { const v = (e.currentTarget as HTMLInputElement).value; set({ endDate: v && v !== end ? v : "" }); }} />
          </label>
          <label>A held coin dies
            <select value={o.deathMode} onChange={(e) => set({ deathMode: (e.currentTarget as HTMLSelectElement).value as CustomOpts["deathMode"] })}>
              <option value="exit">Sell at death price</option><option value="zero">Write down to zero</option>
            </select>
          </label>
          <div class="own-actions">
            <button type="submit" class="btn" disabled={busy}>Run my rule</button>
            {isBasket && <button type="button" class="btn btn-quiet" disabled={busy} onClick={() => setBasketText(SAMPLE_BASKET)}>Fill a sample basket</button>}
            <button type="button" class="btn btn-quiet" disabled={busy} onClick={() => { setO(DEFAULT_CUSTOM); setFamily("rank"); run(DEFAULT_CUSTOM); }}>Reset to row 39</button>
          </div>
        </form>

        <div class="replay-out" aria-live="polite">
          {busy && <p class="progress"><span class="spinner" aria-hidden="true" />{engine.ready ? "Running your rule in your browser." : "Loading 3 MB of price history, then running your rule."}</p>}
          {err && <p class="error"><b>Your rule did not run.</b> {err}</p>}
          {res && (
            <div class={busy ? "is-busy" : ""}>
              <p class="replay-head">
                {res.basket
                  ? <span class="tag">your basket, not pre-declared</span>
                  : row
                  ? <>Same inputs as <b>pre-declared row {row.row}</b> of the strategy grid.</>
                  : <span class="tag">your rule, not pre-declared</span>}{" "}
                {fmtDate(res.startDate)} to {fmtDate(res.endDate)}.
              </p>
              <dl class="facts own-facts">
                <div><dt>$10,000, still-listed coins only</dt><dd class="num">{usd(res.survivorsUsd)}</dd><dd class="small num">{pct(res.survivors)}</dd></div>
                <div><dt>$10,000, dead coins kept</dt><dd class="num">{usd(res.allUsd)}</dd><dd class="small num">{pct(res.all)}</dd></div>
                <div><dt>Ending balance ratio</dt><dd class="num">{ratio == null ? "n/a" : pct(ratio)}</dd>
                  <dd class="small">{ratio == null ? "survivors end at $0" : ratio < 0 ? "less money with the dead coins" : "the dead coins do not cost money here"}</dd></div>
                <div><dt>Dead coins held</dt><dd class="num">{res.deadHeld}</dd></div>
              </dl>
              {res.basket && (
                <ul class="basket-matches small">
                  {res.basket.map((b, k) => (
                    <li key={k}>
                      <code>{b.key.length > 14 ? `${b.key.slice(0, 6)}…${b.key.slice(-4)}` : b.key}</code>{" "}
                      {b.coin
                        ? <>= {b.coin.symbol.toUpperCase()} ({b.coin.id}){b.coin.dead ? ", dead: only in the full run" : ""}{b.from ? `, from ${fmtDate(b.from)}` : ""}</>
                        : <b>not found in the data, left out</b>}
                    </li>
                  ))}
                  {res.basketErrors?.map((m, k) => <li key={`e${k}`}><b>skipped</b> {m}</li>)}
                  <li>A symbol matches the first coin with that symbol; paste the mint to be exact.</li>
                </ul>
              )}
            </div>
          )}
          <p class="disclaimer">{DISCLAIMER}</p>
        </div>
      </details>
    </section>
  );
}
