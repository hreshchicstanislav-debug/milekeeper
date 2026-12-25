import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PrivateSnapshot, confirmUser, discardRejectedSession, observeUser } from '../PrivateSnapshot';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/' }));
vi.mock('@/lib/auth/browserSession', () => ({ getBrowserSession: () => ({ state: { phase: 'authed' } }) }));

let tree: ReactTestRenderer;
const root = { setAttribute: vi.fn(), removeAttribute: vi.fn() };
const reload = vi.fn();
const editor = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', { documentElement: root, querySelector: editor, hidden: false });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('location', { reload });
  observeUser('first');
});
afterEach(async () => {
  await act(async () => tree.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function mount(time: string) {
  vi.setSystemTime(new Date(time));
  await act(async () => {
    tree = create(<PrivateSnapshot userId="first" revision={Date.now()} zone="Asia/Almaty" />);
  });
}
it('locks the old view synchronously and discards the router on verified account change', async () => {
  await mount('2026-01-01T00:00Z');
  confirmUser();
  expect(reload).not.toHaveBeenCalled();
  observeUser('second');
  expect(root.setAttribute).toHaveBeenCalledWith('data-session-locked', '');
  expect(reload).not.toHaveBeenCalled();
  confirmUser();
  expect(reload).toHaveBeenCalledOnce();
});
it('refreshes at midnight in the service zone even within the 60 second window', async () => {
  await mount('2026-01-01T18:59:58Z');
  await act(async () => { await vi.advanceTimersByTimeAsync(1999); });
  expect(router.refresh).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(router.refresh).toHaveBeenCalledOnce();
});
it('defers resume behind a draft and refreshes only once after the editor closes', async () => {
  await mount('2026-01-02T00:00Z');
  editor.mockReturnValue({});
  await act(async () => {
    window.dispatchEvent(new Event('mk-resume'));
    window.dispatchEvent(new Event('mk-resume'));
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(router.refresh).not.toHaveBeenCalled();
  editor.mockReturnValue(null);
  await act(async () => { await vi.advanceTimersByTimeAsync(61000); });
  expect(router.refresh).toHaveBeenCalledOnce();
});

it('discards rejected private views unless a draft needs same-account recovery', async () => {
  await mount('2026-01-03T00:00Z');
  const replace = vi.fn();
  vi.stubGlobal('location', { pathname: '/en/items', search: '' });
  Object.assign(window, { location: { replace } });
  editor.mockReturnValue({});
  discardRejectedSession('/en/login');
  expect(replace).not.toHaveBeenCalled();
  editor.mockReturnValue(null);
  discardRejectedSession('/en/login');
  expect(replace).toHaveBeenCalledWith('/en/login?reauth=1&next=%2Fen%2Fitems');
});
