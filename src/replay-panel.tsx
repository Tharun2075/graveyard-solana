// Wallet replay: read-only. Paste a Solana address or connect a wallet (Wallet Standard, standard:connect only: it
// shares the public address and nothing else); holdings come from Solana RPC through the site's read-only relay /api/rpc, prices
// from the dataset (and /api/token-ohlcv for mints it lacks). No signature, no transaction, ever.
import { useEffect, useRef, useState } from "preact/hooks";
import type { EngineClient } from "./client.ts";
import type { ReplayView } from "./messages.ts";
import { DISCLAIMER } from "./model.ts";
import { count, date as fmtDate, pct, pp, shortAddr, usd } from "./format.ts";
import { bandText } from "./graveyard.tsx";
import { WalletConnect } from "./wallet-connect.tsx";
import { Credit } from "./trust-box.tsx";
import { walletCounts } from "./wallet-counts.ts";

export const SAMPLE_ADDRESS = "2KnennQUxYdHL79LEBzEpJTGUUY45WF1wjNkkWRYvixJ";

const STAGES: Record<string, string> = {
  "token-accounts": "Reading token accounts",
  signatures: "Reading recent transactions",
  transactions: "Reading transaction amounts",
  prices: "Fetching prices",
  backtest: "Running the backtest",
};

