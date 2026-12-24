import type { MileageSource, OdometerEntry } from '../db/types';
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

export function replacementConflict(entries: OdometerEntry[], at: Date, km: number, locale: 'ru' | 'en') {
  const points = entries
    .map((e) => ({ at: Date.parse(e.occurred_at), km: e.mileage_km }))
    .sort((a, b) => a.at - b.at);
  const lo = points.filter((p) => p.at <= +at).at(-1);
  const hi = points.find((p) => p.at >= +at);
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
