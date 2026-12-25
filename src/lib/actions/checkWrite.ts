'use server';

import { getRlsClientAndUserId } from '../supabase/rlsServerClient';
import { revalidatePath } from 'next/cache';

// Only used after an ambiguous failure. The original UUID is also reused for
// the insert, so a delayed first request and its retry cannot both commit.
export async function checkWrite(kind: 'item' | 'event' | 'reading', id: string) {
  const table = kind === 'item' ? 'service_items' : kind === 'event' ? 'service_events' : 'odometer_entries';
  const { supabase, userId } = await getRlsClientAndUserId();
  const { data } = await supabase.from(table).select('id').eq('user_id', userId).eq('id', id)
    .maybeSingle().throwOnError();
  if (data) revalidatePath('/', 'layout');
  return !!data;
}
