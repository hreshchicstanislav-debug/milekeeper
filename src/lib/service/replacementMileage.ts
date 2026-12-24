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
