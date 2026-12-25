import { describe, it, expect } from 'vitest';
import type { OdometerEntry, ServiceItem, ServiceEvent } from '../../db/types';
import { calculateDailyMileageRateToBe as pace, DAY } from '../dailyMileageRateToBe';
import { suggestMileage } from '../replacementMileage';
import { calcServiceStatus } from '../calcServiceStatus';
import { buildServiceItemStatusVM } from '../serviceItemStatusVM';
import { addInterval, civilDay, duration } from '../../time/calendar';
import { formatInterval, formatServiceTimeFromSignedDays } from '../../format/formatServiceTime';
import { translateSystem } from '../../i18n/copy';
import { defaults, plan } from '../../notifications/plan';
import { pickSoonMaintenanceItems } from '../../home/soonMaintenance';

const at = (day: number) => new Date(Date.UTC(2026, 0, 1, 5) + DAY * day);
const reading = (day: number, mileage_km: number): OdometerEntry => ({
  id: String(day),
  user_id: 'a',
  occurred_at: at(day).toISOString(),
  mileage_km,
  note: null,
  created_at: at(day).toISOString(),
});
const item: ServiceItem = {
  id: 'i',
  title: 'Oil',
  is_active: true,
  measurement_mode: 'km',
  created_at: '',
  user_id: 'a',
  interval_km: 1000,
  interval_days: null,
  notify_before_days: 7,
  notify_before_km: 5,
  note: null,
};
const event: ServiceEvent = { ...reading(0, 10000), service_item_id: 'i' };
const status = (actual: number, estimatedKm = actual, serviceItem = item, rate: number | null = null) =>
  calcServiceStatus({
    serviceItem,
    latestOdometerMileageKm: actual,
    lastEvent: event,
    estimatedKm,
    now: at(7),
    dailyKmRate: rate,
  });

