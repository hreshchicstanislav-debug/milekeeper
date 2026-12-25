import { createAdminClient } from '@/lib/supabase/adminClient';
import { live, matches, targets, deliver, type Target } from '@/lib/notifications/server';
import { localTime, plan, sameCycle, type Notice, type Receipt, type Preferences } from '@/lib/notifications/plan';

export const maxDuration = 240;
type Account = Preferences & { user_id: string };
type Claim = Pick<Notice, 'cycle' | 'stage' | 'slot'> & { attempts: number };
const counters = () => ({
  accounts: 0,
  targets: 0,
  selected: 0,
  attempts: 0,
  accepted: 0,
  sent: 0,
  retry: 0,
  failed: 0,
  unknown: 0,
  cancelled: 0,
  stale: 0,
  errors: 0,
});
type Stats = ReturnType<typeof counters>;
const same = (a: Claim, b: Pick<Notice, 'cycle' | 'stage' | 'slot'>) =>
  a.cycle === b.cycle && a.stage === b.stage && a.slot === b.slot;

async function sendFor(user: string, target: Target, stats: Stats) {
  const db = createAdminClient();
  async function reload(claims: Claim[] = [], original: Receipt[] = []) {
    async function rows(table: 'odometer_entries' | 'service_events' | 'service_items') {
      const result = [];
      for (;;) {
        let query = db.from(table).select('*').eq('user_id', user);
        if (table === 'service_items') query = query.eq('is_active', true);
        else query = query.order('occurred_at', { ascending: false });
        const { data } = await query.order('id').range(result.length, result.length + 499).throwOnError();
        result.push(...data);
        if (data.length < 500) return result;
      }
    }
    const [prefs, readings, items, events] = await Promise.all([
      db.from('mk_preferences').select('*').eq('user_id', user).single().throwOnError(),
      rows('odometer_entries'), rows('service_items'), rows('service_events'),
    ]);
    const history: Receipt[] = [];
    // A truncated journal would resurrect old stages. Read past the REST page limit.
    for (;;) {
      const { data } = await db
        .from('mk_delivery')
        .select('cycle,stage,slot,state,updated_at,retry_at,attempts')
        .eq('user_id', user)
        .eq('target', target.id)
        .neq('cycle', 'test')
        .order('cycle')
        .order('stage')
        .order('slot')
        .range(history.length, history.length + 499)
        .throwOnError();
      history.push(...data);
      if (data.length < 500) break;
    }
    // Restore only our own claims to their pre-claim state for eligibility checks.
    const prior = history.flatMap((h) =>
      claims.some((c) => same(c, h) && h.state === 'sending')
        ? original.filter((o) => claims.some((c) => same(c, o) && same(c, h)))
        : [h],
    );
    const now = new Date();
    const due = plan(prefs.data, now, readings, items, events, prior);
    // Retire old retries after a change between ticks. Do not cancel on a time gate or backoff.
    if (!claims.length && localTime(now, prefs.data.zone) >= prefs.data.send_at.slice(0, 5)) {
      const pending = history.filter((h) => h.state === 'retry');
      if (pending.length) {
        const current = plan(prefs.data, now, readings, items, events, []);
        for (const h of pending) {
          if (current.some((n) => sameCycle(n.cycle, h.cycle) && n.stage === h.stage)) continue;
          const { count } = await db
            .from('mk_delivery')
            .update({ state: 'cancelled', retry_at: null, updated_at: now.toISOString() }, { count: 'exact' })
            .eq('user_id', user)
            .eq('target', target.id)
            .eq('cycle', h.cycle)
            .eq('stage', h.stage)
            .eq('slot', h.slot)
            .eq('state', 'retry')
            .eq('updated_at', h.updated_at)
            .throwOnError();
          stats.cancelled += count ?? 0;
        }
      }
    }
    return { due, history };
  }

  const { due, history } = await reload();
  if (!due.length) return;
  stats.selected++;
  const { data } = await db
    .rpc('mk_claim_digest', {
      owner_id: user,
      dest: target.id,
      candidates: due.map(({ cycle, stage, slot }) => ({ cycle, stage, slot })),
    })
    .throwOnError();
  const claims: Claim[] = data;
  if (!claims.length) return;

  async function finish(n: Claim, result: { state: string; retry_at?: string }) {
    const state = result.state === 'retry' && n.attempts >= 4 ? 'failed' : result.state;
    // Only transient exhaustion retains retry_at. Permanent errors clear old backoff.
    await db
      .from('mk_delivery')
      .update({ state, retry_at: result.retry_at ?? null, updated_at: new Date().toISOString() })
      .eq('user_id', user)
      .eq('target', target.id)
      .eq('cycle', n.cycle)
      .eq('stage', n.stage)
      .eq('slot', n.slot)
      .eq('attempts', n.attempts)
      .eq('state', 'sending')
      .select('state')
      .single()
      .throwOnError();
    stats[state as 'sent' | 'failed' | 'retry' | 'unknown' | 'cancelled']++;
  }

  let current: Notice[], active: Target | undefined;
  try {
    const [snapshot, list] = await Promise.all([reload(claims, history), targets(user)]);
    current = snapshot.due;
    active = list.find(
      (t) => t.id === target.id && t.chat === target.chat && t.device?.endpoint === target.device?.endpoint,
    );
  } catch {
    // Provider has definitely not been called.
    await Promise.all(
      claims.map((c) => finish(c, { state: 'retry', retry_at: new Date(Date.now() + 900000).toISOString() })),
    );
    throw Error('Preflight failed');
  }
  const fresh = claims.flatMap((c) => {
    const n = current.find((r) => same(c, r));
    return n && active ? [{ claim: c, notice: n }] : [];
  });
  await Promise.all(
    claims.filter((c) => !fresh.some((f) => f.claim === c)).map((c) => finish(c, { state: 'cancelled' })),
  );
  if (!active || !fresh.length) return;
  stats.attempts++;
  // From here on, a lost response or a failed write must never authorize a replay.
  const result = await deliver(
    user,
    active,
    fresh.map((f) => f.notice),
  );
  if (result.state === 'sent') stats.accepted++;
  await Promise.all(fresh.map((f) => finish(f.claim, result)));
}

export async function POST(req: Request) {
  if (
    !live() ||
    process.env.MK_BACKGROUND !== 'on' ||
    new URL(req.url).hostname !== 'milekeeper.vercel.app' ||
    !matches(process.env.MK_NOTIFICATION_SECRET, req.headers.get('x-mk-secret'))
  )
    return new Response(null, { status: 403 });
  const stats = counters();
  try {
    const db = createAdminClient();
    const { count } = await db
      .from('mk_delivery')
      .update({ state: 'unknown', retry_at: null, updated_at: new Date().toISOString() }, { count: 'exact' })
      .eq('state', 'sending')
      .lt('updated_at', new Date(Date.now() - 600000).toISOString())
      .throwOnError();
    stats.stale = count ?? 0;
    const { data } = await db.from('mk_preferences').select('*').throwOnError();
    for (const p of data as Account[]) {
      stats.accounts++;
      try {
        for (const target of await targets(p.user_id)) {
          stats.targets++;
          try {
            await sendFor(p.user_id, target, stats);
          } catch {
            stats.errors++;
          }
        }
      } catch {
        stats.errors++;
      }
    }
  } catch {
    stats.errors++;
  }
  return Response.json(stats, { status: stats.errors ? 503 : 200 });
}
