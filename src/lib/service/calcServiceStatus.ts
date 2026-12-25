import type { ServiceItem, ServiceEvent } from '@/lib/db/types';
import { addInterval, civilDay, DAY_MS } from '../time/calendar';
import { formatServiceTimeFromSignedDays } from '../format/formatServiceTime';

export type LimitingFactor = 'km' | 'time' | 'none';
export type Status = 'OVERDUE' | 'SOON' | 'OK' | 'UNKNOWN';

export interface PrimaryMetric {
  kind: 'km' | 'time';
  remainingValue: number;
  dueValue: number; // For km: mileage in km; for time: timestamp in ms
  dueDate?: Date; // Optional: computed date for km-based (if dailyRate available)
  unit: string;
  label: string;
}

export interface SecondaryMetric {
  kind: 'km' | 'time';
  remainingValue: number | null;
  dueValue: number | null; // For km: mileage in km; for time: timestamp in ms
  unit: string;
  label: string;
}

export interface ServiceStatusResult {
  status: Status;
  limitingFactor: LimitingFactor;
  primary: PrimaryMetric;
  secondary?: SecondaryMetric;
  why: string;
  dueNow?: boolean;
  calendarSpan?: number;
  today?: number;
  projectedDue?: boolean;
  approximateLimit?: boolean;
  estimatedRemaining?: boolean;
  measuredRemainingKm?: number | null;
  needsReading?: boolean;
  // Raw values for sorting (both criteria)
  remainingKm: number | null;
  remainingDays: number | null; // Semantic: calendar days for 'calendar' mode, predicted days for 'km' mode
  predictedDaysFromKm?: number | null; // Predicted days from km (only for 'km' mode)
  dailyKmRateUsed?: number | null; // Daily km rate used for prediction
}

interface CalcInput {
  serviceItem: ServiceItem;
  latestOdometerMileageKm: number | null;
  latestOdometerAt?: string | null;

  lastEvent: ServiceEvent | null;
  dailyKmRate?: number | null; // TO-BE: avgKmPerDay (nullable => insufficient data)
  estimatedKm?: number | null;
  timeZone?: string;
  now: Date; // TO-BE: single canonical now is required at call sites
}

function metric(kind: 'km' | 'time', remainingValue: number, dueValue: number): PrimaryMetric {
  return {
    kind,
    remainingValue,
    dueValue,
    unit: kind === 'km' ? 'км' : 'дней',
    label: kind === 'km' ? 'По пробегу' : 'По времени',
  };
}

export function calcServiceStatus(input: CalcInput): ServiceStatusResult {
  const {
    serviceItem: item,
    latestOdometerMileageKm: actual,
    estimatedKm,
    lastEvent,
    dailyKmRate: rate,
    now,
    timeZone,
  } = input;
  const unknown: ServiceStatusResult = {
    status: 'UNKNOWN',
    limitingFactor: 'none',
    primary: metric('km', 0, 0),
    why: lastEvent ? 'Добавьте пробег' : 'Укажите последнюю замену',
    remainingDays: null,
    remainingKm: null,
  };
  if (!lastEvent) return unknown;

  const today = civilDay(now, timeZone);
  const start = civilDay(new Date(lastEvent.occurred_at), timeZone);
  const end = addInterval(
    start,
    item.interval_months ?? 0,
    item.interval_extra_days ?? item.interval_days ?? 0,
  );
  const time =
    item.interval_days || item.interval_months ? metric('time', (end - today) / DAY_MS, end) : null;
  const limit = lastEvent.mileage_km + (item.interval_km ?? 0);
  const approximateLimit = ['estimated', 'interpolated'].includes(lastEvent.mileage_source ?? '');
  const measured =
    actual !== null &&
    actual >= lastEvent.mileage_km &&
    (!input.latestOdometerAt || Date.parse(input.latestOdometerAt) >= Date.parse(lastEvent.occurred_at))
      ? actual
      : null;
  const estimate =
    estimatedKm != null &&
    estimatedKm >= lastEvent.mileage_km &&
    rate != null &&
    rate > 0 &&
    estimatedKm !== actual
      ? estimatedKm
      : null;
  const disputed = !!lastEvent.review || (actual !== null && actual < lastEvent.mileage_km &&
    !!input.latestOdometerAt && Date.parse(input.latestOdometerAt) >= Date.parse(lastEvent.occurred_at));
  const basis = disputed ? null : measured ?? estimate;
  const km = item.interval_km && basis !== null ? metric('km', limit - basis, limit) : null;
  const needsReading = !!item.interval_km && !km && !disputed;
  if (!time && disputed) return {
    ...unknown, needsReading, approximateLimit,
    why: approximateLimit ? 'Уточнить пробег замены' : 'Сверьте пробег замены',
  };
  if (!time && !km)
    return { ...unknown, needsReading, approximateLimit, why: 'Обновите пробег для уточнения' };
  const projectedDue =
    !!km && (measured === null || measured < limit) && estimatedKm != null && estimatedKm >= limit;
  const eta =
    km && rate && rate > 0 && Number.isFinite(rate)
      ? Math.ceil((limit - Math.max(basis!, estimatedKm ?? basis!)) / rate)
      : null;
  const predicted = projectedDue ? null : eta;
  const overdue = (km && measured !== null && km.remainingValue < 0) || (time && time.remainingValue < 0);
  const dueNow = !overdue && ((measured !== null && km?.remainingValue === 0) || time?.remainingValue === 0);
  const soon =
    projectedDue ||
    (km && item.notify_before_km != null && km.remainingValue <= item.notify_before_km) ||
    (eta !== null && eta <= item.notify_before_days) ||
    (time && time.remainingValue <= item.notify_before_days);
  const status = overdue ? 'OVERDUE' : dueNow || soon ? 'SOON' : 'OK';
  // A forecast cannot outrank an observed deadline.
  const byKm =
    km &&
    (!time ||
      (measured !== null && km.remainingValue < 0) ||
      (time.remainingValue > 0 &&
        (km.remainingValue === 0 || projectedDue || (eta !== null && eta < time.remainingValue))));
  const primary = (byKm ? km : time)!;
  const secondary = byKm
    ? (time ?? (predicted === null ? null : metric('time', predicted, today + predicted * DAY_MS)))
    : km;
  const remainingDays = byKm ? predicted : time!.remainingValue;
  const distance =
    Math.abs(km?.remainingValue ?? 0)
      .toLocaleString('ru-RU')
      .replace(/\s/g, ' ') + ' км';
  const estimatedRemaining = !!km && measured === null;
  const why =
    projectedDue && byKm
      ? 'Обновите пробег для уточнения'
      : dueNow
        ? 'Пора менять'
        : byKm
          ? (overdue ? 'Просрочено на ' : 'Осталось ') + distance
          : formatServiceTimeFromSignedDays(remainingDays!, today);
  return {
    status,
    limitingFactor: primary.kind,
    primary,
    secondary: secondary ?? undefined,
    why: byKm && (estimatedRemaining || approximateLimit) && !projectedDue ? '≈ ' + why : why,
    approximateLimit,
    estimatedRemaining,
    needsReading,
    measuredRemainingKm: measured !== null && km ? limit - measured : null,
    dueNow,
    today,
    calendarSpan: (end - start) / DAY_MS,
    projectedDue,
    remainingKm: km?.remainingValue ?? null,
    remainingDays,
    predictedDaysFromKm: predicted,
    dailyKmRateUsed: rate ?? null,
  };
}

