/**
 * Database types for MileKeeper entities
 * These types match the Supabase database schema
 */

// Odometer Entry Types
export interface OdometerEntry {
  id: string;
  user_id: string;
  occurred_at: string; // ISO timestamp
  mileage_km: number;
  note: string | null;
  created_at: string; // ISO timestamp
}

export interface OdometerEntryInput {
  requestId?: string;
  occurredAt: Date;
  mileageKm: number;
  note?: string | null;
}

// Service Item Types
export interface ServiceItem {
  id: string;
  user_id: string;
  title: string;
  interval_km: number | null;
  interval_months?: number;
  interval_extra_days?: number | null;
  interval_days: number | null;
  notify_before_days: number;
  notify_before_km: number | null; // Nullable (removed from UI)
  measurement_mode: 'km' | 'calendar';
  note: string | null;
  is_active: boolean;
  created_at: string; // ISO timestamp
}

export interface ServiceItemInput {
  requestId?: string;
  replacement?: Omit<ServiceEventInput, 'serviceItemId'>;
  title: string;
  intervalKm?: number | null;
  intervalMonths?: number;
  intervalDays?: number | null;
  notifyBeforeDays: number;
  notifyBeforeKm?: number | null; // Optional (removed from UI, always null)
  measurementMode: 'km' | 'calendar';
  note?: string | null;
}

export interface ServiceItemUpdate {
  title?: string;
  intervalKm?: number | null;
  intervalMonths?: number;
  intervalDays?: number | null;
  notifyBeforeDays?: number;
  notifyBeforeKm?: number | null; // Optional (removed from UI, always null)
  measurementMode?: 'km' | 'calendar';
  note?: string | null;
  isActive?: boolean;
}

// Service Event Types
export type MileageSource = 'manual' | 'actual' | 'interpolated' | 'estimated';
export interface ServiceEvent {
  /** Derived from the current reading history. Never persisted. */
  review?: import('../service/replacementMileage').ReplacementReview | null;
  mileage_source?: MileageSource;
  id: string;
  user_id: string;
  service_item_id: string;
  occurred_at: string; // ISO timestamp
  mileage_km: number;
  note: string | null;
  created_at: string; // ISO timestamp
}

export interface ServiceEventInput {
  requestId?: string;
  mileageSource?: MileageSource;
  serviceItemId: string;
  occurredAt: Date;
  mileageKm?: number;
  note?: string | null;
}

