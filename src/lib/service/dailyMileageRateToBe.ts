import type { OdometerEntry } from '@/lib/db/types';

export type DailyRateInsufficientReason = 'insufficient_data' | 'insufficient_days' | 'non_positive_total_km';

export interface DailyMileageRateResult {
  dailyRate: number | null; // avgKmPerDay
  isFallback: boolean;
  firstDay: string | null; // YYYY-MM-DD (local)
  lastDay: string | null; // YYYY-MM-DD (local)
  daysSpan: number | null;
  confidence: 'high' | 'medium' | 'low';
  stale: boolean;
  reason?: DailyRateInsufficientReason;
}

type DayKey = string; // YYYY-MM-DD in local time

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Convert Date to local day key YYYY-MM-DD (local timezone). */
export function toLocalDayKey(d: Date): DayKey {
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  return `${y}-${m}-${day}`;
}

/** Parse a local day key (YYYY-MM-DD) into a Date at local midnight. */
export function fromLocalDayKey(dayKey: DayKey): Date {
  const [y, m, d] = dayKey.split('-').map((x) => parseInt(x, 10));
  return new Date(y, (m ?? 1) - 1, d ?? 1, 0, 0, 0, 0);
}

export const DAY = 86_400_000;

export function readingsAt(entries: OdometerEntry[], now: Date) {
  return entries
    .map((e) => ({ at: Date.parse(e.occurred_at), km: e.mileage_km }))
    .filter((e) => e.at <= +now && Number.isSafeInteger(e.km) && e.km >= 0)
    .sort((a, b) => a.at - b.at || a.km - b.km);
}

// Anchor the window to the last observation, so waiting does not change the pace.
export function calculateDailyMileageRateToBe(entries: OdometerEntry[], now: Date): DailyMileageRateResult {
  const all = readingsAt(entries, now);
  const last = all.at(-1);
  const empty: DailyMileageRateResult = {
    dailyRate: null,
    daysSpan: null,
    isFallback: false,
    firstDay: null,
    lastDay: null,
    reason: 'insufficient_data',
    confidence: 'low',
    stale: false,
  };
  if (!last) return empty;
  const age = (+now - last.at) / DAY;
  empty.stale = age > 14;
  const year = all.filter((e) => last.at - e.at <= 365 * DAY);
  const recent = year.filter((e) => last.at - e.at <= 30 * DAY);
  const isFallback = last.at - recent[0].at < DAY;
  // Sparse histories need just one earlier anchor, not a switch to a year-long mean.
  const anchor = year.filter((e) => last.at - e.at >= DAY).at(-1);
  const sample = isFallback && anchor ? [anchor, ...recent] : recent;
  const first = sample[0];
  const span = (last.at - first.at) / DAY;
  if (span < 1 || age > 60) return empty;
  let gap = 0;
  for (let i = 1; i < sample.length; i++) {
    const delta = sample[i].km - sample[i - 1].km;
    const days = (sample[i].at - sample[i - 1].at) / DAY;
    if (delta < 0 || delta > Math.max(1, days * 4800)) return empty;
    gap = Math.max(gap, days);
  }
  return {
    dailyRate: (last.km - first.km) / span,
    daysSpan: span,
    isFallback,
    firstDay: toLocalDayKey(new Date(first.at)),
    lastDay: toLocalDayKey(new Date(last.at)),
    stale: empty.stale,
    confidence:
      age > 7 || span < 7 || gap > 21 || sample.length < 3
        ? 'low'
        : age <= 3 && span >= 21 && gap <= 10 && sample.length >= 6
          ? 'high'
          : 'medium',
  };
}