/**
 * Compare two service items by urgency for sorting
 * Returns negative if a should come before b, positive if b should come before a, 0 if equal
 *
 * Priority order:
 * 1. OVERDUE (most overdue first - more negative remaining)
 * 2. SOON (least remaining first)
 * 3. OK (least remaining first)
 * 4. UNKNOWN (no data - goes to bottom)
 *
 * Within same status, use urgencyScore based on both criteria (km and days)
 * For stable sorting, use item title as tie-breaker
 */
export function compareServiceUrgency(
  a: { statusResult: ServiceStatusResult; item: ServiceItem },
  b: { statusResult: ServiceStatusResult; item: ServiceItem },
): number {
  const statusA = a.statusResult.status;
  const statusB = b.statusResult.status;

  // Status priority: OVERDUE > SOON > OK > UNKNOWN
  const statusPriority: Record<Status, number> = {
    OVERDUE: 0,
    SOON: 1,
    OK: 2,
    UNKNOWN: 3,
  };

  const priorityA = statusPriority[statusA];
  const priorityB = statusPriority[statusB];

  // Different statuses: sort by priority
  if (priorityA !== priorityB) {
    return priorityA - priorityB;
  }

  // Same status: prioritize days as primary metric, then km
  // For OVERDUE: compare by "how overdue" (more negative = more urgent)
  // For SOON/OK: compare by remainingDays first, then remainingKm

  if (statusA === 'OVERDUE') {
    // For OVERDUE: use the more "overdue" value (minimum of both if available)
    const getOverdueSeverity = (result: ServiceStatusResult): number => {
      const values: number[] = [];
      if (result.remainingDays !== null) {
        values.push(result.remainingDays);
      }
      if (result.remainingKm !== null) {
        values.push(result.remainingKm);
      }
      // Return minimum (most negative = most overdue)
      return values.length > 0 ? Math.min(...values) : Infinity;
    };

    const severityA = getOverdueSeverity(a.statusResult);
    const severityB = getOverdueSeverity(b.statusResult);

    if (severityA !== severityB) {
      return severityA - severityB; // More negative (smaller) = more overdue = higher priority
    }
  } else {
    // For SOON/OK: prioritize remainingDays first (primary metric), then remainingKm
    // Compare by remainingDays first (nulls last)
    if (a.statusResult.remainingDays !== null && b.statusResult.remainingDays !== null) {
      if (a.statusResult.remainingDays !== b.statusResult.remainingDays) {
        return a.statusResult.remainingDays - b.statusResult.remainingDays; // Smaller = more urgent
      }
    } else if (a.statusResult.remainingDays !== null) {
      // A has days, B doesn't -> A is more urgent (has more info)
      return -1;
    } else if (b.statusResult.remainingDays !== null) {
      // B has days, A doesn't -> B is more urgent
      return 1;
    }

    // Fallback to remainingKm if days not available
    if (a.statusResult.remainingKm !== null && b.statusResult.remainingKm !== null) {
      if (a.statusResult.remainingKm !== b.statusResult.remainingKm) {
        return a.statusResult.remainingKm - b.statusResult.remainingKm; // Smaller = more urgent
      }
    }
  }

  // Stable tie-breaker: sort by title
  return a.item.title.localeCompare(b.item.title, 'ru');
}
