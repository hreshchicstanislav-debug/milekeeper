import { it, expect, vi, beforeEach, afterEach } from 'vitest';
const mocks = vi.hoisted(() => ({ send: vi.fn(), remove: vi.fn(), link: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('web-push', () => ({ sendNotification: mocks.send }));
vi.mock('../supabase/adminClient', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const query = {
        eq: () => query,
        gt: () => query,
        is: mocks.link,
        throwOnError: async () => ({}),
        delete: () => {
          mocks.remove(table);
          return query;
        },
        update: () => query,
      };
      return query;
    },
  }),
}));
import { deliver, validEndpoint } from './server';
import { POST } from '../../app/api/notifications/telegram/route';
import { POST as cron } from '../../app/api/notifications/cron/route';

const device = { endpoint: 'https://web.push.apple.com/test', keys: { p256dh: 'test', auth: 'test' } };
const notice = { stage: 'due', text: 'Service due', cycle: 'test', slot: 'test', path: '/en/items/abc' };
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn());
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('MK_CHANNELS', 'on');
  vi.stubEnv('MK_WEBHOOK_SECRET', 'fixture');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it.each([
  'http://web.push.apple.com/test',
  'https://web.push.apple.com.invalid/',
  'https://localhost/',
  'https://example.com@web.push.apple.com/',
])('restricts push endpoint %s', (url) => expect(validEndpoint(url)).toBe(false));
it.each([404, 410, 429, 500, 0])('handles push failure %i', async (statusCode) => {
  mocks.send.mockRejectedValueOnce({ statusCode });
  const result = await deliver('user', { id: 'test', device }, [notice]);
  expect(result.state).toBe(statusCode === 0 ? 'unknown' : statusCode >= 429 ? 'retry' : 'failed');
  expect(mocks.remove).toHaveBeenCalledTimes([404, 410].includes(statusCode) ? 1 : 0);
});
it('unlinks a blocked bot', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error_code: 403 }, { status: 403 }));
  expect((await deliver('user', { id: 'tg', chat: 1 }, [notice])).state).toBe('failed');
  expect(mocks.remove).toHaveBeenCalledWith('mk_telegram');
});
it('honors provider retry after', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({ error_code: 429, parameters: { retry_after: 3600 } }, { status: 429 }),
  );
  const result = await deliver('user', { id: 'tg', chat: 1 }, [notice]);
  expect(Date.parse(result.retry_at!)).toBeGreaterThan(Date.now() + 3500000);
});
const request = (type = 'private', key = 'fixture') =>
  new Request('https://example.invalid/', {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': key },
    body: JSON.stringify({
      update_id: 27,
      message: { chat: { type, id: 5 }, from: { id: 5 }, text: '/start ' + 'a'.repeat(43) },
    }),
  });
it('rejects incorrect webhook secret and non-private chats', async () => {
  expect((await POST(request('private', 'invalid'))).status).toBe(403);
  expect((await POST(request('group'))).status).toBe(204);
  expect(mocks.link).not.toHaveBeenCalled();
});
it('only starts pending confirmation, with no automatic send', async () => {
  mocks.link.mockResolvedValueOnce({ error: null });
  await POST(request());
  expect(mocks.link).toHaveBeenCalledWith('pending_id', null);
  expect(fetch).not.toHaveBeenCalled();
});
it('disables background delivery by default and blocks Preview', async () => {
  expect((await cron(request())).status).toBe(403);
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('MK_BACKGROUND', 'on');
  expect((await POST(request())).status).toBe(403);
  expect((await cron(request())).status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
});

it('combines verification with the regular odometer reminder in one message', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: true }));
  const result = await deliver('user', { id: 'tg', chat: 1 }, [
    { ...notice, stage: 'verify', path: '/?mileage=1', text: 'Filter · Update odometer' },
    { ...notice, stage: 'reading', path: '/?mileage=1', text: 'Update odometer' },
  ]);
  expect(result.state).toBe('sent');
  expect(fetch).toHaveBeenCalledOnce();
  const payload = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
  expect(payload.text.match(/Update odometer/g)).toHaveLength(1);
  expect(payload.reply_markup.inline_keyboard[0][0].url).toBe('https://milekeeper.vercel.app/?mileage=1');
});
