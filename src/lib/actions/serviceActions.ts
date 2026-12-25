'use server';

/**
 * Server-side actions for service items and service events
 * Uses user-scoped client (RLS)
 */

import { revalidateTag, revalidatePath } from 'next/cache';
import { getRlsClientAndUserId } from '../supabase/rlsServerClient';
import { replacementConflict, reviewReplacement } from '../service/replacementMileage';
import { listOdometerEntries, getMaxMileageEntry } from './odometerActions';
import { TAGS } from '../cache/tags';
import type {
  ServiceItem,
  ServiceItemInput,
  ServiceItemUpdate,
  ServiceEvent,
  ServiceEventInput,
} from '../db/types';

/**
 * List active service items, ordered by title ascending
 * @returns Array of active service items
 */
async function fetchServiceItemsForCurrentUser(): Promise<{ userId: string; items: ServiceItem[] }> {
  const { supabase, userId } = await getRlsClientAndUserId(); // dynamic (reads cookies inside)
  
  const { data, error } = await supabase
    .from('service_items')
    .select('*')
    .eq('user_id', userId)
    .eq('is_active', true)
    .order('title', { ascending: true });
  
  if (error) {
    throw new Error(`Failed to list service items: ${error.message}`);
  }
  
  return { userId, items: data || [] };
}

function computeServiceItems(items: ServiceItem[]): ServiceItem[] {
  // Pure post-processing (currently identity; ordering is handled by SQL query)
  return items.map(i=>i.interval_extra_days == null ? i : {...i,interval_days:i.interval_extra_days});
}

export async function listServiceItems(): Promise<ServiceItem[]> {
  // Fetch is dynamic (RLS cookies) -> must NOT be inside unstable_cache()
  const { items } = await fetchServiceItemsForCurrentUser();
  return computeServiceItems(items);
}

/**
 * Create a new service item
 * @param input Service item data
 * @returns The inserted service item
 * @throws Error if neither intervalKm nor intervalDays is provided
 */
export async function createServiceItem(
  input: ServiceItemInput
): Promise<ServiceItem> {
  // Validate measurementMode
  if (!input.measurementMode || (input.measurementMode !== 'km' && input.measurementMode !== 'calendar')) {
    throw new Error('Режим контроля обязателен и должен быть "km" или "calendar"');
  }
  
  // Validate: interval must be provided based on measurement mode
  if (input.measurementMode === 'km') {
    if (input.intervalKm === null || input.intervalKm === undefined || input.intervalKm <= 0) {
      throw new Error('Для режима "по пробегу" необходимо указать интервал в километрах');
    }
  } else if (input.measurementMode === 'calendar') {
    if (input.intervalDays === null || input.intervalDays === undefined || input.intervalDays < (input.intervalMonths ? 0 : 1)) {
      throw new Error('Для режима "по календарю" необходимо указать интервал в днях');
    }
  }
  
  // Validate notify thresholds: notifyBeforeDays required, notifyBeforeKm optional
  if (input.notifyBeforeDays === undefined || input.notifyBeforeDays === null) {
    throw new Error('Поле «Уведомлять за, дней» обязательно');
  }
  if (typeof input.notifyBeforeDays !== 'number' || input.notifyBeforeDays <= 0 || !Number.isInteger(input.notifyBeforeDays)) {
    throw new Error('Поле «Уведомлять за, дней» должно быть положительным целым числом');
  }
  if (input.notifyBeforeDays > 365) {
    throw new Error('Поле «Уведомлять за, дней» не должно превышать 365 дней');
  }
  
  // notifyBeforeKm is optional
  // If provided, validate it, but it's not required
  if (input.notifyBeforeKm !== undefined && input.notifyBeforeKm !== null) {
    if (typeof input.notifyBeforeKm !== 'number' || input.notifyBeforeKm <= 0 || !Number.isInteger(input.notifyBeforeKm)) {
      throw new Error('Поле «Уведомлять за, км» должно быть положительным целым числом');
    }
  }
  
  const { supabase, userId } = await getRlsClientAndUserId();
  
  const item = {
    id: input.requestId ?? crypto.randomUUID(), user_id: userId, title: input.title.trim(),
    interval_km: input.intervalKm ?? null, interval_days: input.intervalMonths ? 30*input.intervalMonths+(input.intervalDays??0) : input.intervalDays ?? null,
    interval_extra_days:input.intervalMonths ? input.intervalDays??0 : null,
    interval_months: input.intervalMonths ?? 0, notify_before_days: input.notifyBeforeDays,
    notify_before_km: input.notifyBeforeKm ?? null, measurement_mode: input.measurementMode,
    note: input.note || null, is_active: true,
  };
  if (input.replacement) await checkReplacement(input.replacement.occurredAt, input.replacement.mileageKm);
  const {data,error} = input.replacement
    ? await supabase.rpc('mk_create_cycle',{item,replacement:input.replacement}).single<ServiceItem>()
    : await supabase.from('service_items').insert(item).select().single();
  if (error) {
    throw new Error(`Failed to create service item: ${error.message}`);
  }
  
  if (!data) {
    throw new Error('Failed to create service item: No data returned');
  }
  
  // Invalidate cache tags after successful creation
  revalidateTag(TAGS.serviceItems, 'max');
  revalidateTag(TAGS.serviceEvents, 'max');
  revalidateTag(TAGS.home, 'max');
  revalidateTag(TAGS.items, 'max');
  revalidateTag(TAGS.odometer, 'max'); // Service items depend on odometer data
  
  // Also revalidate paths to ensure immediate UI update
  revalidatePath('/', 'page');
  revalidatePath('/', 'layout');
  revalidatePath('/items', 'page');
  revalidatePath('/items', 'layout'); // This invalidates all /items/* dynamic routes
  
  // Dev-only: log cache invalidation
  if (process.env.NODE_ENV !== 'production') {
    console.log('[createServiceItem] Revalidated tags: serviceItems, serviceEvents, home, items');
  }
  
  return data;
}

