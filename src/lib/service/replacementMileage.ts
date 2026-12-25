import type { MileageSource, OdometerEntry, ServiceEvent } from '../db/types';
import { calculateDailyMileageRateToBe, DAY, readingsAt } from './dailyMileageRateToBe';

export function suggestMileage(
  entries: OdometerEntry[],
  date: Date,
  now: Date,
): { mileageKm: number; mileageSource: MileageSource } | null {
  if (!(+date <= +now)) return null;
  const points = readingsAt(entries, now);
  const before = points.filter((e) => e.at <= +date).at(-1);
  if (before?.at === +date) return { mileageKm: before.km, mileageSource: 'actual' };
  const after = points.find((e) => e.at > +date);
  if (before && after) {
    if (after.km < before.km) return null;
    const fraction = (+date - before.at) / (after.at - before.at);
    return {
      mileageKm: Math.round(before.km + (after.km - before.km) * fraction),
      mileageSource: 'interpolated',
    };
  }
  const anchor = before ?? after;
  if (!anchor || Math.abs(+date - anchor.at) > 14 * DAY) return null;
  const { dailyRate } = calculateDailyMileageRateToBe(entries, now);
  if (dailyRate === null) return null;
  const km = Math.round(anchor.km + (dailyRate * (+date - anchor.at)) / DAY);
  return km < 0 ? null : { mileageKm: km, mileageSource: 'estimated' };
}

type Anchor = { at: number; km: number };
export type ReplacementReview = {
  lo?: Anchor;
  hi?: Anchor;
  suggested: number | null;
  approximate: boolean;
};

// Only facts constrain a replacement. Do not extrapolate a disputed estimate.
function bounds(entries: OdometerEntry[], at: Date) {
  let lo: Anchor | undefined, hi: Anchor | undefined;
  for (const entry of entries) {
    const time = Date.parse(entry.occurred_at);
    if (time <= +at && (!lo || time > lo.at)) lo = { at: time, km: entry.mileage_km };
    if (time >= +at && (!hi || time < hi.at)) hi = { at: time, km: entry.mileage_km };
  }
  return { lo, hi };
}

export function reviewReplacement(entries: OdometerEntry[], event: ServiceEvent): ReplacementReview | null {
  const at = new Date(event.occurred_at);
  const { lo, hi } = bounds(entries, at);
  if (!(lo && event.mileage_km < lo.km) && !(hi && event.mileage_km > hi.km)) return null;
  const approximate = event.mileage_source === 'estimated' || event.mileage_source === 'interpolated';
  const suggested = approximate && lo && hi && hi.km >= lo.km
    ? Math.round(lo.km + (hi.km - lo.km) * (+at - lo.at) / (hi.at - lo.at || 1))
    : null;
  return { lo, hi, suggested, approximate };
}

export function reviewedEvent(entries: OdometerEntry[], event?: ServiceEvent | null) {
  return event ? { ...event, review: reviewReplacement(entries, event) } : null;
}

export function replacementConflict(entries: OdometerEntry[], at: Date, km: number, locale: 'ru' | 'en') {
  const { lo, hi } = bounds(entries, at);
  if (!(lo && km < lo.km) && !(hi && km > hi.km)) return null;
  const en = locale === 'en';
  const format = new Intl.DateTimeFormat(en ? 'en-GB' : 'ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
  if (lo && hi && lo.at === hi.at)
    return (
      (en ? 'Match the reading or change the date. ' : 'Укажите показание одометра или измените дату. ') +
      lo.km.toLocaleString(en ? 'en-GB' : 'ru-RU') +
      (en ? ' km' : ' км') +
      ' (' +
      format.format(lo.at) +
      ')'
    );
  const limits = [
    lo && '≥ ' + lo.km + (en ? ' km' : ' км') + ' (' + format.format(lo.at) + ')',
    hi && '≤ ' + hi.km + (en ? ' km' : ' км') + ' (' + format.format(hi.at) + ')',
  ];
  return (
    (en ? 'Correct the mileage or date. ' : 'Исправьте пробег или дату. ') +
    limits.filter(Boolean).join(' · ')
  );
}
