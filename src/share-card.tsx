// One-click share card: a 1200x630 PNG of the run on screen (lead numbers, the wallet replay if one ran, the site URL and
// the CoinGecko credit). Drawn on a canvas with the BRAND.lock colours read from the page's CSS variables; no new deps.
import { useState } from "preact/hooks";
import type { ReplayView } from "./messages.ts";
import type { ViewResult } from "./model.ts";
import { cutWords, moneyGap } from "./model.ts";
import { pct, shortAddr, usd } from "./format.ts";

export const SITE_URL = "graveyard-solana.pages.dev";
export const CARD_CREDIT = "Data provided by CoinGecko";
export const CARD_W = 1200;
export const CARD_H = 630;

export interface CardText {
  kicker: string;
  headline: string;
  survivors: string;
  all: string;
  wallet: string | null;
  url: string;
  credit: string;
}

/** Every word on the card, from the same numbers the page shows. */
export function cardText(view: ViewResult, runLabel: string, mine: ReplayView | null): CardText {
  const g = moneyGap(view.summary.pit.ret, view.summary.full.ret);
  let wallet: string | null = null;
  if (mine) {
    const real = mine.basis === "real-amounts" && mine.real && mine.real.survivors.ret !== null && mine.real.all.ret !== null ? mine.real : null;
    const who = mine.live ? `Wallet ${shortAddr(mine.address)}` : "Sample wallet (cached)";
    if (real) wallet = `${who}, real trades: still-listed only ${pct(real.survivors.ret!)}, with dead coins ${pct(real.all.ret!)}`;
    else if (mine.backtest) {
      const w = moneyGap(mine.backtest.survivorsReturn, mine.backtest.allReturn);
      wallet = `${who}: survivors only ${usd(w.survivorsUsd)}, with dead coins ${usd(w.allUsd)} (${cutWords(w.cut)})`;
    }
  }
  return {
    kicker: `$10,000 in ${runLabel}`,
    headline: `Leave the dead coins out: ${usd(g.survivorsUsd)}. Keep them: ${usd(g.allUsd)}.`,
    survivors: `Still-listed coins only  ${usd(g.survivorsUsd)}  (${pct(view.summary.pit.ret)})`,
    all: `With the dead coins kept  ${usd(g.allUsd)}  (${pct(view.summary.full.ret)}, ${cutWords(g.cut)})`,
    wallet,
    url: SITE_URL,
    credit: CARD_CREDIT,
  };
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Greedy word wrap to a pixel width. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(" ")) {
    const t = line ? `${line} ${w}` : w;
    if (line && ctx.measureText(t).width > width) { out.push(line); line = w; } else line = t;
  }
  if (line) out.push(line);
  return out;
}

export function drawCard(t: CardText): HTMLCanvasElement | null {
  const c = document.createElement("canvas");
  c.width = CARD_W; c.height = CARD_H;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const sans = cssVar("--sans") || "system-ui, sans-serif";
  const mono = cssVar("--mono") || "ui-monospace, monospace";
  const col = { bg: cssVar("--surface"), ink: cssVar("--ink"), muted: cssVar("--muted"), accent: cssVar("--accent"), line: cssVar("--line"), tint: cssVar("--tint") };
  const X = 64, W = CARD_W - 2 * X;
  ctx.fillStyle = col.bg; ctx.fillRect(0, 0, CARD_W, CARD_H);
  ctx.fillStyle = col.accent; ctx.fillRect(0, 0, CARD_W, 10);
  ctx.textBaseline = "top";
  let y = 54;
  ctx.fillStyle = col.accent; ctx.font = `600 22px ${sans}`;
  ctx.fillText("GRAVEYARD · Solana backtests with the dead coins kept", X, y); y += 48;
  ctx.fillStyle = col.muted; ctx.font = `400 26px ${sans}`;
  for (const l of wrap(ctx, t.kicker, W).slice(0, 2)) { ctx.fillText(l, X, y); y += 34; }
  y += 10;
  ctx.fillStyle = col.ink; ctx.font = `700 46px ${sans}`;
  for (const l of wrap(ctx, t.headline, W).slice(0, 2)) { ctx.fillText(l, X, y); y += 58; }
  y += 14;
  ctx.fillStyle = col.tint; ctx.fillRect(X - 16, y - 12, W + 32, t.wallet ? 150 : 104);
  ctx.font = `500 26px ${mono}`;
  ctx.fillStyle = col.muted; ctx.fillText(t.survivors, X, y); y += 44;
  ctx.fillStyle = col.accent; ctx.fillText(t.all, X, y); y += 44;
  if (t.wallet) { ctx.fillStyle = col.ink; ctx.font = `500 22px ${sans}`; ctx.fillText(wrap(ctx, t.wallet, W)[0]!, X, y); }
  ctx.strokeStyle = col.line; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(X, CARD_H - 84); ctx.lineTo(CARD_W - X, CARD_H - 84); ctx.stroke();
  ctx.font = `600 26px ${sans}`; ctx.fillStyle = col.ink; ctx.fillText(t.url, X, CARD_H - 62);
  ctx.font = `400 22px ${sans}`; ctx.fillStyle = col.muted;
  ctx.fillText(t.credit, CARD_W - X - ctx.measureText(t.credit).width, CARD_H - 58);
  return c;
}

export function ShareCardButton({ view, runLabel, mine, fileName }: { view: ViewResult; runLabel: string; mine: ReplayView | null; fileName: string }) {
  const [msg, setMsg] = useState<string | null>(null);
  const make = () => {
    const c = drawCard(cardText(view, runLabel, mine));
    if (!c) { setMsg("This browser cannot draw the card."); return; }
    c.toBlob((blob) => {
      if (!blob) { setMsg("This browser cannot draw the card."); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = fileName;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setMsg("Share card saved as a PNG.");
    }, "image/png");
  };
  return (
    <>
      <button type="button" class="btn" onClick={make} data-testid="share-card">Download share card (PNG)</button>
      {msg && <span class="share-msg" role="status">{msg}</span>}
    </>
  );
}
