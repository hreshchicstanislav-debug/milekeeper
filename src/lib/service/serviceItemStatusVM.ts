/**
 * View-Model layer for Service Item Status UI (v1)
 * 
 * Implements Target UI (v1) specification from docs/elements-status-ui-v1.md
 * 
 * This module provides a view-model function that prepares data for the new
 * elements list UI without changing the existing business logic or UI components.
 */

import type { ServiceItem } from '../db/types';
import type { ServiceStatusResult } from './calcServiceStatus';
import type { ConfidenceLevel } from '../prediction/dailyRate';
import { formatServiceTimeFromSignedDays } from '../format/formatServiceTime';

/**
 * Context data for building the view-model
 * Contains all necessary data that is available in the current codebase
 */
export interface ServiceItemStatusVMContext {
  /** Measurement mode: 'km' or 'calendar' */
  measurement_mode: 'km' | 'calendar';
  /** Interval in kilometers (null if not applicable) */
  interval_km: number | null;
  /** Interval in days (null if not applicable) */
  interval_days: number | null;
  /** Notify before days threshold */
  notify_before_days: number;
  /** Daily km rate for forecasting (used for km mode) */
  dailyKmRate: number | null;
  /** Whether the daily km rate is a fallback value (30 km/day) */
  isFallbackRate?: boolean;
  /** Confidence level for prediction (optional, may not be available) */
  confidence?: ConfidenceLevel;
  stale?: boolean;
}

/**
 * View-Model for Service Item Status UI (v1)
 * 
 * Contains all data needed to render an item in the new list UI:
 * - Status text and color
 * - Progress bar data
 * - Prediction reliability
 */
export interface ServiceItemStatusVM {
  /** Days until next replacement (null if unavailable) */
  daysToReplace: number | null;
  /** Total interval in days (null if unavailable) */
  totalDays: number | null;
  /** Remaining ratio (0.0 = due now, 1.0 = just replaced, can be negative for overdue) */
  remainingRatio: number | null;
  /** Status color for UI */
  statusColor: 'green' | 'yellow' | 'orange' | 'red';
  /** Status text for display */
  statusText: string;
  /** Whether the prediction is reliable */
  isPredictionReliable: boolean;
}

/**
 * Build Service Item Status View-Model
 * 
 * Implements Target UI (v1) specification from docs/elements-status-ui-v1.md
 * 
 * @param serviceItem Service item data
 * @param statusResult Result from calcServiceStatus()
 * @param context Context data (measurement_mode, intervals, dailyKmRate, etc.)
 * @returns View-model with all fields needed for UI rendering
 */
export function buildServiceItemStatusVM(
  serviceItem: ServiceItem,
  statusResult: ServiceStatusResult,
  context: ServiceItemStatusVMContext
): ServiceItemStatusVM {
  // Extract daysToReplace from statusResult.remainingDays
  // This is already computed correctly for both 'km' and 'calendar' modes
  const daysToReplace = statusResult.remainingDays;

  // Calculate totalDays based on measurement_mode
  let totalDays: number | null = null;
  
  if (context.measurement_mode === 'calendar') {
    // Calendar mode: use interval_days directly
    totalDays = context.interval_days;
  } else if (context.measurement_mode === 'km') {
    // Km mode: calculate totalDays from interval_km / avgDailyKm
    if (context.interval_km !== null && context.interval_km > 0) {
      // TO-BE: totalDays only when dailyKmRate is available (>0). No implicit fallback.
      if (context.dailyKmRate !== null && context.dailyKmRate > 0) {
        totalDays = context.interval_km / context.dailyKmRate;
      } else {
        totalDays = null;
      }
    }
  }

  // Calculate remainingRatio = daysToReplace / totalDays
  const isKm = statusResult.limitingFactor === 'km';
  if (!isKm && statusResult.calendarSpan) totalDays = statusResult.calendarSpan;
  const remainingRatio = isKm && context.interval_km && statusResult.remainingKm !== null
    ? statusResult.remainingKm / context.interval_km
    : daysToReplace !== null && totalDays && totalDays > 0 ? daysToReplace / totalDays : null;
  const isPredictionReliable = !isKm || (context.dailyKmRate !== null && context.dailyKmRate > 0 &&
    context.confidence !== 'low' && !statusResult.projectedDue);

  // Determine statusColor based on status and remainingRatio
  let statusColor: 'green' | 'yellow' | 'orange' | 'red';
  
  if (statusResult.status === 'OVERDUE') {
    // OVERDUE always red
    statusColor = 'red';
  } else if (remainingRatio === null) {
    // Unreliable data -> yellow
    statusColor = 'yellow';
  } else if (remainingRatio > 0.25) {
    // >25% remaining -> green
    statusColor = 'green';
  } else if (remainingRatio > 0.10) {
    // 10-25% remaining -> yellow
    statusColor = 'yellow';
  } else if (remainingRatio > 0.03) {
    // 3-10% remaining -> orange
    statusColor = 'orange';
  } else {
    // <3% remaining -> red
    statusColor = 'red';
  }

  const parts = [statusResult.why];
  if (isKm && !statusResult.dueNow && statusResult.status !== 'OVERDUE') {
    if (statusResult.projectedDue || context.stale) {
      if (!parts.includes('Обновите пробег для уточнения')) parts.unshift('Обновите пробег для уточнения');
    }
    else if (daysToReplace && daysToReplace > 0)
      parts.unshift('≈ ' + formatServiceTimeFromSignedDays(daysToReplace,statusResult.today));
  } else if (!isKm && statusResult.remainingKm != null && statusResult.remainingKm > 0) {
    parts.push((statusResult.approximateLimit || statusResult.estimatedRemaining ? '≈ ' : '') + 'Осталось ' + statusResult.remainingKm.toLocaleString('ru-RU').replace(/\s/g,' ') + ' км');
  }
  if (statusResult.needsReading && statusResult.status !== 'UNKNOWN') parts.push('Обновите пробег для уточнения');
  const statusText = parts.join(' · ');

  return {
    daysToReplace,
    totalDays,
    remainingRatio,
    statusColor,
    statusText,
    isPredictionReliable,
  };
}