/**
 * Update a service item
 * @param id Service item ID
 * @param patch Partial update data
 * @returns The updated service item
 * @throws Error if update would violate the interval constraint
 */
export async function updateServiceItem(
  id: string,
  patch: ServiceItemUpdate
): Promise<ServiceItem> {
  const { supabase, userId } = await getRlsClientAndUserId();
  
  // Validate title if provided
  if (patch.title !== undefined) {
    const trimmedTitle = patch.title.trim();
    if (trimmedTitle.length === 0) {
      throw new Error('Название обязательно');
    }
  }
  
  // First, get the current item to validate the constraint
  const { data: current, error: fetchError } = await supabase
    .from('service_items')
    .select('*')
    .eq('id', id)
    .eq('user_id', userId)
    .single();
  
  if (fetchError) {
    throw new Error(`Не удалось получить элемент: ${fetchError.message}`);
  }
  
  if (!current) {
    throw new Error(`Элемент не найден: ${id}`);
  }
  
  // Determine the new measurement mode (use current if not provided)
  const newMeasurementMode = patch.measurementMode !== undefined ? patch.measurementMode : current.measurement_mode;
  
  // Validate measurement mode
  if (newMeasurementMode !== 'km' && newMeasurementMode !== 'calendar') {
    throw new Error('Режим контроля должен быть "km" или "calendar"');
  }
  
  // Determine the new interval values
  const newIntervalKm = patch.intervalKm !== undefined ? patch.intervalKm : current.interval_km;
  const newIntervalDays = patch.intervalDays !== undefined ? patch.intervalDays : current.interval_days;
  
  // Validate: interval must be provided based on measurement mode
  if (newMeasurementMode === 'km') {
    if (newIntervalKm === null || newIntervalKm === undefined || newIntervalKm <= 0) {
      throw new Error('Для режима "по пробегу" необходимо указать интервал в километрах');
    }
    // intervalDays is optional for km mode (can be null or > 0)
  } else if (newMeasurementMode === 'calendar') {
    if (newIntervalDays === null || newIntervalDays === undefined || newIntervalDays < ((patch.intervalMonths ?? current.interval_months) ? 0 : 1)) {
      throw new Error('Для режима "по календарю" необходимо указать интервал в днях');
    }
    // intervalKm is optional for calendar mode (can be null or > 0)
  }
  
  // Validate: intervals must be positive if provided
  if (newIntervalKm !== null && newIntervalKm !== undefined && newIntervalKm <= 0) {
    throw new Error('Интервал в километрах должен быть положительным числом');
  }
  
  if (newIntervalDays !== null && newIntervalDays !== undefined && newIntervalDays < ((patch.intervalMonths ?? current.interval_months) ? 0 : 1)) {
    throw new Error('Интервал в днях должен быть положительным числом');
  }
  
  // Validate notify thresholds if provided
  if (patch.notifyBeforeDays !== undefined) {
    if (patch.notifyBeforeDays === null || typeof patch.notifyBeforeDays !== 'number' || patch.notifyBeforeDays <= 0 || !Number.isInteger(patch.notifyBeforeDays)) {
      throw new Error('Поле «Уведомлять за, дней» должно быть положительным целым числом');
    }
    if (patch.notifyBeforeDays > 365) {
      throw new Error('Поле «Уведомлять за, дней» не должно превышать 365 дней');
    }
  }
  
  // notifyBeforeKm is optional
  // If provided, validate it, but it's not required
  if (patch.notifyBeforeKm !== undefined && patch.notifyBeforeKm !== null) {
    if (typeof patch.notifyBeforeKm !== 'number' || patch.notifyBeforeKm <= 0 || !Number.isInteger(patch.notifyBeforeKm)) {
      throw new Error('Поле «Уведомлять за, км» должно быть положительным целым числом');
    }
  }
  
  // Determine new notify threshold values (use current if not provided)
  const newNotifyBeforeDays = patch.notifyBeforeDays !== undefined ? patch.notifyBeforeDays : current.notify_before_days;
  const newNotifyBeforeKm = patch.notifyBeforeKm !== undefined ? patch.notifyBeforeKm : (current.notify_before_km ?? null);
  
  // Build update object
  const updateData: Record<string, unknown> = {};
  if (patch.title !== undefined) updateData.title = patch.title.trim();
  if (patch.intervalKm !== undefined) updateData.interval_km = patch.intervalKm;
  if (patch.intervalMonths !== undefined) updateData.interval_months = patch.intervalMonths;
  if (patch.intervalDays !== undefined) {
    const months=patch.intervalMonths ?? current.interval_months;
    updateData.interval_days = months ? 30*months+(patch.intervalDays??0) : patch.intervalDays;
    updateData.interval_extra_days = months ? patch.intervalDays??0 : null;
  }
  if (patch.notifyBeforeDays !== undefined) updateData.notify_before_days = patch.notifyBeforeDays;
  if (patch.notifyBeforeKm !== undefined) updateData.notify_before_km = patch.notifyBeforeKm;
  if (patch.measurementMode !== undefined) updateData.measurement_mode = patch.measurementMode;
  if (patch.note !== undefined) updateData.note = patch.note;
  if (patch.isActive !== undefined) updateData.is_active = patch.isActive;
  
  const { data, error } = await supabase
    .from('service_items')
    .update(updateData)
    .eq('id', id)
    .eq('user_id', userId)
    .select()
    .single();
  
  if (error) {
    throw new Error(`Не удалось сохранить изменения: ${error.message}`);
  }
  
  if (!data) {
    throw new Error('Не удалось сохранить изменения: данные не возвращены');
  }
  
  // Invalidate cache tags after successful update
  revalidateTag(TAGS.serviceItems, 'max');
  revalidateTag(TAGS.serviceEvents, 'max');
  revalidateTag(TAGS.home, 'max');
  revalidateTag(TAGS.items, 'max');
  revalidateTag(TAGS.odometer, 'max'); // Service items depend on odometer data
  
  // Also revalidate paths to ensure immediate UI update
  revalidatePath('/', 'page');
  revalidatePath('/', 'layout');
  revalidatePath('/items', 'page');
  revalidatePath('/items', 'layout'); // This invalidates all /items/* dynamic routes
  
  // Dev-only: log cache invalidation
  if (process.env.NODE_ENV !== 'production') {
    console.log('[updateServiceItem] Revalidated tags: serviceItems, serviceEvents, home, items');
  }
  
  return data;
}

