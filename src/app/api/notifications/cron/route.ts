import { createAdminClient } from '@/lib/supabase/adminClient';
import { live, matches, targets, deliver } from '@/lib/notifications/server';
import { localTime, plan, type Notice, type Preferences } from '@/lib/notifications/plan';

export const maxDuration = 240;
type Account = Preferences & { user_id: string };
async function sendFor(account: Account) {
  const db = createAdminClient(),
    user = account.user_id;
  if (localTime(new Date(), account.zone) < account.send_at.slice(0, 5)) return;
  for (const target of await targets(user)) {
    let dueLog: (Pick<Notice, 'cycle' | 'stage' | 'slot'> & { attempts: number })[] = [];
    async function reload(check = false) {
      const [prefs, readings, items, events, log] = await Promise.all([
        db.from('mk_preferences').select('*').eq('user_id', user).single().throwOnError(),
        db
          .from('odometer_entries')
          .select('*')
          .eq('user_id', user)
          .order('occurred_at', { ascending: false })
          .throwOnError(),
        db.from('service_items').select('*').eq('user_id', user).eq('is_active', true).throwOnError(),
        db
          .from('service_events')
          .select('*')
          .eq('user_id', user)
          .order('occurred_at', { ascending: false })
          .throwOnError(),
        db
          .from('mk_delivery')
          .select('*')
          .eq('user_id', user)
          .eq('target', target.id)
          .order('updated_at', { ascending: false })
          .throwOnError(),
      ]);
      if (!check) dueLog = log.data;
      return plan(prefs.data, new Date(), readings.data, items.data, events.data, check ? [] : log.data);
    }
    const due = await reload();
    if (!due.length) continue;
    const group: Notice[] = [];
    for (const row of due) {
      const { data } = await db
        .rpc('mk_claim', {
          owner_id: user,
          dest: target.id,
          event_key: row.cycle,
          phase: row.stage,
          day_key: row.slot,
        })
        .throwOnError();
      if (data) group.push(row);
      if (group.length === 5) break;
    }
    if (!group.length) continue;
    const finish = async (n: Notice, result: { state: string; retry_at?: string }) => {
      const prior = dueLog.find((r) => r.cycle === n.cycle && r.stage === n.stage && r.slot === n.slot);
      if (result.state === 'retry' && (prior?.attempts ?? 0) >= 3) result = { state: 'failed' };
      await db
        .from('mk_delivery')
        .update({ ...result, updated_at: new Date().toISOString() })
        .eq('user_id', user)
        .eq('target', target.id)
        .eq('cycle', n.cycle)
        .eq('stage', n.stage)
        .eq('slot', n.slot)
        .eq('state', 'sending')
        .throwOnError();
    };
    // Re-read the cycle and channel after claiming. Exclude this worker's own leases.
    const [current, active] = await Promise.all([reload(true), targets(user)]);
    const fresh: Notice[] = [];
    for (const n of group) {
      const match = current.find((c) => c.stage === n.stage && c.cycle === n.cycle);
      if (match && active.some((t) => t.id === target.id && t.chat === target.chat))
        fresh.push({ ...match, slot: n.slot });
      else await finish(n, { state: 'cancelled' });
    }
    if (fresh.length) {
      const result = await deliver(user, target, fresh);
      await Promise.all(fresh.map((n) => finish(n, result)));
    }
  }
}

export async function POST(req: Request) {
  if (
    !live() ||
    process.env.MK_BACKGROUND !== 'on' ||
    !matches(process.env.MK_NOTIFICATION_SECRET, req.headers.get('x-mk-secret'))
  )
    return new Response(null, { status: 403 });
  const { data, error } = await createAdminClient().from('mk_preferences').select('*');
  if (error) return new Response(null, { status: 503 });
  let errors = 0;
  for (const p of data) {
    try {
      await sendFor(p);
    } catch {
      errors++;
    }
  }
  return Response.json({ errors }, { status: errors ? 503 : 200 });
}
