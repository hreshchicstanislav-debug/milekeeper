import { expect, it } from 'vitest';
import type { OdometerEntry, ServiceEvent, ServiceItem } from '../../db/types';
import { plan, defaults, type Receipt } from '../../notifications/plan';
import { calcServiceStatus } from '../calcServiceStatus';
import { reviewReplacement } from '../replacementMileage';

const at = (day: number, time = '12:00') =>
  new Date(`2026-12-${String(day).padStart(2, '0')}T${time}:00+05:00`);
const point = (day: number, mileage_km: number): OdometerEntry => ({
  id: String(day), user_id: 'u', note: null, created_at: '', occurred_at: at(day).toISOString(), mileage_km,
});
const item: ServiceItem = {
  ...point(1, 0), id: 'i', is_active: true, title: 'Belt', measurement_mode: 'km',
  interval_days: null, interval_km: 60000, notify_before_km: 500, notify_before_days: 10,
};
const belt: ServiceEvent = { ...point(23, 250180), service_item_id: 'i', mileage_source: 'estimated' };
const old = { ...belt, ...point(1, 0) };
const rows = [point(22, 250000), point(24, 250100)];

it.each(['reading', 'late'])('uses latest outcome and local time for %s', stage => {
  const schedule = (now: Date, history: Receipt[], days = 7, send_at = '10:00') =>
    plan({ ...defaults, repeat_days: days, overdue_days: days, send_at }, now, [point(stage === "late" ? 2 : 1, 250100)],
      stage === "late" ? [item] : [], [old], history).filter(n => n.stage === stage);
  const first = { ...schedule(at(8), [])[0], state: 'unknown', updated_at: at(8).toISOString() };
  expect(schedule(at(15,'09:59'), [first])).toEqual([]);
  expect(schedule(at(15,'10:00'), [first])).toMatchObject([{ slot: '2026-12-15' }]);
  expect(schedule(at(14), [first], 6)).toHaveLength(1);
  expect(schedule(at(15), [first], 8)).toHaveLength(0);
  expect(schedule(at(16,'00:04'), [first], 7, '23:59')).toMatchObject([{ slot: '2026-12-15' }]);
  expect(schedule(at(31), [first])).toHaveLength(1);
  for (const state of ['sent', 'unknown']) {
    const next = { ...first, slot: '2026-12-15', state, updated_at: at(16).toISOString() };
    expect(schedule(at(22), [first, next])).toEqual([]);
    expect(schedule(at(23), [next, first])).toMatchObject([{ slot: '2026-12-23' }]);
  }
});
it.each([0, 1, 100])('interpolates by elapsed time for a gain of %i', gain => {
  const review = reviewReplacement([rows[0], point(24, 250000 + gain)], belt);
  expect(review?.suggested).toBe(250000 + Math.round(gain / 2));
});
it('checks both bounds, no extrapolation and no automatic manual correction', () => {
  expect(reviewReplacement(rows, { ...belt, mileage_km: 249999 })?.suggested).toBe(250050);
  expect(reviewReplacement([rows[1]], belt)?.suggested).toBeNull();
  expect(reviewReplacement(rows, { ...belt, mileage_source: 'manual' })?.suggested).toBeNull();
  expect(reviewReplacement(rows, { ...belt, mileage_km: 250100 })).toBeNull();
  expect(reviewReplacement(rows, { ...belt, mileage_source: 'interpolated' })?.suggested).toBe(250050);
});
it('keeps calendar independent until correction', () => {
  const input = { serviceItem: item, latestOdometerMileageKm: 250100, latestOdometerAt: rows[1].occurred_at,
    lastEvent: belt, now: at(25), estimatedKm: 320000, dailyKmRate: 60, timeZone: defaults.zone };
  expect(calcServiceStatus(input)).toMatchObject({ remainingKm: null, needsReading: false, status: 'UNKNOWN' });
  expect(calcServiceStatus({ ...input, serviceItem: {...item, interval_days: 1} }))
    .toMatchObject({ remainingKm: null, status: 'OVERDUE', limitingFactor: 'time' });
  const corrected = { ...belt, mileage_km: 250050, mileage_source: 'interpolated' as const };
  expect(calcServiceStatus({ ...input, estimatedKm: 250100, lastEvent: corrected }))
    .toMatchObject({ remainingKm: 59950, approximateLimit: true, primary: { dueValue: 310050 } });
});
it('matches a legacy mileage key after correction without hiding a new stage', () => {
  const first = plan(defaults, at(24), [point(24, 310000)], [item], [belt], [])[0];
  expect(first.stage).toBe('soon');
  const receipt = { ...first, state: 'unknown', updated_at: at(24).toISOString() };
  const fixed = { ...belt, mileage_km: 250050 };
  expect(plan(defaults, at(25), [point(24, 310000)], [item], [fixed], [receipt])).toEqual([]);
  expect(plan(defaults, at(25), [point(24, 310050)], [item], [fixed], [receipt])[0].stage).toBe('due');
});

it('keeps the calendar deadline and suppresses an invalid distance on the same item', () => {
  const mixed = { ...item, interval_days: 1, interval_km: 10 };
  expect(plan(defaults, at(25), rows, [item], [belt], [])).toEqual([]);
  const due = plan(defaults, at(24), rows, [mixed], [belt], [])[0];
  expect(due.stage).toBe('due');
  expect(due.text).not.toContain('км');
  expect(plan(defaults, at(25), rows, [mixed], [belt], [
    { ...due, state: 'unknown', updated_at: at(24).toISOString() },
  ])[0].stage).toBe('late');
});

it('never repeats an ambiguous one-shot warning after weeks', () => {
  const early = { ...item, notify_before_km: 1000 };
  const event = { ...belt, ...point(1, 190500) };
  const data = [point(2, 250000)];
  const planned = (date: Date, journal: Receipt[]) =>
    plan({ ...defaults, mileage_days: 60 }, date, data, [early], [event], journal);
  const first = planned(at(8), [])[0];
  expect(first.stage).toBe('soon');
  expect(planned(at(31), [{ ...first, state: 'unknown', updated_at: at(8).toISOString() }])).toEqual([]);
});