/**
 * Delete a service item and all its service events
 * @param id Service item ID
 * @returns Success indicator
 * @throws Error if deletion fails
 */
export async function deleteServiceItem(id: string): Promise<{ success: boolean }> {
  const { supabase, userId } = await getRlsClientAndUserId();

  // First, delete all service events for this item (for safety, even if FK cascade is set)
  const { error: eventsError } = await supabase
    .from('service_events')
    .delete()
    .eq('service_item_id', id)
    .eq('user_id', userId);

  if (eventsError) {
    throw new Error(`Не удалось удалить события обслуживания: ${eventsError.message}`);
  }

  // Then delete the service item
  const { error: itemError } = await supabase
    .from('service_items')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);

  if (itemError) {
    throw new Error(`Не удалось удалить элемент обслуживания: ${itemError.message}`);
  }

  // Invalidate cache tags after successful deletion
  revalidateTag(TAGS.serviceItems, 'max');
  revalidateTag(TAGS.serviceEvents, 'max');
  revalidateTag(TAGS.home, 'max');
  revalidateTag(TAGS.items, 'max');
  revalidateTag(TAGS.odometer, 'max'); // Service items depend on odometer data
  
  // Also revalidate paths to ensure immediate UI update
  revalidatePath('/', 'page');
  revalidatePath('/', 'layout');
  revalidatePath('/items', 'page');
  revalidatePath('/items', 'layout'); // This invalidates all /items/* dynamic routes
  
  // Dev-only: log cache invalidation
  if (process.env.NODE_ENV !== 'production') {
    console.log('[deleteServiceItem] Revalidated tags: serviceItems, serviceEvents, home, items');
  }

  return { success: true };
}

