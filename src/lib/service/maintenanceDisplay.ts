import type { ServiceItem } from '../db/types';
import type { ServiceStatusResult } from './calcServiceStatus';
import { buildServiceItemStatusVM } from './serviceItemStatusVM';
import type { DailyMileageRateResult } from './dailyMileageRateToBe';
import { sortByUrgency } from './serviceItemUrgencySort';
import { translateSystem } from '../i18n/copy';
import type { Locale } from '../i18n/routing';

export function maintenanceRow(item: ServiceItem, result: ServiceStatusResult, rate: DailyMileageRateResult) {
  const vm = buildServiceItemStatusVM(item, result, {
    ...item, dailyKmRate: rate.dailyRate, isFallbackRate: rate.isFallback,
    stale: rate.stale, confidence: rate.confidence,
  });
  const byKm = result.limitingFactor === 'km';
  const basis = byKm ? result.estimatedRemaining ? 'estimate' : 'km' : 'calendar';
  const ratio = result.status === 'UNKNOWN' || result.estimatedRemaining || vm.remainingRatio === null
    ? null : Math.min(1, Math.max(0, vm.remainingRatio));
  return {
    id: item.id, title: item.title, status: result.status, dueNow: result.dueNow,
    remainingKm: result.remainingKm, daysToReplace: vm.daysToReplace,
    isPredictionReliable: vm.isPredictionReliable, statusText: vm.statusText, ratio, basis,
    mixed: !!item.interval_km && !!(item.interval_days || item.interval_months),
  };
}

export type MaintenanceRow = ReturnType<typeof maintenanceRow>;
export const sortMaintenance = (rows: MaintenanceRow[]) =>
  sortByUrgency(rows, row => ({ ...row, titleOrId: row.title }));

// Localise only calculation output. Keep each amount with its unit at mobile widths.
export function compactStatus(text: string, locale: Locale) {
  return translateSystem(locale, text).split(' · ').map(part =>
    part.replace(/Остал(?:ось|ся) (?![\d ]+ км)/, 'Через ')
      .replace(/Остал(?:ось|ся) /, '').replace(/ remaining$/, '')
      .replace(/(\d) (?=\d|км|km|д[ен]|месяц|год|лет|day|month|year)/g, '$1\u00a0')
  ).join(' · ');
}
