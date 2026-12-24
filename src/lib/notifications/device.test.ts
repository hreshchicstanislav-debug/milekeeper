import { describe, expect, it, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { forgetDevice } from './browser';

afterEach(() => { vi.unstubAllGlobals(); });
describe('device lifetime', () => {
  it('revokes the browser subscription even if logout loses the network', async () => {
    const sub = { unsubscribe: vi.fn(), endpoint: 'https://example.invalid' };
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }),
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('offline')));
    vi.stubGlobal('localStorage', { removeItem: vi.fn() });
    await expect(forgetDevice()).rejects.toThrow('offline');
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
  });
  it('opens the local notification target only, without a fetch handler', () => {
    const handlers: Record<string, (event: unknown) => void> = {};
    const showNotification = vi.fn(),
      openWindow = vi.fn(),
      close = vi.fn();
    runInNewContext(readFileSync('public/sw.js', 'utf8'), {
      URL,
      self: {
        location: { origin: 'https://example.invalid' },
        addEventListener: (name: string, handler: (event: unknown) => void) => (handlers[name] = handler),
        registration: { showNotification },
        clients: { openWindow },
      },
    });
    expect(handlers.fetch).toBeUndefined();
    for (const path of ['https://external.invalid/', '/api/auth/sync', '/en/items/abc']) {
      handlers.push({ data: { json: () => ({ body: 'Reminder', path }) }, waitUntil: vi.fn() });
    }
    expect(showNotification).toHaveBeenCalledOnce();
    handlers.notificationclick({
      notification: { close, data: showNotification.mock.calls[0][1].data },
      waitUntil: vi.fn(),
    });
    expect(openWindow).toHaveBeenCalledWith('https://example.invalid/en/items/abc');
  });
});