/**
 * Add a new service event
 * @param input Service event data
 * @returns The inserted service event
 * @throws Error if mileageKm is missing or greater than latest odometer entry
 */
export async function addServiceEvent(
  input: ServiceEventInput
): Promise<ServiceEvent> {
  // Require mileageKm (auto-prognosis will be added later)
  if (input.mileageKm === undefined || input.mileageKm === null) {
    throw new Error('Mileage required');
  }
  
  const { supabase, userId } = await getRlsClientAndUserId();
  
  // Reject unavailable items before inserting. The composite database FK is
  // the final guarantee, including when an item changes after this lookup.
  const { data: item, error: itemError } = await supabase
    .from('service_items')
    .select('id')
    .eq('id', input.serviceItemId)
    .eq('user_id', userId)
    .maybeSingle();

  if (itemError) {
    throw new Error('Не удалось проверить элемент обслуживания');
  }
  if (!item) {
    throw new Error('Элемент обслуживания не найден или недоступен');
  }

  // Fetch max mileage entry to validate mileage (matches what's shown on home page)
  const maxMileageEntry = await getMaxMileageEntry('AddServiceEvent');
  
  if (maxMileageEntry === null) {
    throw new Error('Сначала добавьте пробег (одометр)');
  }
  
  // Validate that service event mileage does not exceed current max odometer mileage
  if (input.mileageKm > maxMileageEntry.mileage_km && (!maxMileageEntry.occurred_at || +input.occurredAt <= Date.parse(maxMileageEntry.occurred_at))) {
    throw new Error(
      `Пробег замены не может быть больше текущего пробега. ` +
      `Текущий пробег: ${maxMileageEntry.mileage_km} км, указано: ${input.mileageKm} км`
    );
  }
  
  await checkReplacement(input.occurredAt, input.mileageKm);

  // Insert the service event
  const { data, error } = await supabase
    .from('service_events')
    .insert({
      user_id: userId,
      ...(input.requestId && {id:input.requestId}),
      mileage_source: input.mileageSource ?? 'manual',
      service_item_id: input.serviceItemId,
      occurred_at: input.occurredAt.toISOString(),
      mileage_km: input.mileageKm,
      note: input.note || null,
    })
    .select()
    .single();
  
  if (error) {
    throw new Error(`Failed to add service event: ${error.message}`);
  }
  
  if (!data) {
    throw new Error('Failed to add service event: No data returned');
  }
  
  // Invalidate cache tags after successful creation
  // Use 'max' revalidation type for aggressive cache clearing on Vercel
  revalidateTag(TAGS.serviceEvents, 'max');
  revalidateTag(TAGS.serviceItems, 'max'); // Also invalidate items cache
  revalidateTag(TAGS.home, 'max');
  revalidateTag(TAGS.items, 'max');
  revalidateTag(TAGS.odometer, 'max'); // Service events depend on odometer data
  
  // Also revalidate paths to ensure immediate UI update
  // Revalidate all relevant paths to clear Next.js page cache
  revalidatePath('/', 'page');
  revalidatePath('/', 'layout');
  revalidatePath('/items', 'page');
  revalidatePath('/items', 'layout'); // This invalidates all /items/* dynamic routes
  
  return data;
}

/**
 * List service events for a specific service item, ordered by occurred_at descending
 * @param serviceItemId Service item ID
 * @returns Array of service events
 */
export async function listServiceEventsByItem(
  serviceItemId: string, limit = 1000
): Promise<ServiceEvent[]> {
  const { supabase, userId } = await getRlsClientAndUserId();
  
  const events: ServiceEvent[] = [];
  while (events.length < limit) {
    const size = Math.min(500, limit - events.length);
    const { data, error } = await supabase.from('service_events').select('*')
      .eq('service_item_id', serviceItemId).eq('user_id', userId)
      .order('occurred_at', { ascending: false }).order('mileage_km', { ascending: false })
      .order('id', { ascending: false }).range(events.length, events.length + size - 1);
    if (error) throw new Error('Failed to list service events');
    events.push(...data);
    if (data.length < size) break;
  }
  return events;
}