/** onResult fires when a replay the visitor asked for finishes (connect, paste, or the replay button); not for the automatic sample. */
export function ReplayPanel({ engine, onResult }: { engine: EngineClient; onResult?: (r: ReplayView) => void }) {
  const [addr, setAddr] = useState("");
  const [res, setRes] = useState<ReplayView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const sec = useRef<HTMLElement>(null);
  const started = useRef(false);

  const run = async (address: string, sample: boolean, auto = false) => {
    setErr(null);
    setBusy(sample ? "Loading the sample wallet" : "Asking the Solana RPC");
    try {
      const r = await engine.replay(address, sample, (stage, done, total) =>
        setBusy(`${STAGES[stage] ?? stage}${total > 1 ? ` (${done} of ${total})` : ""}`));
      setRes(r);
      if (!auto) onResult?.(r);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  // The sample wallet replays by itself once the section comes near the screen.
  useEffect(() => {
    const el = sec.current;
    if (!el || typeof IntersectionObserver !== "function") return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting) && !started.current) { started.current = true; io.disconnect(); void run(SAMPLE_ADDRESS, true, true); }
    }, { rootMargin: "400px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const submit = (ev: Event) => {
    ev.preventDefault();
    const a = addr.trim();
    if (!a) { void run(SAMPLE_ADDRESS, true); return; }
    void run(a, false);
  };

  const bt = res?.backtest ?? null;
  const real = res?.basis === "real-amounts" ? res.real : null;
  const dead = res?.touched.filter((t) => t.dead) ?? [];
  const wc = res ? walletCounts(res) : null;

  return (
    <section id="wallet" class="section" ref={sec}>
      <h2>Replay a wallet</h2>
      <p class="lede">
        Paste any Solana wallet address, or connect your wallet to fill it in. The page reads which coins it ever held from Solana through this site's read-only relay
        (read methods only, no signing), rebuilds its real buys and sells from the token amounts in its own transactions, then values them twice:
        once with only the coins still listed today, once with the dead ones kept.
        Read-only: the page sees only the public address and never asks for a signature.
      </p>
      <form class="replay-form" onSubmit={submit}>
        <label for="addr">Solana address</label>
        <div class="replay-row">
          <input id="addr" class="mono" type="text" inputMode="text" autoComplete="off" spellcheck={false}
            placeholder={`${SAMPLE_ADDRESS} (sample)`} value={addr} onInput={(e) => setAddr((e.target as HTMLInputElement).value)} />
          <button type="submit" class="btn" disabled={busy != null}>Replay this wallet</button>
        </div>
        <p class="small">Leave it empty to replay the sample wallet: an active meme-coin trader, answers cached from the RPC.</p>
      </form>
      <WalletConnect busy={busy != null} onAddress={(a) => { setAddr(a); void run(a, false); }} onDisconnect={() => setAddr("")} />
      <div class="replay-out" aria-live="polite">
        {busy && <p class="progress"><span class="spinner" aria-hidden="true" />{busy}</p>}
        {err && <p class="error"><b>Could not replay that wallet.</b> {err}</p>}
        {res && (
          <div class={busy ? "is-busy" : ""}>
            {res.note && <p class="notice">{res.note}</p>}
            <p class="replay-head">
              <span class="mono">{shortAddr(res.address)}</span>{" "}
              {res.live ? "read live from the Solana RPC just now" : `Sample wallet — cached, not live data (RPC answers fetched on ${fmtDate(res.cachedOn?.slice(0, 10) ?? null)})`}
            </p>
            <dl class="facts">
              <div><dt>Token accounts</dt><dd class="num">{count(res.tokenAccounts)}</dd></div>
              <div><dt>Coins in our data</dt><dd class="num">{count(res.touched.length)}</dd></div>
              <div><dt>Of those, delisted</dt><dd class="num">{count(wc!.delisted)}</dd></div>
              <div><dt>Still listed but zombie</dt><dd class="num">{count(wc!.zombies)}</dd></div>
              <div><dt>Still listed and alive</dt><dd class="num">{count(wc!.alive)}</dd></div>
              <div><dt>Not in our CoinGecko Solana list</dt><dd class="num">{count(res.untracked)}</dd></div>
            </dl>
            {real && (
              <div class="replay-real" data-testid="replay-real">
                <p class="replay-result">
                  <b>Your real amounts.</b> {count(real.buys)} buys and {count(real.sells)} sells in {count(real.coins)} coins, {fmtDate(real.startDate)} to {fmtDate(real.endDate)},
                  each valued at the CoinGecko close of its day. Only the {count(real.survivors.coins)} coins still listed:{" "}
                  <b class="num">{real.survivors.ret === null ? "n/a" : pct(real.survivors.ret)}</b>; with the {count(real.deadCoins)} dead ones kept:{" "}
                  <b class="num">{real.all.ret === null ? "n/a" : pct(real.all.ret)}</b>.{real.gap !== null && <> Gap <b class="num">{pp(real.gap)}</b>{real.gap > 0 ? " (here the dead coins did better than the listed ones, often because they were sold before they died)" : ""}.</>}
                </p>
                <dl class="facts">
                  <div><dt>Bought (all coins)</dt><dd class="num">{usd(real.all.cost)}</dd></div>
                  <div><dt>Sold</dt><dd class="num">{usd(real.all.proceeds)}</dd></div>
                  <div><dt>Still held, value</dt><dd class="num">{usd(real.all.endValue)}</dd></div>
                  <div><dt>Dead coins: bought</dt><dd class="num">{usd(real.all.cost - real.survivors.cost)}</dd></div>
                </dl>
              </div>
            )}
            {bt ? (
              <p class="replay-result" data-testid="replay-equal">
                <b>{real ? "Cross-check, equal weight (not your real amounts)." : "Fallback, equal weight (your real amounts could not be read)."}</b>{" "}
                Equal weight in each coin from the week it first appeared in the wallet, rebalanced weekly, {fmtDate(bt.startDate)} to {fmtDate(bt.endDate)}:
                only the {bt.survivorCoins} still listed ({wc!.zombies} of them zombies, kept in both lines) <b class="num">{pct(bt.survivorsReturn)}</b>; all {bt.coins} with the {bt.coins - bt.survivorCoins} delisted ones kept{" "}
                <b class="num">{pct(bt.allReturn)}</b>. Gap <b class="num">{pp(bt.gap)}</b>.
              </p>
            ) : (
              <p class="replay-result">Too few of this wallet's coins have price history in the window to run a backtest.</p>
            )}
            {dead.length > 0 && (
              <details class="dead-touched">
                <summary>The {dead.length} dead coin{dead.length > 1 ? "s" : ""} this wallet touched</summary>
                <ul>
                  {dead.map((t) => (
                    <li key={t.id}>
                      <a href={`https://www.coingecko.com/en/coins/${encodeURIComponent(t.id)}`} target="_blank" rel="noopener noreferrer">{t.name}</a>{" "}
                      <span class="mono">{t.symbol.toUpperCase()}</span>, {t.status === "inactive" ? "delisted" : "zombie"} on {fmtDate(t.deathDate)}
                      {bandText(t.deathEarliest, t.deathLatest) && <span class="band-inline">plausible death {bandText(t.deathEarliest, t.deathLatest)}</span>}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {res.notes.length > 0 && <ul class="small notes">{res.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
            <p class="disclaimer">{DISCLAIMER}</p>
            <Credit onchain />
          </div>
        )}
      </div>
    </section>
  );
}
