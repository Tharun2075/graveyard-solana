// Hero chart: three equity lines from $10,000 on a log scale. Identity is never colour alone: each line has its own
// dash pattern (solid / dashed / dotted), a legend, a direct end label and a hover read-out.
// The only animation on the page: on first load the lines split from one common line into three (900 ms ease-out).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { scaleLog, scaleUtc } from "d3-scale";
import { line as d3line } from "d3-shape";
import type { ViewResult } from "./model.ts";
import { date as fmtDate, usd, usdShort } from "./format.ts";

export type SeriesKey = "today" | "pit" | "full";
export const SERIES: { key: SeriesKey; name: string; short: string; added?: boolean }[] = [
  { key: "today", name: "A: today's top 200", short: "A: today's top 200", added: true },
  { key: "pit", name: "B: still listed (point in time)", short: "B: still listed" },
  { key: "full", name: "C: full history incl. delisted", short: "C: full history" },
];

export function Swatch({ k }: { k: SeriesKey }) {
  return (
    <svg class={`swatch s-${k}`} width="28" height="10" viewBox="0 0 28 10" aria-hidden="true">
      <line x1="2" y1="5" x2="26" y2="5" />
    </svg>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
let splitDone = false; // the split runs once per page load, never again on control changes

function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function Chart({ view, busy }: { view: ViewResult; busy: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const paths = useRef<Partial<Record<SeriesKey, SVGPathElement | null>>>({});
  const [w, setW] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [split, setSplit] = useState(splitDone || reducedMotion());

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver((es) => { const e = es[0]; if (e) setW(Math.round(e.contentRect.width)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const narrow = w < 520;
  const h = narrow ? 250 : w < 900 ? 320 : 360;
  const m = { top: 14, right: narrow ? 58 : 72, bottom: 26, left: narrow ? 40 : 48 };

  const geo = useMemo(() => {
    const dates = view.dates.map((d) => new Date(`${d}T00:00:00Z`));
    const all = [...view.lines.today, ...view.lines.pit, ...view.lines.full].filter((v) => v > 0);
    const lo = Math.max(0.01, Math.min(...all) * 0.8);
    const hi = Math.max(...all, 10_000) * 1.12;
    const x = scaleUtc().domain([dates[0]!, dates[dates.length - 1]!]).range([m.left, Math.max(m.left + 10, w - m.right)]);
    const y = scaleLog().domain([lo, hi]).range([h - m.bottom, m.top]);
    const yTicks: number[] = [];
    for (let p = Math.ceil(Math.log10(lo)); 10 ** p <= hi; p++) yTicks.push(10 ** p);
    // Phones get half-year ticks (Jan, Jul) with the year on each, so no two labels collide.
    const xTicks = narrow ? x.ticks(12).filter((t) => t.getUTCMonth() % 6 === 0) : x.ticks(8);
    const gen = (vals: number[]) => d3line<number>().x((_, i) => x(dates[i]!)).y((v) => y(Math.max(v, lo)))(vals) ?? "";
    // End labels: value at the last day, pushed apart so they never overlap (min 15 px), with a leader line.
    const ends = SERIES.map((s) => ({ k: s.key, v: view.lines[s.key][view.lines[s.key].length - 1]!, y0: 0, y: 0 }));
    for (const e of ends) { e.y0 = y(Math.max(e.v, lo)); e.y = e.y0; }
    const sorted = [...ends].sort((a, b) => a.y - b.y);
    for (let k = 1; k < sorted.length; k++) if (sorted[k]!.y - sorted[k - 1]!.y < 15) sorted[k]!.y = sorted[k - 1]!.y + 15;
    const over = sorted[sorted.length - 1]!.y - (h - m.bottom);
    if (over > 0) for (const e of sorted) e.y -= over;
    return { dates, x, y, lo, yTicks, xTicks, gen, ends };
  }, [view, w, h]);

  // The split: each line grows out of the geometric mean of the three, in log space, once.
  useEffect(() => {
    if (split || w === 0) return;
    const L = view.lines;
    const base = L.full.map((v, i) => Math.cbrt(Math.max(v, 1e-9) * Math.max(L.pit[i]!, 1e-9) * Math.max(L.today[i]!, 1e-9)));
    const t0 = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const p = Math.min(1, (now - t0) / 900);
      const e = 1 - (1 - p) ** 3;
      for (const s of SERIES) {
        const el = paths.current[s.key];
        if (!el) continue;
        const vals = L[s.key].map((v, i) => Math.exp(Math.log(base[i]!) + e * (Math.log(Math.max(v, 1e-9)) - Math.log(base[i]!))));
        el.setAttribute("d", geo.gen(vals));
      }
      if (p < 1) raf = requestAnimationFrame(frame);
      else { splitDone = true; setSplit(true); }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [w > 0]);

  const onMove = (ev: PointerEvent) => {
    const svg = ev.currentTarget as SVGSVGElement;
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * w;
    const t = geo.x.invert(px).getTime();
    const d = geo.dates;
    let lo = 0, hi = d.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (d[mid]!.getTime() < t) lo = mid; else hi = mid; }
    setHover(Math.abs(d[lo]!.getTime() - t) < Math.abs(d[hi]!.getTime() - t) ? lo : hi);
  };

  const fmtX = (d: Date, k: number) => {
    const mo = d.getUTCMonth();
    return narrow || mo === 0 || k === 0 ? `${MONTHS[mo]} ${d.getUTCFullYear()}` : MONTHS[mo]!;
  };
  const end = view.dates.length - 1;
  const hx = hover != null ? geo.x(geo.dates[hover]!) : 0;
  const label = `Line chart, $10,000 invested on ${fmtDate(view.dates[0] ?? null)}, log scale. Ending balances on ${fmtDate(view.dates[end] ?? null)}: `
    + SERIES.map((s) => `${s.name} ${usd(view.lines[s.key][end]!)}`).join("; ") + ".";

  return (
    <div class={`chart${busy ? " is-busy" : ""}`} ref={wrap}>
      <ul class="legend" aria-hidden="true">
        {SERIES.map((s) => (
          <li key={s.key}><Swatch k={s.key} />{s.name}{s.added && <span class="tag">added after results</span>}</li>
        ))}
      </ul>
      {w > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}
          onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
          <g class="grid">
            {geo.yTicks.map((t) => (
              <g key={t}>
                <line x1={m.left} x2={w - m.right} y1={geo.y(t)} y2={geo.y(t)} />
                <text x={m.left - 8} y={geo.y(t)} dy="0.32em" text-anchor="end">{usdShort(t)}</text>
              </g>
            ))}
          </g>
          <g class="axis-x">
            {geo.xTicks.map((t, k) => (
              <text key={t.getTime()} x={geo.x(t)} y={h - 6} text-anchor={k === 0 && geo.x(t) - m.left < 30 ? "start" : "middle"}>{fmtX(t, k)}</text>
            ))}
          </g>
          {SERIES.map((s) => (
            <path key={s.key} class={`line s-${s.key}`} ref={(el) => { paths.current[s.key] = el; }}
              d={split ? geo.gen(view.lines[s.key]) : ""} />
          ))}
          {split && geo.ends.map((e) => (
            <g key={e.k} class={`end s-${e.k}`}>
              <line class="leader" x1={w - m.right + 2} y1={e.y0} x2={w - m.right + 8} y2={e.y} />
              <text x={w - m.right + 11} y={e.y} dy="0.32em">{usd(e.v)}</text>
            </g>
          ))}
          {hover != null && (
            <g class="cross">
              <line x1={hx} x2={hx} y1={m.top} y2={h - m.bottom} />
              {SERIES.map((s) => (
                <circle key={s.key} class={`dot s-${s.key}`} cx={hx} cy={geo.y(Math.max(view.lines[s.key][hover]!, geo.lo))} r="4" />
              ))}
            </g>
          )}
        </svg>
      )}
      {hover != null && (
        <div class={`tip${hx > w * 0.55 ? " tip-left" : ""}`} style={{ left: `${hx}px` }} role="status">
          <div class="tip-date">{fmtDate(view.dates[hover] ?? null)}</div>
          {SERIES.map((s) => (
            <div class="tip-row" key={s.key}><Swatch k={s.key} /><span>{s.short}</span><b>{usd(view.lines[s.key][hover]!)}</b></div>
          ))}
        </div>
      )}
    </div>
  );
}
