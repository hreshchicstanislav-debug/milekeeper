'use client';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useCopy } from '@/lib/i18n/client';
import { labels } from '@/lib/notifications/copy';
import { subscription } from '@/lib/notifications/browser';
import { defaults, type Preferences } from '@/lib/notifications/plan';

type State = {
  issues?: { channel: string; state: string }[];
  settings: Preferences & { user_id?: string };
  telegram?: boolean;
  linked?: boolean;
  pending?: string;
  challenge?: string;
  push?: boolean;
  subscribed?: boolean;
};
export default function Notifications({ onDraft }: { onDraft: (dirty: boolean) => void }) {
  const { locale, t } = useCopy(),
    copy = labels[locale],
    router = useRouter();
  const [state, set] = useState<State>(),
    [link, setLink] = useState('');
  const [busy, wait] = useState(false),
    [message, show] = useState('');
  const [p, change] = useState(defaults);
  const requested = useRef(false);
  const load = useEffectEvent(() => void run('status'));
  useEffect(() => {
    if (!requested.current) {
      requested.current = true;
      load();
    }
  }, []);
  async function run(action: string, channel?: string) {
    if (busy) return;
    wait(true);
    show('');
    try {
      if (action === 'subscribe') {
        if ((await Notification.requestPermission()) !== 'granted') {
          show(copy.denied);
          return;
        }
        await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        const reg = await navigator.serviceWorker.ready;
        await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: Uint8Array.from(
            atob(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!.replace(/-/g, '+').replace(/_/g, '/')),
            (c) => c.charCodeAt(0),
          ),
        });
      }
      const sub = await subscription().catch(error => {
        if (action === 'status') return null;
        throw error;
      });
      const response = await fetch('/api/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          channel,
          value: { ...p, locale },
          locale,
          challenge: state?.challenge,
          subscription: action === 'subscribe' ? sub : undefined,
          endpoint: sub?.endpoint,
        }),
      });
      if (response.status === 429 && action === 'test') {
        show(copy.limited);
        return;
      }
      if (!response.ok) throw Error();
      const result = await response.json();
      if (result.link) {
        setLink(result.link);
        return;
      }
      if (action === 'unsubscribe') {
        await sub?.unsubscribe();
        localStorage.removeItem('mk-device-owner');
      }
      if (action === 'subscribe' && result.subscribed)
        localStorage.setItem('mk-device-owner', result.settings.user_id);
      if (action === 'confirm' || action === 'unlink') setLink('');
      set(result);
      if (!state || action === 'save') change(result.settings);
      if (action === 'save') {
        onDraft(false);
        show(copy.saved);
        router.refresh();
      }
      if (action === 'test') show(copy.sent);
    } catch {
      show(copy.error);
    } finally {
      wait(false);
    }
  }
  const supported =
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    'Notification' in window &&
    'serviceWorker' in navigator;
  return (
    <section className="mk-settings">
      <h2>{t('Уведомления')}</h2>
      {state && <p>{t('Подключено')} · {Number(!!state.linked) + Number(!!state.subscribed)} / 2</p>}
      {state && <p className="channel-summary">
        Telegram · {state.linked ? copy.connected : state.telegram ? t('Не подключено') : copy.disabled}<br />
        Web Push · {state.subscribed ? copy.connected : state.push && supported ? t('Не подключено') : copy.disabled}
      </p>}
      {!state && !busy && <button className="btn-secondary" onClick={() => run('status')}>{t('Повторить')}</button>}
      {state && (
        <fieldset disabled={busy}>
          <form
            onChange={() => onDraft(true)}
            onSubmit={(e) => {
              e.preventDefault();
              void run('save');
            }}
          >
            {(['mileage_days', 'repeat_days', 'overdue_days'] as const).map((key, i) => (
              <label key={key}>
                {[copy.days, copy.repeat, copy.overdue][i]}
                <input
                  type="number"
                  min="1"
                  max="365"
                  required
                  value={p[key] || ''}
                  onChange={(e) => change({ ...p, [key]: Number(e.target.value) })}
                />
              </label>
            ))}
            <label>
              {copy.time}
              <input
                type="time"
                required
                value={p.send_at}
                onChange={(e) => change({ ...p, send_at: e.target.value })}
              />
            </label>
            <label>
              {copy.zone}
              <select value={p.zone} onChange={(e) => change({ ...p, zone: e.target.value })}>
                {['UTC', ...Intl.supportedValuesOf('timeZone')].map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={p.warn}
                onChange={(e) => change({ ...p, warn: e.target.checked })}
              />{' '}
              {copy.soon}
            </label>
            <label>
              <input
                type="checkbox"
                checked={p.due}
                onChange={(e) => change({ ...p, due: e.target.checked })}
              />{' '}
              {copy.due}
            </label>
            <button className="btn-primary">{t('Сохранить')}</button>
          </form>
          <p>{copy.optIn}</p>
          {state.issues?.map(({ channel, state }) => (
            <p key={channel} role="status">
              {channel} · {state === 'unknown' ? copy.unknown : state === 'retry' ? copy.retry : copy.failed}
            </p>
          ))}
          <h3>Telegram</h3>
          {!state.telegram ? (
            <p>{copy.disabled}</p>
          ) : (
            <>
              {state.linked ? (
                <>
                  <p>{copy.connected}</p>
                  <button className="btn-secondary" onClick={() => run('test', 'tg')}>
                    {copy.test}
                  </button>
                </>
              ) : (
                <button className="btn-secondary" onClick={() => run('link')}>
                  {copy.link}
                </button>
              )}
              {link && (
                <p>
                  <a href={link} rel="noreferrer" target="_blank">
                    {copy.open}
                  </a>
                  <br />
                  {copy.start}
                </p>
              )}
              {!state.linked && (
                <button className="btn-secondary" onClick={() => run('status')}>
                  {copy.check}
                </button>
              )}
              {state.pending && (
                <button className="btn-secondary" onClick={() => run('confirm')}>
                  {copy.confirm} · {state.pending}
                </button>
              )}
              {(state.linked || link || state.pending) && (
                <button className="btn-secondary" onClick={() => run('unlink')}>
                  {copy.off}
                </button>
              )}
            </>
          )}
          <h3>Web Push</h3>
          {state.subscribed ? <details><summary>{t('Помощь')}</summary>{copy.ios}</details> : <p>{copy.ios}</p>}
          {!state.push || !supported ? (
            <p>{copy.disabled}</p>
          ) : state.subscribed ? (
            <>
              <p>{copy.connected}</p>
              <button className="btn-secondary" onClick={() => run('test', 'push')}>
                {copy.test}
              </button>
              <button className="btn-secondary" onClick={() => run('unsubscribe')}>
                {copy.off}
              </button>
            </>
          ) : (
            <button className="btn-secondary" onClick={() => run('subscribe')}>
              {copy.push}
            </button>
          )}
        </fieldset>
      )}
      <p aria-live="polite">{busy ? '…' : message}</p>
    </section>
  );
}
