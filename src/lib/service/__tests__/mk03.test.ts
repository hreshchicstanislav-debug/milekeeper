import { it, expect } from 'vitest';
import type { OdometerEntry, ServiceItem, ServiceEvent } from '../../db/types';
import { defaults, plan } from '../../notifications/plan';
import { computeEstimatedOdometer } from '../estimatedOdometer';
import { suggestMileage, replacementConflict } from '../replacementMileage';
import { calcServiceStatus } from '../calcServiceStatus';
import { buildServiceItemStatusVM } from '../serviceItemStatusVM';
import { DAY, calculateDailyMileageRateToBe } from '../dailyMileageRateToBe';
import { recoveryPath } from '../../auth/recoveryPath';

const at = (day: number, time = '12:00') =>
  new Date('2026-12-' + String(day).padStart(2, '0') + 'T' + time + ':00+05:00');
const point = (day: number, mileage_km: number, time?: string): OdometerEntry => ({
  id: String(day),
  user_id: 'u',
  created_at: '',
  note: null,
  occurred_at: at(day, time).toISOString(),
  mileage_km,
});
const item: ServiceItem = {
  ...point(1, 0),
  id: 'i',
  title: 'Belt',
  measurement_mode: 'km',
  interval_km: 60000,
  interval_days: null,
  notify_before_days: 1,
  notify_before_km: 60,
  is_active: true,
};
const event: ServiceEvent = { ...point(24, 250180), service_item_id: 'i', mileage_source: 'estimated' };
const rows = [point(11, 249400), point(21, 250000)];
function status(lastEvent = event, actual = rows[1], estimatedKm = 250180) {
  const input = {
    serviceItem: item,
    latestOdometerMileageKm: actual.mileage_km,
    latestOdometerAt: actual.occurred_at,
    lastEvent,
    estimatedKm,
    now: at(24),
    dailyKmRate: 60,
    timeZone: defaults.zone,
  };
  return calcServiceStatus(input);
}
it('bases remaining distance on a valid post-replacement estimate', () => {
  expect(suggestMileage(rows, at(24), at(24))?.mileageKm).toBe(250180);
  const result = status();
  expect(result.remainingKm).toBe(60000);
  expect(result.remainingDays).toBe(1000);
  expect(buildServiceItemStatusVM(item, result, { ...item, dailyKmRate: 60 }).remainingRatio).toBe(1);
  expect(result.why).toContain('≈');
  expect(status(event, rows[1], 250000).remainingKm).toBeNull();
});
it('interpolates back and retains 59820', () => {
  const points = [point(14, 249400), point(24, 250000)];
  expect(suggestMileage(points, at(21), at(24))?.mileageKm).toBe(249820);
  expect(
    status({ ...event, ...point(21, 249820), mileage_source: 'interpolated' }, points[1], 250000).remainingKm,
  ).toBe(59820);
});
it.each(['estimated', 'interpolated'] as const)(
  'flags %s threshold even when crossed by a reading',
  (mileage_source) => {
    const s = status({ ...event, mileage_source }, point(24, 310181), 310181);
    expect(s.status).toBe('OVERDUE');
    expect(s.why).toContain('≈');
  },
);
it('two minutes across midnight', () => {
  expect(
    computeEstimatedOdometer(point(23, 250000, '23:59'), 60, at(24, '00:01'), defaults.zone).estimatedKm,
  ).toBe(250000);
});
it('365 forecasts with shifted observation times at 72 km/day', () => {
  const start = +at(1);
  const history: OdometerEntry[] = [];
  for (let d = 0; d < 365; d++) {
    const hours = d % 5;
    const now = new Date(start + d * DAY + hours * 3600000);
    history.push({ ...point(1, 250000 + d * 72 + hours * 3), occurred_at: now.toISOString() });
    const later = new Date(+now + 9 * 3600000);
    const rate = calculateDailyMileageRateToBe(history, later).dailyRate ?? 72;
    expect(computeEstimatedOdometer(history[d], rate, later, defaults.zone).estimatedKm).toBe(
      history[d].mileage_km + 27,
    );
  }
});
const calendar = { ...item, interval_km: null, interval_days: 1, measurement_mode: 'calendar' as const };
const yesterday = { ...event, ...point(23, 250000) };
const due = (now: Date, send_at = '10:00') =>
  plan({ ...defaults, send_at }, now, [], [calendar], [yesterday], []);
