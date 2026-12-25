'use server';

/**
 * Server-side actions for odometer entries
 * Uses user-scoped client (RLS)
 */

import { revalidateTag, revalidatePath } from 'next/cache';
import { getRlsClientAndUserId } from '../supabase/rlsServerClient';
import { TAGS } from '../cache/tags';
import type { OdometerEntry, OdometerEntryInput } from '../db/types';
import { logMileageQuery } from '../dev/mileageDiagnostics';
import { cache } from 'react';
import { pickMaxReading, resolveNewReadingTime } from '../mileage/readingChronology';

/**
 * List odometer entries, ordered by occurred_at descending
 * @param limit Optional limit on number of entries to return
 * @returns Array of odometer entries
 */
async function _listOdometerEntries(limit?: number): Promise<OdometerEntry[]> {
  const { supabase, userId } = await getRlsClientAndUserId();
  
  const entries:OdometerEntry[]=[];
  // Fetch in deterministic pages, including frequent readings beyond the REST row cap.
  const size=500;
  do {
    const n=Math.min(size, (limit??Infinity)-entries.length);
    if(n<=0)break;
    const {data,error}=await supabase.from('odometer_entries').select('*').eq('user_id',userId)
      .order('occurred_at',{ascending:false}).order('id').range(entries.length,entries.length+n-1);
    if(error)throw new Error('Failed to list odometer entries');
    entries.push(...data);
    if(data.length<n) break;
  }while(true);
  return entries;
}

// React memoizes only within this server render. The list and its maximum
// must use the same snapshot, even when a new reading arrives mid-render.
const renderReadings = cache(() => _listOdometerEntries());

export async function listOdometerEntries(limit?: number): Promise<OdometerEntry[]> {
  // IMPORTANT: This function fetches via RLS client (cookies) and must NOT be wrapped in unstable_cache.
  return limit === undefined ? renderReadings() : _listOdometerEntries(limit);
}

/**
 * Get the latest odometer entry by occurred_at (desc), with mileage_km as tie-breaker
 * @returns Latest odometer entry or null if none exist
 */
async function _getLatestOdometerEntry(): Promise<OdometerEntry | null> {
  const { supabase, userId } = await getRlsClientAndUserId();
  
  // First try by occurred_at desc, then mileage_km desc as tie-breaker
  const { data, error } = await supabase
    .from('odometer_entries')
    .select('*')
    .eq('user_id', userId)
    .order('occurred_at', { ascending: false })
    .order('mileage_km', { ascending: false })
    .limit(1)
    .single();
  
  if (error) {
    // If no rows found, return null (not an error)
    if (error.code === 'PGRST116') {
      return null;
    }
    throw new Error(`Failed to get latest odometer entry: ${error.message}`);
  }
  
  return data;
}

export async function getLatestOdometerEntry(screenName?: string): Promise<OdometerEntry | null> {
  // IMPORTANT: This function fetches via RLS client (cookies) and must NOT be wrapped in unstable_cache.
  const result = await _getLatestOdometerEntry();
  
  // Diagnostic logging (only in dev/preview or when NEXT_PUBLIC_DIAGNOSTICS=1)
  if (screenName) {
    logMileageQuery({
      screenName,
      queryName: 'getLatestOdometerEntry',
      sortKey: 'occurred_at DESC, mileage_km DESC',
      returnedRecord: result ? {
        id: result.id,
        mileage_km: result.mileage_km,
        occurred_at: result.occurred_at,
        timestamp: result.occurred_at,
      } : null,
    });
  }
  
  return result;
}

/**
 * Get the odometer entry with the maximum mileage
 * This represents the "current mileage" of the vehicle
 * @returns Entry with maximum mileage or null if none exist
 */
