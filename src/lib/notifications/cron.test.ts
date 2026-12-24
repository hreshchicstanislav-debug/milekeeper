import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaults, type Receipt } from './plan';
import { POST } from '../../app/api/notifications/cron/route';
vi.mock('server-only', () => ({}));

const now = '2026-12-24T07:00:00Z';
const run = () =>
  POST(
    new Request('https://milekeeper.vercel.app/api/notifications/cron', {
      method: 'POST',
      headers: { 'x-mk-secret': 'test' },
    }),
  );
const prefs = { ...defaults, warn: false, user_id: 'fixture' };
const first = { id: 'a', occurred_at: '2026-12-23T07:00:00Z', service_item_id: 'i', mileage_km: 200 };
const part = { id: 'i', title: 'Test', interval_days: 1, is_active: true, notify_before_days: 1 };
type Row = Receipt & { attempts: number };
let log: Row[], calls: number, stage: string, active: boolean;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
  for (const [k, v] of Object.entries({
    SUPABASE_URL: 'https://db.invalid',
    SUPABASE_SERVICE_ROLE_KEY: 'local',
    VERCEL_ENV: 'production',
    MK_CHANNELS: 'on',
    MK_BACKGROUND: 'on',
    MK_NOTIFICATION_SECRET: 'test',
    TELEGRAM_BOT_TOKEN: 'fake',
  }))
    vi.stubEnv(k, v);
  log = [];
  calls = 0;
  stage = '';
  active = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, opts: RequestInit) => {
      const url = new URL(input);
      if (url.hostname === 'api.telegram.org') {
        calls++;
        if (stage === 'timeout') throw Error('offline');
        if (stage === '503' || stage === 'reading503') return new Response('unavailable', { status: 503 });
        if (stage === '429') return Response.json({ error_code: 429 }, { status: 429 });
        if (stage === '400') return Response.json({ error_code: 400 }, { status: 400 });
        if (stage === 'invalid') return new Response('invalid');
        return Response.json({ ok: true });
      }
      expect(url.hostname).toBe('db.invalid');
      const name = url.pathname.split('/').at(-1);
      const body = opts.body ? JSON.parse(String(opts.body)) : null;
      const claimed = log.some((h) => h.state === 'sending');
      switch (name) {
        case 'mk_preferences':
          if (claimed && stage === 'before')
            return Response.json({ message: 'unavailable' }, { status: 500 });
          return Response.json(url.searchParams.has('user_id') ? prefs : [prefs]);
        case 'mk_telegram':
          return Response.json(active && !(claimed && stage === 'off') ? { chat_id: 123 } : null);
        case 'mk_devices':
          return Response.json([]);
        case 'odometer_entries':
          return Response.json(
            stage.startsWith('reading')
              ? [
                  claimed && stage === 'reading'
                    ? { ...first, occurred_at: now, mileage_km: 300 }
                    : { ...first, occurred_at: '2026-12-10T07:00Z' },
                ]
              : [],
          );
        case 'service_items':
          return Response.json(stage.startsWith('reading') ? [] : [part]);
        case 'service_events':
          return Response.json(
            (claimed && stage === 'replaced') || stage === 'between'
              ? [first, { ...first, id: 'b', occurred_at: now }]
              : [first],
          );
        case 'mk_delivery': {
          if (!body) return Response.json(log);
          if (url.searchParams.get('updated_at')?.startsWith('lt.')) {
            let count = 0;
            for (const h of log)
              if (h.state === 'sending' && Date.parse(h.updated_at) < Date.now() - 600000) {
                Object.assign(h, body);
                count++;
              }
            return new Response(null, { status: 204, headers: { 'content-range': '*/' + count } });
          }
          if (stage === 'after') return Response.json({ message: 'write lost' }, { status: 500 });
          const h = log.find((r) => url.searchParams.get('stage') === 'eq.' + r.stage)!;
          Object.assign(h, body);
          return Response.json(h);
        }
        case 'mk_claim_digest': {
          if (claimed) return Response.json([]);
          const c = body.candidates[0];
          let h = log.find((r) => r.stage === c.stage && r.slot === c.slot);
          if (h && h.state !== 'retry') return Response.json([]);
          if (!h) {
            h = { ...c, attempts: 0 } as Row;
            log.push(h);
          }
          h.attempts++;
          h.state = 'sending';
          h.updated_at = new Date().toISOString();
          return Response.json([h]);
        }
        default:
          throw Error('unexpected test request');
      }
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it('counts a provider acceptance once under overlapping jobs', async () => {
  const replies = await Promise.all([run(), run()]);
  const stats = await Promise.all(replies.map((r) => r.json()));
  expect(stats.reduce((n, r) => n + r.accepted, 0)).toBe(1);
  expect(calls).toBe(1);
  expect(log[0].state).toBe('sent');
  expect(await (await run()).json()).toMatchObject({ targets: 1, attempts: 0, accepted: 0 });
});
it('shows zero targets without pretending to deliver', async () => {
  active = false;
  expect(await (await run()).json()).toMatchObject({ accounts: 1, targets: 0, accepted: 0, attempts: 0 });
});
it.each(['429', '503'])('four %s rejections then a current late notice', async (code) => {
  stage = code;
  for (let i = 1; i <= 4; i++) {
    await run();
    expect(log[0]).toMatchObject({ attempts: i, state: i === 4 ? 'failed' : 'retry' });
    await run();
    expect(calls).toBe(i);
    vi.setSystemTime(Date.now() + 900001);
  }
  stage = '';
  vi.setSystemTime(new Date('2026-12-25T07:00Z'));
  await run();
  expect(log[1]).toMatchObject({ stage: 'late', state: 'sent' });
  expect(calls).toBe(5);
});
it.each(['off', 'replaced', 'reading'])('cancels on %s while retrying', async (condition) => {
  stage = condition === 'reading' ? 'reading503' : '503';
  await run();
  vi.setSystemTime(Date.now() + 900001);
  stage = condition;
  await run();
  expect(calls).toBe(1);
  expect(log[0].state).toBe('cancelled');
});
it('requeues a definite pre-send failure', async () => {
  stage = 'before';
  expect((await run()).status).toBe(503);
  expect(log[0].state).toBe('retry');
  expect(calls).toBe(0);
});
it.each(['timeout', 'invalid', 'after'])('does not replay %s', async (failure) => {
  stage = failure;
  await run();
  stage = '';
  vi.setSystemTime(Date.now() + 660000);
  await run();
  expect(log[0].state).toBe('unknown');
  expect(calls).toBe(1);
});
it('clears backoff after permanent failure', async () => {
  stage = '503';
  await run();
  stage = '400';
  vi.setSystemTime(Date.now() + 900001);
  await run();
  expect(log[0]).toMatchObject({ state: 'failed', retry_at: null });
});

it('retires a retry if a new cycle was saved between runs', async () => {
  stage = '503';
  await run();
  stage = 'between';
  vi.setSystemTime(Date.now() + 900001);
  await run();
  expect(log[0].state).toBe('cancelled');
  expect(calls).toBe(1);
});