describe('MK-02 elapsed observations', () => {
  it.each([1, 7, 30])('%i days', (d) =>
    expect(pace([reading(0, 100), reading(d, 100 + 60 * d)], at(d)).dailyRate).toBe(60),
  );
  it.each([0, 1])('keeps %i km change', (km) =>
    expect(pace([reading(0, 100), reading(7, 100 + km)], at(7)).dailyRate).toBe(km / 7),
  );
  it('uses fractional elapsed days', () =>
    expect(pace([reading(0, 100), reading(1.5, 190)], at(2)).dailyRate).toBe(60));
  it('rejects implausible jumps and future samples', () =>
    expect(pace([reading(0, 0), reading(1, 5001), reading(2, 100)], at(1)).dailyRate).toBeNull());
  it('confirms a long stop', () => expect(pace([reading(0, 0), reading(200, 0)], at(200)).dailyRate).toBe(0));
  it('interpolates without rounding the time to a day', () => {
    const rows = [reading(0, 250000), reading(10, 250600)];
    expect(suggestMileage(rows, at(5), at(10))).toEqual({ mileageKm: 250300, mileageSource: 'interpolated' });
    expect(suggestMileage(rows, at(0), at(10))?.mileageSource).toBe('actual');
    expect(suggestMileage(rows, at(0.25), at(10))?.mileageSource).toBe('interpolated');
    expect(suggestMileage(rows, at(-3), at(10))?.mileageKm).toBe(249820);
    expect(suggestMileage(rows, at(-1), at(10))?.mileageKm).toBe(249940);
    expect(suggestMileage(rows, at(-20), at(10))).toBeNull();
    expect(suggestMileage(rows.slice(0, 1), at(-1), at(10))).toBeNull();
  });
});
describe('civil intervals and actual limits', () => {
  it.each([
    ['2026-01-31', 1, 0, '2026-02-28'],
    ['2028-01-31', 1, 0, '2028-02-29'],
    ['2024-02-29', 12, 0, '2025-02-28'],
    ['2024-02-01', 0, 30, '2024-03-02'],
    ['2024-01-31', 1, 1, '2024-03-01'],
  ])('%s plus months and days', (start, m, d, end) => {
    expect(addInterval(Date.parse(start), m, d)).toBe(Date.parse(end));
  });
  it('31 months and compact long dates', () => {
    const start = Date.parse('2026-01-31');
    expect(duration(start, addInterval(start, 31, 0))).toEqual({ months: 31, days: 0 });
    expect(formatInterval(31, 9)).toBe('2 года и 7 месяцев');
    expect(formatInterval(60, 0)).toBe('5 лет');
    expect(formatServiceTimeFromSignedDays(1)).toBe('Остался 1 день');
    expect(formatServiceTimeFromSignedDays(0)).toBe('Пора менять');
    expect(translateSystem('en', 'Остался 1 месяц и 23 дня')).toBe('1 month and 23 days remaining');
    expect(translateSystem('en', 'Осталось 2 года и 7 месяцев')).toBe('2 years and 7 months remaining');
  });
  it.each([10999, 11000, 11001, 11059, 11060])('raw distance %i', (km) => {
    const r = status(km);
    expect(r.remainingKm).toBe(11000 - km);
    expect(r.dueNow).toBe(km === 11000);
    expect(r.status).toBe(km > 11000 ? 'OVERDUE' : 'SOON');
    expect(r.why).toBe(
      km === 11000
        ? 'Пора менять'
        : (km > 11000 ? 'Просрочено на ' : 'Осталось ') + Math.abs(km - 11000) + ' км',
    );
  });
  it('keeps distance and progress with no speed', () => {
    const vm = buildServiceItemStatusVM(item, status(10100), { ...item, dailyKmRate: null });
    expect(vm.remainingRatio).toBe(0.9);
    expect(vm.statusText).toBe('Осталось 900 км');
  });
  it('estimated crossing requests an update', () => {
    expect(status(10995, 11002, item, 60)).toMatchObject({
      status: 'SOON',
      remainingKm: 5,
      projectedDue: true,
    });
  });
  it('uses earlier of two criteria with calendar fallback', () => {
    const mixed = { ...item, interval_days: 10, measurement_mode: 'calendar' as const };
    expect(status(10900, 10900, mixed).limitingFactor).toBe('time');
    expect(status(10900, 10900, mixed, 60).limitingFactor).toBe('km');
    expect(status(11001, 11001, mixed).status).toBe('OVERDUE');
  });
  it('does not lose urgent items', () => {
    const many = Array.from({ length: 120 }, (_, i) => ({
      id: String(i),
      mode: 'km' as const,
      status: 'OVERDUE' as const,
      title: 'a'.repeat(200),
      remainingKm: -i,
      remainingDays: null,
      isOverdue: true,
    }));
    expect(pickSoonMaintenanceItems(many)).toHaveLength(120);
  });
});
describe('server reminders', () => {
  const rows = [reading(0, 11001)];
  it('resets a reminder even if mileage did not increase', () => {
    expect(plan(defaults, at(6), rows, [], [], [])).toHaveLength(0);
    expect(plan(defaults, at(7), rows, [], [], [])).toHaveLength(1);
    expect(plan(defaults, at(7), [...rows, reading(7, 11001)], [], [], [])).toHaveLength(0);
  });
  it('respects local time and catches up', () => {
    expect(civilDay(new Date('2026-12-01T19:01Z'))).toBe(Date.parse('2026-12-02'));
    expect(plan(defaults, new Date(+at(7) - 60000), rows, [], [], [])).toHaveLength(0);
    expect(plan(defaults, at(8), rows, [], [], [])).toHaveLength(1);
  });
  it('holds a replacement that disagrees with an exact-time reading', () => {
    expect(plan(defaults, at(7), rows, [item], [event], []).map(n => n.stage)).toEqual(['reading']);
  });
  it('deduplicates, repeats, then cancels after replacement', () => {
    // 10,000 was recorded before the 11,001 reading, not at the same instant.
    const event = { ...reading(-1, 10000), service_item_id: 'i' };
    const due = plan(defaults, at(7), rows, [item], [event], []);
    const history = due.map((n) => ({ ...n, state: 'sent', updated_at: at(7).toISOString() }));
    expect(due.map((n) => n.stage)).toEqual(['late', 'reading']);
    expect(plan(defaults, at(7), rows, [item], [event], history)).toHaveLength(0);
    expect(plan(defaults, at(13), rows, [item], [event], history)).toHaveLength(0);
    expect(plan(defaults, at(14), rows, [item], [event], history)).toHaveLength(2);
    expect(
      plan(defaults, at(14), rows, [item], [event, { ...event, ...reading(14, 11001) }], history),
    ).toHaveLength(1);
  });
});