/**
 * Get the last service event for a specific service item
 * @param serviceItemId Service item ID
 * @returns Last service event or null if none exist
 */
export async function getLastServiceEventByItem(
  serviceItemId: string
): Promise<ServiceEvent | null> {
  const events = await listServiceEventsByItem(serviceItemId, 1);
  return events.length > 0 ? events[0] : null;
}

/**
 * Get the last service event for multiple service items under RLS
 * @param itemIds Array of service item IDs
 * @returns Map of service_item_id to last service event (or null if none exists)
 */
async function _listLastServiceEventsForItems(
  itemIds: string[]
): Promise<Record<string, ServiceEvent | null>> {
  if (itemIds.length === 0) {
    return {};
  }

  const { supabase, userId } = await getRlsClientAndUserId();

  // Page past the REST cap, retaining only the newest event for each item.
  const latest: Record<string, ServiceEvent | null> = Object.fromEntries(itemIds.map(id => [id, null]));
  for (let i = 0; i < itemIds.length; i += 100) {
    const ids = itemIds.slice(i, i + 100);
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await supabase.from('service_events').select('*')
        .eq('user_id', userId).in('service_item_id', ids)
        .order('occurred_at', { ascending: false }).order('mileage_km', { ascending: false })
        .order('id', { ascending: false }).range(offset, offset + 499);
      if (error) throw new Error('Failed to list service events');
      for (const event of data) latest[event.service_item_id] ??= event;
      if (data.length < 500 || ids.every(id => latest[id])) break;
    }
  }
  return latest;
}

export async function listLastServiceEventsForItems(
  itemIds: string[]
): Promise<Record<string, ServiceEvent | null>> {
  if (itemIds.length === 0) {
    return {};
  }

  // Fetch is dynamic (RLS cookies) -> must NOT be inside unstable_cache()
  return await _listLastServiceEventsForItems(itemIds);
}

// The database repeats this check under the owner lock, including direct RPC calls.
async function checkReplacement(at:Date,km:number|undefined) {
  if (!Number.isSafeInteger(km) || km! < 0 || !Number.isFinite(+at)) throw new Error('Invalid replacement');
  const conflict=replacementConflict(await listOdometerEntries(),at,km!,'ru');
  if (conflict) throw new Error(conflict);
}

// All edits compare the displayed snapshot in the UPDATE/DELETE itself.
// RLS and the existing trigger enforce ownership and bounds at write time.
export async function changeReplacement(event: ServiceEvent, patch: {
  occurredAt: string; mileageKm: number; note: string;
} | 'accept' | null) {
  const { supabase, userId } = await getRlsClientAndUserId();
  const table = supabase.from('service_events');
  const source = event.mileage_source ?? 'manual';
  let query;
  if (patch === 'accept') {
    const review = reviewReplacement(await listOdometerEntries(), event);
    if (review?.suggested == null || review.suggested !== event.review?.suggested ||
        review.lo?.at !== event.review.lo?.at || review.hi?.at !== event.review.hi?.at ||
        review.lo?.km !== event.review.lo?.km || review.hi?.km !== event.review.hi?.km)
      throw new Error('Replacement proposal expired');
    query = table.update({ mileage_km: review.suggested, mileage_source: 'interpolated' });
  } else if (patch) {
    const changed = event.occurred_at !== patch.occurredAt || event.mileage_km !== patch.mileageKm;
    if (changed) await checkReplacement(new Date(patch.occurredAt), patch.mileageKm);
    query = table.update({
      occurred_at: patch.occurredAt, mileage_km: patch.mileageKm,
      mileage_source: changed ? 'manual' : source, note: patch.note.trim() || null,
    });
  } else {
    query = table.delete();
  }
  query = query.eq('user_id', userId).eq('service_item_id', event.service_item_id).eq('id', event.id)
    .eq('occurred_at', event.occurred_at).eq('mileage_km', event.mileage_km).eq('mileage_source', source);
  const { error } = await (event.note === null ? query.is('note', null) : query.eq('note', event.note))
    .select('id').single();
  if (error) throw new Error('Unable to update replacement');
  revalidateTag(TAGS.serviceEvents, 'max');
  revalidatePath('/', 'layout');
}
