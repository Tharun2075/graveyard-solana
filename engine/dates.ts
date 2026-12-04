// UTC day arithmetic. Pure integer math so browser and Node give identical results.
const DAY_MS = 86_400_000;

export function dateToMs(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`bad date "${date}" (want YYYY-MM-DD)`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function msToDate(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

export function dayIndex(start: string, date: string): number {
  return Math.round((dateToMs(date) - dateToMs(start)) / DAY_MS);
}

export function dayToDate(start: string, day: number): string {
  return msToDate(dateToMs(start) + day * DAY_MS);
}

/** Day index of a millisecond timestamp, floored to its UTC day. */
export function msToDay(start: string, ms: number): number {
  return Math.floor((ms - dateToMs(start)) / DAY_MS);
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekday(start: string, day: number): number {
  return new Date(dateToMs(start) + day * DAY_MS).getUTCDay();
}