it.each(['failed', 'unknown', 'sending', 'retry', 'cancelled'])('due %s does not hide late', (state) => {
  const receipt = { ...due(at(24))[0], state, attempts: 4, updated_at: at(24).toISOString() };
  expect(plan(defaults, at(25), [], [calendar], [yesterday], [receipt]).map((n) => n.stage)).toEqual([
    'late',
  ]);
});
it.each(['23:55', '23:56', '23:59'])('retains previous date for %s', (time) => {
  expect(due(at(24, '23:54'), time)).toHaveLength(0);
  expect(due(at(25, '00:05'), time)).toMatchObject([{ stage: 'due', slot: '2026-12-24' }]);
  expect(due(at(25, '00:00'), time)).toMatchObject([{ stage: 'due', slot: '2026-12-24' }]);
});
it('00:00 and 10:00 belong to today', () => {
  expect(due(at(24, '00:00'), '00:00')[0].stage).toBe('due');
  expect(due(at(24, '09:59'))).toHaveLength(0);
  expect(due(at(24, '10:05'))[0].stage).toBe('due');
});
const belt = { ...event, ...point(10, 190180) };
const soon = plan(defaults, at(23), rows, [item], [belt], [])[0];
const receipt = { ...soon, state: 'sent', updated_at: at(23).toISOString() };
it('requests a single verification after soon, with due enabled', () => {
  expect(soon.stage).toBe('soon');
  const check = plan({ ...defaults, warn: false }, at(24), rows, [item], [belt], [receipt]);
  expect(check.map((n) => n.stage)).toEqual(['verify']);
  expect(
    plan(
      defaults,
      at(25),
      rows,
      [item],
      [belt],
      [receipt, { ...check[0], state: 'sent', updated_at: at(24).toISOString() }],
    ),
  ).toEqual([]);
  expect(plan({ ...defaults, due: false }, at(24), rows, [item], [belt], [])).toEqual([]);
  expect(plan(defaults, at(24), [...rows, point(24, 250180)], [item], [belt], [receipt])[0].stage).toBe(
    'due',
  );
  expect(plan(defaults, at(24), [...rows, point(24, 250001)], [item], [belt], [receipt])).toEqual([]);
  expect(plan(defaults, at(24), rows, [item], [belt, event], [receipt])).toEqual([]);
});
it('tries exhausted transient errors tomorrow, never retries ambiguous soon', () => {
  const settings = { ...defaults, notify_before_days: 10 };
  const part = { ...item, notify_before_days: 10 };
  const failed = {
    ...receipt,
    state: 'failed',
    attempts: 4,
    updated_at: at(22).toISOString(),
    slot: '2026-12-22',
    retry_at: at(22, '13:00').toISOString(),
  };
  expect(plan(settings, at(23), rows, [part], [belt], [failed])[0]?.slot).toBe('2026-12-23');
  for (const state of ['unknown', 'sending', 'failed'])
    expect(plan(settings, at(23), rows, [part], [belt], [{ ...failed, state, retry_at: null }])).toEqual([]);
});
it('allows only local reminder destinations', () => {
  expect(recoveryPath('/en/?mileage=1', 'ru')).toBe('/en/?mileage=1');
  expect(recoveryPath('/en/items/abc', 'ru')).toBe('/en/items/abc');
  for (const path of ['//evil.test', '/items/x?next=https://evil.test', '/api/auth', '/?mileage=1&remove=1'])
    expect(recoveryPath(path, 'ru')).toBe('/');
});
it('suppresses a repeated midnight slot and keeps tomorrow separate', () => {
  const sent = {
    ...due(at(24, '23:55'), '23:55')[0],
    updated_at: at(24, '23:55').toISOString(),
    state: 'sent',
  };
  expect(
    plan({ ...defaults, send_at: '23:55' }, at(25, '00:00'), [], [calendar], [yesterday], [sent]),
  ).toEqual([]);
  expect(
    plan({ ...defaults, send_at: '23:59', warn: false }, at(25, '00:00'), [], [calendar], [event], []),
  ).toEqual([]);
});
it('merges reading and verification candidates and keeps calendar priority', () => {
  expect(
    plan({ ...defaults, mileage_days: 3 }, at(24), rows, [item], [belt], [receipt]).map((n) => n.stage),
  ).toEqual(['verify', 'reading']);
  expect(plan(defaults, at(24), rows, [{ ...item, interval_days: 14 }], [belt], [receipt])[0].stage).toBe(
    'due',
  );
});
it('re-evaluates after a postponed forecast, without repeating a sent check', () => {
  const corrected = [...rows, point(24, 250120)];
  expect(plan(defaults, at(24), corrected, [item], [belt], [receipt])).toEqual([]);
  expect(plan(defaults, at(26), corrected, [item], [belt], [receipt])[0].stage).toBe('verify');
});

it('keeps an overdue stage eligible tomorrow after an exhausted temporary failure', () => {
  const n = due(at(25))[0];
  const h = {
    ...n,
    state: 'failed',
    attempts: 4,
    retry_at: at(25, '13:00').toISOString(),
    updated_at: at(25).toISOString(),
  };
  expect(plan(defaults, at(25, '15:00'), [], [calendar], [yesterday], [h])).toEqual([]);
  expect(plan(defaults, at(26), [], [calendar], [yesterday], [h])[0].slot).toBe('2026-12-26');
  expect(plan(defaults, at(26), [], [calendar], [yesterday], [{ ...h, state: 'sent' }])).toEqual([]);
});
it('shows the two local boundaries for a conflicting draft and allows a later estimate', () => {
  const points = [point(1, 250000), point(11, 250600), point(21, 251200)];
  const warning = replacementConflict(points, at(6), 251100, 'ru');
  expect(warning).toContain('250000');
  expect(warning).toContain('250600');
  expect(replacementConflict(points, at(6), 249999, 'en')).toContain('Correct');
  expect(replacementConflict(points, at(6), 250300, 'ru')).toBeNull();
  expect(replacementConflict(points, at(24), 251380, 'ru')).toBeNull();
});

it('starts the repeat interval at acceptance after a delayed retry', () => {
  const n = due(at(25))[0];
  const h = { ...n, state: 'sent', slot: '2026-12-10', updated_at: at(25).toISOString() };
  expect(plan(defaults, at(26), [], [calendar], [yesterday], [h])).toEqual([]);
});
