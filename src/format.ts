const int = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** $10,000 / $245 / $56 / $4.87 / $0.31 */
export function usd(x: number): string {
  if (!Number.isFinite(x)) return "n/a";
  if (Math.abs(x) >= 10) return "$" + int.format(Math.round(x));
  return "$" + x.toFixed(2);
}

/** Axis ticks: $10k, $1k, $100, $10, $1 */
export function usdShort(x: number): string {
  if (x >= 1000) return `$${int.format(x / 1000)}k`;
  if (x >= 1) return `$${int.format(x)}`;
  return `$${x}`;
}

/** Fraction -> "-99.44%" (minus sign, 2 decimals). */
export function pct(x: number, digits = 2): string {
  const s = (Math.abs(x) * 100).toFixed(digits);
  return (x < 0 && Number(s) !== 0 ? "−" : x > 0 ? "+" : "") + s + "%";
}

/** Fraction difference -> "+1.97 pp". */
export function pp(x: number): string {
  const s = (Math.abs(x) * 100).toFixed(2);
  return (x < 0 && Number(s) !== 0 ? "−" : "+") + s + " pp";
}

/** Coin price: 6 significant digits, no exponent. */
export function price(x: number | null): string {
  if (x == null || !Number.isFinite(x)) return "n/a";
  if (x === 0) return "$0";
  if (x >= 1) return "$" + x.toLocaleString("en-US", { maximumSignificantDigits: 6 });
  const digits = Math.min(12, Math.max(2, -Math.floor(Math.log10(x)) + 3));
  return "$" + x.toFixed(digits).replace(/0+$/, "");
}

export function count(x: number): string {
  return int.format(x);
}

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** 2026-11-29 -> 29 Nov 2026 */
export function date(d: string | null): string {
  if (!d) return "n/a";
  const [y, m, day] = d.split("-");
  return `${Number(day)} ${months[Number(m) - 1]} ${y}`;
}

export function shortAddr(a: string): string {
  return a.length > 12 ? `${a.slice(0, 5)}…${a.slice(-4)}` : a;
}
