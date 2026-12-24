import { getRlsClientAndUserId } from '../supabase/rlsServerClient';
export async function getServiceZone() {
  const fallback = 'Asia/Almaty';
  try {
    const { supabase, userId } = await getRlsClientAndUserId();
    const { data } = await supabase.from('mk_preferences').select('zone').eq('user_id', userId).maybeSingle();
    if (data?.zone) {
      new Intl.DateTimeFormat('en', { timeZone: data.zone });
      return data.zone as string;
    }
  } catch {
    /* Unconfigured demo or older schema. */
  }
  return fallback;
}
