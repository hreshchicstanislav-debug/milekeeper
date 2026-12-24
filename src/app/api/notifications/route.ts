import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { readAuthRequest, authResponse } from '@/lib/auth/authRequest';
import { getRlsClientAndUserId } from '@/lib/supabase/rlsServerClient';
import { createAdminClient } from '@/lib/supabase/adminClient';
import { live, hash, targets, deliver, validEndpoint } from '@/lib/notifications/server';
import { defaults, localTime } from '@/lib/notifications/plan';

export async function POST(req: NextRequest) {
  const b = await readAuthRequest(req);
  if (b instanceof NextResponse) return b;
  const bad = () => authResponse({ ok: false }, 400);
  try {
    const { supabase, userId: user } = await getRlsClientAndUserId();
    const pref = supabase.from('mk_preferences');
    if (b.action === 'save') {
      const v = b.value as typeof defaults;
      if (
        !v ||
        !['ru', 'en'].includes(v.locale) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.send_at) ||
        typeof v.zone !== 'string' ||
        ![v.mileage_days, v.repeat_days, v.overdue_days].every(
          (n) => Number.isInteger(n) && n > 0 && n <= 365,
        ) ||
        typeof v.warn !== 'boolean' ||
        typeof v.due !== 'boolean'
      )
        return bad();
      localTime(new Date(), v.zone);
      await pref
        .upsert({
          user_id: user,
          zone: v.zone,
          send_at: v.send_at,
          mileage_days: v.mileage_days,
          repeat_days: v.repeat_days,
          overdue_days: v.overdue_days,
          warn: v.warn,
          due: v.due,
          locale: v.locale,
        })
        .throwOnError();
    } else if (b.action !== 'status') {
      if (!live()) return authResponse({ ok: false }, 503);
      const db = createAdminClient();
      const tg = db.from('mk_telegram'),
        devices = db.from('mk_devices');
      if (b.action === 'confirm' || b.action === 'subscribe') {
        await pref
          .upsert(
            { user_id: user, locale: b.locale === 'en' ? 'en' : 'ru' },
            { onConflict: 'user_id', ignoreDuplicates: true },
          )
          .throwOnError();
      }
      if (b.action === 'link' && process.env.TELEGRAM_BOT_TOKEN && process.env.MK_WEBHOOK_SECRET) {
        const token = randomBytes(32).toString('base64url');
        await tg
          .upsert({
            user_id: user,
            token_hash: hash(token),
            pending_id: null,
            pending_name: null,
            expires: new Date(Date.now() + 600000).toISOString(),
          })
          .throwOnError();
        return authResponse({ link: 'https://t.me/MileKeeperReminderBot?start=' + token });
      } else if (b.action === 'confirm') {
        const { data } = await tg.select('pending_id,update_id').eq('user_id', user).single().throwOnError();
        if (!data?.pending_id || b.challenge !== hash(String(data.update_id))) return bad();
        await tg
          .update({
            chat_id: data.pending_id,
            confirmed: true,
            pending_id: null,
            pending_name: null,
            expires: null,
          })
          .eq('user_id', user)
          .eq('update_id', data.update_id)
          .eq('pending_id', data.pending_id)
          .gt('expires', new Date().toISOString())
          .select('user_id')
          .single()
          .throwOnError();
      } else if (b.action === 'unlink') {
        await tg.delete().eq('user_id', user).throwOnError();
      } else if (b.action === 'subscribe') {
        const sub = b.subscription as { endpoint: string; keys: { auth: string; p256dh: string } };
        if (
          !validEndpoint(sub.endpoint) ||
          !/^[\w-]{22}$/.test(sub.keys.auth) ||
          !/^[\w-]{87}$/.test(sub.keys.p256dh)
        )
          return bad();
        await devices
          .upsert(
            { user_id: user, endpoint: sub.endpoint, keys: sub.keys },
            { onConflict: 'endpoint', ignoreDuplicates: true },
          )
          .throwOnError();
        await devices.select('id').eq('endpoint', sub.endpoint).eq('user_id', user).single().throwOnError();
      } else if (b.action === 'unsubscribe') {
        await devices.delete().eq('user_id', user).eq('endpoint', b.endpoint).throwOnError();
      } else if (b.action === 'test') {
        const target = (await targets(user)).find((t) =>
          b.channel === 'tg' ? t.chat : t.device?.endpoint === b.endpoint && t.device,
        );
        if (!target) return bad();
        const now = new Date();
        const { data } = await db
          .rpc('mk_claim', {
            owner_id: user,
            dest: target.id,
            event_key: 'test',
            phase: now.toISOString().slice(0, 16),
            day_key: now.toISOString().slice(0, 10),
          })
          .throwOnError();
        if (!data) return authResponse({ ok: false }, 429);
        const result = await deliver(user, target, [
          {
            text: b.locale === 'en' ? 'Test notification' : 'Проверка уведомлений',
            path: b.locale === 'en' ? '/en' : '/',
            stage: 'test',
            cycle: 'test',
            slot: '',
          },
        ]);
        await db
          .from('mk_delivery')
          .update({ state: result.state === 'retry' ? 'failed' : result.state })
          .eq('user_id', user)
          .eq('target', target.id)
          .eq('cycle', 'test')
          .eq('stage', now.toISOString().slice(0, 16))
          .throwOnError();
        if (result.state !== 'sent') return authResponse({ ok: false }, 502);
      } else return bad();
    }
    const { data } = await pref.select('*').eq('user_id', user).maybeSingle().throwOnError();
    const settings = { ...defaults, ...data, send_at: data?.send_at?.slice(0, 5) ?? defaults.send_at };
    if (!live()) return authResponse({ settings });
    const db = createAdminClient();
    const { data: tg } = await db
      .from('mk_telegram')
      .select('*')
      .eq('user_id', user)
      .maybeSingle()
      .throwOnError();
    const pending = tg?.pending_id && Date.parse(tg.expires) > Date.now();
    const connected = await targets(user);
    const { data: recent } = await db
      .from('mk_delivery')
      .select('state,target,updated_at')
      .eq('user_id', user)
      .order('updated_at', { ascending: false })
      .limit(100)
      .throwOnError();
    const issues = ['Telegram', 'Web Push'].flatMap((channel) => {
      const row = recent.find(
        (r) => (r.target === 'tg') === (channel === 'Telegram') && r.state !== 'cancelled',
      );
      if (
        !row ||
        row.state === 'sent' ||
        (row.state === 'sending' && Date.parse(row.updated_at) > Date.now() - 600000)
      )
        return [];
      return [{ channel, state: row.state === 'sending' ? 'unknown' : row.state }];
    });
    return authResponse({
      issues,
      settings,
      telegram: !!process.env.TELEGRAM_BOT_TOKEN && !!process.env.MK_WEBHOOK_SECRET,
      linked: !!tg?.confirmed,
      pending: pending ? tg.pending_name + ' · …' + String(tg.pending_id).slice(-4) : null,
      challenge: pending ? hash(String(tg.update_id)) : null,
      push: !!process.env.VAPID_PRIVATE_KEY && !!process.env.VAPID_SUBJECT,
      subscribed: connected.some((t) => !!t.device && t.device.endpoint === b.endpoint),
    });
  } catch {
    return authResponse({ ok: false }, 400);
  }
}
