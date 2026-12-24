// UTC midnight represents a civil date only. Never add 24h to a zoned instant.
export const DAY_MS = 86400000;
export function civilDay(date: Date, zone = 'Asia/Almaty') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const n = (name: string) => Number(parts.find((p) => p.type === name)?.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'));
}

export function addInterval(start: number, months: number, days: number) {
  const d = new Date(start);
  const m = d.getUTCMonth() + months;
  const y = d.getUTCFullYear();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(last, d.getUTCDate()) + days);
}

export function duration(start: number, end: number) {
  const a = new Date(start),
    b = new Date(end);
  let months = 12 * (b.getUTCFullYear() - a.getUTCFullYear()) + b.getUTCMonth() - a.getUTCMonth();
  if (addInterval(start, months, 0) > end) months--;
  return { months, days: (end - addInterval(start, months, 0)) / DAY_MS };
}