async function _getMaxMileageEntry(): Promise<OdometerEntry | null> {
  const { supabase, userId } = await getRlsClientAndUserId();
  
  const { data, error } = await supabase
    .from('odometer_entries')
    .select('*')
    .eq('user_id', userId)
    .order('mileage_km', { ascending: false })
    .order('occurred_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  
  if (error) {
    if (error.code === 'PGRST116') {
      return null;
    }
    throw new Error(`Failed to get max mileage entry: ${error.message}`);
  }
  
  return data;
}

export async function getMaxMileageEntry(screenName?: string): Promise<OdometerEntry | null> {
  // Always bypass cache to ensure fresh data
  // This is critical for accurate current mileage display across all pages
  // The performance impact is minimal as this is a simple query with LIMIT 1
  const result = screenName === 'Home' || screenName === 'ItemsList'
    ? pickMaxReading(await renderReadings())
    : await _getMaxMileageEntry();
  
  // Diagnostic logging (only in dev/preview or when NEXT_PUBLIC_DIAGNOSTICS=1)
  if (screenName) {
    logMileageQuery({
      screenName,
      queryName: 'getMaxMileageEntry',
      sortKey: 'mileage_km DESC',
      returnedRecord: result ? {
        id: result.id,
        mileage_km: result.mileage_km,
        occurred_at: result.occurred_at,
        timestamp: result.occurred_at,
      } : null,
    });
  }
  
  return result;
}

/**
 * Expected outcomes of `addOdometerEntry`. Validation rejections are returned as values,
 * not thrown: Next.js replaces the message of an error thrown from a Server Action with a
 * generic one in production, so the form could not explain the rejection otherwise.
 * Unexpected failures (auth, database) still throw; the form shows a generic message.
 */
export type AddOdometerEntryResult =
  | { ok: true; entry: OdometerEntry }
  | { ok: false; reason: 'invalid-input' }
  /** Mileage is not strictly greater than the stored maximum. */
  | { ok: false; reason: 'mileage-not-greater' }
  /** Dated in an earlier minute than the latest reading (ISO timestamp of that reading). */
  | { ok: false; reason: 'date-before-latest'; latestOccurredAt: string };

export type AddOdometerEntryRejection = Extract<AddOdometerEntryResult, { ok: false }>;

/** Message of the DB trigger guarding mileage monotonicity (migration 20260101120354). */
const DB_MILEAGE_TRIGGER_ERROR = 'Mileage must be greater than previous odometer value';

/**
 * Add a new odometer entry with strict mileage and chronology validation.
 * @param input Odometer entry data
 * @returns The inserted entry, or the reason it was rejected
 * @throws Error on unexpected failures (not signed in, database errors)
 */
export async function addOdometerEntry(
  input: OdometerEntryInput
): Promise<AddOdometerEntryResult> {
  if (
    !(input.occurredAt instanceof Date) || Number.isNaN(input.occurredAt.getTime()) ||
    typeof input.mileageKm !== 'number' || !Number.isSafeInteger(input.mileageKm) || input.mileageKm <= 0 || input.occurredAt.getTime()>Date.now()+60000
  ) {
    return { ok: false, reason: 'invalid-input' };
  }

  const { supabase, userId } = await getRlsClientAndUserId();

  // Fetch the maximum mileage (monotonicity, matches the DB trigger's MAX(mileage_km))
  // and the latest reading by date (chronology) in parallel.
  const [
    { data: maxMileageData, error: maxMileageError },
    { data: latestByDateData, error: latestByDateError },
  ] = await Promise.all([
    supabase
      .from('odometer_entries')
      .select('mileage_km')
      .eq('user_id', userId)
      .order('mileage_km', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('odometer_entries')
      .select('occurred_at')
      .eq('user_id', userId)
      .order('occurred_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (maxMileageError && maxMileageError.code !== 'PGRST116') {
    throw new Error(`Failed to fetch max mileage: ${maxMileageError.message}`);
  }
  if (latestByDateError && latestByDateError.code !== 'PGRST116') {
    throw new Error(`Failed to fetch latest reading: ${latestByDateError.message}`);
  }

  const maxMileage = maxMileageData?.mileage_km ?? null;
  if (maxMileage !== null && input.mileageKm < maxMileage) {
    return { ok: false, reason: 'mileage-not-greater' };
  }

  // New readings must not be dated before the latest stored reading (minute precision;
  // a time in the same minute is stored just after it). Existing data is left as is.
  const latestOccurredAt: string | null = latestByDateData?.occurred_at ?? null;
  const time = resolveNewReadingTime(input.occurredAt, latestOccurredAt);
  if (!time.ok) {
    return { ok: false, reason: 'date-before-latest', latestOccurredAt: new Date(time.latestOccurredAt).toISOString() };
  }

  // Insert the new entry
  const { data, error } = await supabase
    .from('odometer_entries')
    .insert({
      user_id: userId,
      ...(input.requestId && {id: input.requestId}),
      occurred_at: time.occurredAt.toISOString(),
      mileage_km: input.mileageKm,
      note: input.note || null,
    })
    .select()
    .single();
  
  if (error) {
    // A reading saved concurrently (another tab or device) can still trip the DB trigger.
    if (error.message?.includes(DB_MILEAGE_TRIGGER_ERROR)) {
      return { ok: false, reason: 'mileage-not-greater' };
    }
    throw new Error(`Failed to add odometer entry: ${error.message}`);
  }
  
  if (!data) {
    throw new Error('Failed to add odometer entry: No data returned');
  }
  
  // Invalidate cache tags after successful write
  revalidateTag(TAGS.odometer, 'max');
  revalidateTag(TAGS.odometerEntries, 'max');
  revalidateTag(TAGS.home, 'max');
  revalidateTag(TAGS.items, 'max');
  
  // Also revalidate paths to ensure immediate UI update
  revalidatePath('/', 'page');
  revalidatePath('/', 'layout');
  revalidatePath('/items', 'page');
  revalidatePath('/items', 'layout'); // This invalidates all /items/* dynamic routes
  
  return { ok: true, entry: data };
}

/**
 * Delete the latest odometer entry (safest deletion - only the most recent)
 * @returns The ID of the deleted entry
 * @throws Error if no entries exist or deletion fails
 */
export async function deleteLatestOdometerEntry(expectedId?: string): Promise<string> {
  const { supabase, userId } = await getRlsClientAndUserId();
  
  // Fetch the latest entry
  const latest = await getLatestOdometerEntry('DeleteLatestOdometerEntry');
  
  if (latest === null) {
    throw new Error('Нет записей для удаления');
  }
  
  if (expectedId && latest.id !== expectedId) throw new Error('Latest reading changed');
  // Delete the latest entry by id
  const { error } = await supabase
    .from('odometer_entries')
    .delete()
    .eq('id', latest.id)
    .eq('user_id', userId);
  
  if (error) {
    throw new Error(`Failed to delete odometer entry: ${error.message}`);
  }
  
  // Invalidate cache tags after successful deletion
  revalidateTag(TAGS.odometer, 'max');
  revalidateTag(TAGS.odometerEntries, 'max');
  revalidateTag(TAGS.home, 'max');
  revalidateTag(TAGS.items, 'max');
  
  // Also revalidate paths to ensure immediate UI update
  revalidatePath('/', 'page');
  revalidatePath('/', 'layout');
  revalidatePath('/items', 'page');
  revalidatePath('/items', 'layout');
  
  return latest.id;
}

/**
 * Update the latest odometer entry with strict mileage validation
 * Validates against the second latest entry to maintain monotonicity
 * @param input Updated odometer entry data
 * @returns The updated odometer entry
 * @throws Error if no entries exist, mileage is invalid, or update fails
 */
export async function updateLatestOdometerEntry(
  input: { expected: OdometerEntry; mileageKm: number; occurredAt: Date; note?: string | null }
): Promise<OdometerEntry> {
  const { supabase, userId } = await getRlsClientAndUserId();
  
  // One ordered read gives both the row being edited and its predecessor.
  const { data: topEntries, error: fetchError } = await supabase
    .from('odometer_entries')
    .select('*')
    .eq('user_id', userId)
    .order('occurred_at', { ascending: false })
    .order('mileage_km', { ascending: false })
    .limit(2);
  
  if (fetchError) {
    throw new Error(`Failed to fetch entries: ${fetchError.message}`);
  }
  
  const latest = topEntries?.[0];
  if (!latest || latest.id !== input.expected.id) throw new Error('Latest reading changed');
  const previousEntry = topEntries && topEntries.length > 1 ? topEntries[1] : null;
  
  // Validate mileage monotonicity
  if (previousEntry !== null && input.mileageKm < previousEntry.mileage_km) {
    throw new Error(
      `Пробег не может быть меньше предыдущей записи. ` +
      `Предыдущая запись: ${previousEntry.mileage_km} km, указано: ${input.mileageKm} km`
    );
  }
  
  if (input.mileageKm <= 0) {
    throw new Error('Пробег должен быть положительным числом');
  }
  
  // Reject concurrent edits, even if the row is still the latest.
  const update = supabase
    .from('odometer_entries')
    .update({
      mileage_km: input.mileageKm,
      occurred_at: input.occurredAt.toISOString(),
      note: input.note || null,
    })
    .eq('id', latest.id)
    .eq('user_id', userId)
    .eq('occurred_at', input.expected.occurred_at)
    .eq('mileage_km', input.expected.mileage_km);
  const { data, error } = await (input.expected.note === null
    ? update.is('note', null)
    : update.eq('note', input.expected.note))
    .select()
    .single();
  
  if (error) {
    throw new Error(`Failed to update odometer entry: ${error.message}`);
  }
  
  if (!data) {
    throw new Error('Failed to update odometer entry: No data returned');
  }
  
  // Invalidate cache tags after successful update
  revalidateTag(TAGS.odometer, 'max');
  revalidateTag(TAGS.odometerEntries, 'max');
  revalidateTag(TAGS.home, 'max');
  revalidateTag(TAGS.items, 'max');
  
  // Also revalidate paths to ensure immediate UI update
  revalidatePath('/', 'page');
  revalidatePath('/', 'layout');
  revalidatePath('/items', 'page');
  revalidatePath('/items', 'layout');
  
  return data;
}

