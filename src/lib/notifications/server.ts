import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';
import { sendNotification, type PushSubscription } from 'web-push';
import { createAdminClient } from '../supabase/adminClient';
import type { Notice } from './plan';

export const live = () => process.env.VERCEL_ENV === 'production' && process.env.MK_CHANNELS === 'on';
export const hash = (v: string) => createHash('sha256').update(v).digest('hex');
export function matches(secret: string | undefined, value: string | null) {
  return !!secret && !!value && timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(hash(value)));
}
export type Target = { id: string; chat?: number; device?: PushSubscription };
export async function targets(user: string) {
  const db = createAdminClient();
  const [tg, push] = await Promise.all([
    db
      .from('mk_telegram')
      .select('chat_id')
      .eq('user_id', user)
      .eq('confirmed', true)
      .maybeSingle()
      .throwOnError(),
    db.from('mk_devices').select('*').eq('user_id', user).throwOnError(),
  ]);
  const list: Target[] = [];
  if (process.env.TELEGRAM_BOT_TOKEN && tg.data?.chat_id) list.push({ id: 'tg', chat: tg.data.chat_id });
  if (process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT && process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY)
    for (const row of push.data ?? [])
      list.push({ id: row.id, device: { endpoint: row.endpoint, keys: row.keys } });
  return list;
}
export function validEndpoint(value: string) {
  try {
    const u = new URL(value);
    return (
      u.protocol === 'https:' &&
      !u.port &&
      !u.username &&
      !u.password &&
      /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)$/.test(
        u.hostname,
      )
    );
  } catch {
    return false;
  }
}

export async function deliver(user: string, target: Target, group: Notice[]) {
  const combined = group.some((n) => n.stage === 'verify');
  const body = group
    .filter((n) => !combined || n.stage !== 'reading')
    .map((n) => n.text.slice(0, 160))
    .join('\n');
  const path = group.every((n) => n.path === group[0].path)
    ? group[0].path
    : group[0].path.startsWith('/en')
      ? '/en'
      : '/';
  let status = 0,
    delay = 900;
  try {
    if (target.chat) {
      const response = await fetch(
        'https://api.telegram.org/bot' + process.env.TELEGRAM_BOT_TOKEN + '/sendMessage',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(9000),
          body: JSON.stringify({
            chat_id: target.chat,
            text: 'MileKeeper\n\n' + body,
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: path.startsWith('/en') ? 'Open MileKeeper' : 'Открыть MileKeeper',
                    url: 'https://milekeeper.vercel.app' + path,
                  },
                ],
              ],
            },
          }),
        },
      );
      status = response.status;
      const result = await response.json().catch(() => null);
      if (!result && response.ok) return { state: 'unknown' };
      if (response.ok && result?.ok === true) return { state: 'sent' };
      if (response.ok && !result?.error_code) return { state: 'unknown' };
      status = result?.error_code || response.status;
      delay = Math.max(delay, Number(result?.parameters?.retry_after) || 0);
    } else if (target.device && validEndpoint(target.device.endpoint)) {
      await sendNotification(target.device, JSON.stringify({ body, path }), {
        TTL: 3600,
        timeout: 9000,
        vapidDetails: {
          publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
          privateKey: process.env.VAPID_PRIVATE_KEY!,
          subject: process.env.VAPID_SUBJECT!,
        },
      });
      return { state: 'sent' };
    } else return { state: 'failed' };
  } catch (err) {
    const response = err as { statusCode?: number; headers?: Record<string, string> };
    status = response.statusCode ?? 0;
    delay = Math.max(delay, Number(response.headers?.['retry-after']) || 0);
  }
  const db = createAdminClient();
  if (target.chat && status === 403)
    await db.from('mk_telegram').delete().eq('user_id', user).eq('chat_id', target.chat).throwOnError();
  if (target.device && [404, 410].includes(status))
    await db.from('mk_devices').delete().eq('user_id', user).eq('id', target.id).throwOnError();
  if (status === 429 || status >= 500)
    return { state: 'retry', retry_at: new Date(Date.now() + delay * 1000).toISOString() };
  return { state: status ? 'failed' : 'unknown' };
}
