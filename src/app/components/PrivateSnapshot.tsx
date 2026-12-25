'use client';

import { useLayoutEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useCopy } from '@/lib/i18n/client';
import { civilDay } from '@/lib/time/calendar';
import { getBrowserSession } from '@/lib/auth/browserSession';

// The router owns the RSC segments. This module stores no page data. Remember
// the first display of each revision, since Back may restore an expired entry.
const deadlines = new Map<number, number>();
let owner: string | undefined;
let browserUser: string | undefined;

export function lockPrivateView() {
  document.documentElement?.setAttribute('data-session-locked', '');
}

export function observeUser(id: string) {
  browserUser = id;
  if (owner && id !== owner) lockPrivateView();
}

export function confirmUser() {
  if (owner && browserUser && owner !== browserUser) {
    // A new document discards the previous account's entire router cache.
    location.reload();
    return;
  }
  document.documentElement?.removeAttribute?.('data-session-locked');
}

export function discardRejectedSession(login: string) {
  lockPrivateView();
  // Only a live editor justifies keeping a locked document for same-account
  // recovery. Otherwise discard the previous RSC tree, including Back entries.
  if (owner && !hasDraft()) {
    const next = location.pathname + location.search;
    window.location.replace(login + '?reauth=1&next=' + encodeURIComponent(next));
  }
}

function hasDraft() {
  return !!document.querySelector('dialog.modal-sheet[open], .mk-editor[open], form:focus-within');
}

export function PrivateSnapshot({ userId, revision, zone }: {
  userId: string;
  revision: number;
  zone?: string;
}) {
  const router = useRouter();
  const { t } = useCopy();
  const [pending, start] = useTransition();
  const [waiting, setWaiting] = useState<number | null>(null);

  useLayoutEffect(() => {
    if (owner && owner !== userId) {
      lockPrivateView();
      location.reload();
      return;
    }
    owner = userId;
    if (browserUser && browserUser !== owner) {
      lockPrivateView();
      if (getBrowserSession().state.phase === 'authed') confirmUser();
    }

    const now = new Date();
    // Use the server clock for the initial calendar boundary. A device with
    // an incorrect date must never trigger a loop of immediate refreshes.
    const at = new Date(revision);
    const midnight = zone && civilDay(new Date(revision + 60_000), zone) !== civilDay(at, zone);
    const ttl = midnight ? 60_000 - at.getUTCSeconds() * 1000 - at.getUTCMilliseconds() : 60_000;
    const deadline = deadlines.get(revision) ?? +now + ttl;
    if (deadlines.size >= 128) deadlines.delete(deadlines.keys().next().value!);
    deadlines.set(revision, deadline);
    let timer: ReturnType<typeof setTimeout>;
    let requested = false;
    function check() {
      if (requested || document.hidden) return;
      if (getBrowserSession().state.phase !== 'authed' || hasDraft()) {
        setWaiting(revision);
        timer = setTimeout(check, 1000);
        return;
      }
      requested = true;
      setWaiting(null);
      start(() => router.refresh());
    }
    function resume() {
      clearTimeout(timer);
      check();
    }
    timer = setTimeout(check, Math.min(60_000, Math.max(0, deadline - Date.now())));
    window.addEventListener('mk-resume', resume);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('mk-resume', resume);
    };
  }, [revision, router, userId, zone]);

  return pending || waiting === revision ? <span role="status" data-pending="true" aria-label={t('Загрузка…')} /> : null;
}
