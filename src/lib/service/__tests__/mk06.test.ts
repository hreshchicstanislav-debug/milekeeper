import { expect, it } from 'vitest';
import type { ServiceItem, ServiceEvent } from '../../db/types';
import { calcServiceStatus } from '../calcServiceStatus';
import { calculateDailyMileageRateToBe } from '../dailyMileageRateToBe';
import { compactStatus, maintenanceRow, sortMaintenance } from '../maintenanceDisplay';

const now = new Date('2026-12-25T07:00Z');
const rate = { ...calculateDailyMileageRateToBe([], now), dailyRate: 60, confidence: 'high' as const };
const item: ServiceItem = {
  id: 'belt', user_id: 'u', title: 'Belt', interval_km: 60000, measurement_mode: 'km',
  notify_before_days: 14, notify_before_km: 500, interval_days: null, is_active: true, note: null, created_at: '',
};
const event: ServiceEvent = {
  id: 'e', service_item_id: 'belt', user_id: 'u', mileage_km: 250050, note: null,
  mileage_source: 'interpolated', created_at: '', occurred_at: '2026-12-25T06:00Z',
};
function row(km: number | null, estimatedKm = km, serviceItem = item, lastEvent: ServiceEvent | null = event) {
  return maintenanceRow(serviceItem, calcServiceStatus({ serviceItem, lastEvent, now,
    latestOdometerMileageKm: km, estimatedKm, dailyKmRate: 60 }), rate);
}

it('keeps measured distance, thresholds and ordering separate from a projected deadline', () => {
  const projected = row(310049, 310051);
  expect(projected.status).toBe('SOON');
  expect(projected.statusText).not.toContain('Просрочено');
  expect(row(310050)).toMatchObject({ ratio: 0, dueNow: true });
  expect(row(250050).ratio).toBe(1);
  expect(row(250100)).toMatchObject({ remainingKm: 59950, ratio: 59950 / 60000 });
  expect(sortMaintenance([projected, row(310050), row(310051)]).map(r => r.remainingKm)).toEqual([-1, 0, 1]);
});
it('never invents a measured percentage without a reading or a replacement', () => {
  expect(row(null, 250123).ratio).toBeNull();
  expect(row(250100, 250100, item, null).ratio).toBeNull();
});
it('uses the limiting factor of a mixed item, and respects custom alerts', () => {
  const both = { ...item, interval_months: 60 };
  expect(row(250100, 250100, both)).toMatchObject({ mixed: true, basis: 'km' });
  expect(row(250100, 250100, { ...both, interval_months: 2 })).toMatchObject({ basis: 'calendar', ratio: 1 });
  expect(row(309550, 309550, { ...item, notify_before_days: 1, notify_before_km: 1 }).status).toBe('OK');
});
it('keeps compact, localised service amounts together', () => {
  const status = '≈ Осталось 2 года и 7 месяцев · Осталось 59 950 км';
  expect(compactStatus(status, 'ru')).toBe('≈ Через 2 года и 7 месяцев · 59 950 км');
  expect(compactStatus(status, 'en')).toBe('≈ 2 years and 7 months · 59,950 km');
  expect(compactStatus('Просрочено на 1 км', 'ru')).toBe('Просрочено на 1 км');
});
