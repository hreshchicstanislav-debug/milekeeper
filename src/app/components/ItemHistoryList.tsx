'use client';

import Link from 'next/link';
import { listOdometerEntries } from '@/lib/actions/odometerActions';
import { replacementConflict } from '@/lib/service/replacementMileage';
import { changeReplacement } from '@/lib/actions/serviceActions';
import { toDateTimeLocalValue } from '@/lib/time/datetimeLocal';
import { useState, useMemo, useRef, useEffect } from 'react';
import { useCopy, useHydrated } from '@/lib/i18n/client';
import { LocalDateTime } from '@/app/components/LocalDateTime';
import type { ServiceEvent } from '@/lib/db/types';
import { buildItemHistory, type ReplacementInterval } from '@/lib/service/replacementIntervals';

/**
 * Replacement history of one item, shared by the details sheet (/items) and the
 * details page (/items/[id]).
 *
 * @param events Newest first, loaded with `limit=ITEM_HISTORY_FETCH_LIMIT` — the extra
 *               record is not shown and only supplies the predecessor of the oldest row.
 */
export default function ItemHistoryList({
  events,
  visible,
  onChange,
}: {
  events: ServiceEvent[];
  visible?: number;
  onChange?: () => void;
}) {
  const { RU, formatNumber, t, path } = useCopy();
  const { rows, hasMore } = useMemo(() => buildItemHistory(events, { visible }), [events, visible]);

  const intervalText = (interval: ReplacementInterval): string | null => {
    switch (interval.kind) {
      case 'interval':
        return RU.items.intervalBetween.replace('{value}', formatNumber(interval.km));
      case 'same-mileage':
        return RU.items.intervalSameMileage;
      case 'decreased':
        return RU.items.intervalDecreased;
      default:
        return null;
    }
  };

  return (
    <>
      <ul className="item-history-list">
        {rows.map(({ event, interval }, index) => {
          const previous = events[index + 1];
          const text = event.review || previous?.review ? null : intervalText(interval);
          const approximate = [event, previous].some(row =>
            row?.mileage_source === 'estimated' || row?.mileage_source === 'interpolated');
          return (
            <li id={`event-${event.id}`} key={event.id} className="item-history-row">
              <span className="item-history-date">
                <LocalDateTime iso={event.occurred_at} />
              </span>
              <span className="item-history-mileage">
                {(event.mileage_source === 'estimated' || event.mileage_source === 'interpolated') && '≈ '}
                {formatNumber(event.mileage_km)} {RU.common.km}
              </span>
              {event.note && <small>{event.note}</small>}
              {onChange && <ReplacementEditor event={event} changed={onChange} />}
              {text && (
                <span
                  className={`item-history-interval${interval.kind === 'interval' ? '' : ' item-history-interval-muted'}`}
                  data-interval={interval.kind}
                >
                  {approximate && '≈ '}{text}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {hasMore && (visible ?
        <Link className="btn-secondary history-more" replace scroll={false} prefetch={false}
          href={path('/items/' + events[0].service_item_id) + '?limit=' + (visible + 10)}>{t('Показать ещё')}</Link>
        : <div className="item-history-hint">{RU.items.showAllHistoryHint}</div>)}
    </>
  );
}

function ReplacementEditor({ event, changed }: { event: ServiceEvent; changed: () => void }) {
  const { t, locale, formatNumber, RU } = useCopy();
  const hydrated = useHydrated();
  const lock = useRef(false);
  const panel = useRef<HTMLDetailsElement>(null);
  const review = event.review;
  useEffect(() => {
    const el = panel.current;
    if (review && el && location.hash === '#event-' + event.id) {
      el.open = true;
      el.scrollIntoView({ block: 'start' });
    }
  }, [event.id, review]);
  const [busy, setBusy] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState('');
  const initial = toDateTimeLocalValue(new Date(event.occurred_at));
  async function save(form: FormData | 'accept' | null) {
    if (lock.current || (!form && !confirm([t('Удалить эту замену?'), initial, formatNumber(event.mileage_km) + ' ' + RU.common.km].join(' · ')))) return;
    setAccepting(form === 'accept');
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      if (form === 'accept') {
        await changeReplacement(event, 'accept');
        if (panel.current) panel.current.open = false;
        changed();
        return;
      }
      const date = String(form?.get('at')),
        km = Number(form?.get('km'));
      const untouched = date === initial;
      if (form && (!untouched || km !== event.mileage_km)) {
        const conflict = replacementConflict(
          await listOdometerEntries(),
          new Date(untouched ? event.occurred_at : date),
          km,
          locale,
        );
        if (conflict) {
          setError(conflict);
          return;
        }
      }
      await changeReplacement(
        event,
        form
          ? {
              occurredAt: untouched ? event.occurred_at : new Date(date).toISOString(),
              mileageKm: km,
              note: String(form.get('note')),
            }
          : null,
      );
      if (panel.current) panel.current.open = false;
      changed();
    } catch {
      setError(t('Сохранение не подтверждено. Проверьте запись перед повтором.'));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <details ref={panel} className="mk-editor" key={event.occurred_at + event.mileage_km + event.note}>
      <summary>{review ? review.approximate ? t('Уточнить пробег замены') : t('Сверьте пробег замены') : t('Изменить')}</summary>
      {review && <div className="review-note">
        <p>{review.approximate ? t('Оценка не совпадает с показаниями одометра.') :
          t('Сверьте запись с показаниями одометра.')}</p>
        {[review.lo, review.hi].map((anchor, i) => anchor && <div key={i}>
          <LocalDateTime iso={new Date(anchor.at).toISOString()} /> · {i ? '≤' : '≥'} {formatNumber(anchor.km)} {RU.common.km}
        </div>)}
        {review.suggested !== null && <>
          <p>{t('По времени между замерами')}<br />
            ≈ {formatNumber(event.mileage_km)} → <strong>≈ {formatNumber(review.suggested)} {RU.common.km}</strong>
          </p>
          {error && accepting && <p role="alert" ref={el => { el?.scrollIntoView({ block: 'center' }); }}>{error}</p>}
          <button className="btn-primary" type="button" disabled={busy} onClick={() => save('accept')}>
            {t('Принять оценку')}
          </button>
        </>}
        <button className="btn-secondary" type="button" disabled={busy}
          onClick={() => { if (panel.current) panel.current.open = false; }}>{t('Позже')}</button>
        <p>{t('Введите фактический пробег в пределах показаний.')}</p>
      </div>}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(new FormData(e.currentTarget));
        }}
      >
        <label>
          {t('Дата')}
          <input name="at" required type="datetime-local" key={String(hydrated)} defaultValue={hydrated ? initial : ''} />
        </label>
        <label>
          {t('Пробег, км')}
          <input name="km" type="number" min="0" required defaultValue={event.mileage_km} />
        </label>
        <label>
          {t('Примечание')}
          <input name="note" defaultValue={event.note ?? ''} />
        </label>
        {error && !accepting && <p role="alert" ref={el => { el?.scrollIntoView({ block: 'center' }); }}>{error}</p>}
        <button className="btn-primary" disabled={busy}>
          {t('Сохранить')}
        </button>
        <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => { if (panel.current) { panel.current.open = false; panel.current.querySelector('summary')?.focus(); } }}>
          {t('Отмена')}
        </button>
        <button className="delete-item-button" type="button" disabled={busy} onClick={() => save(null)}>
          {t('Удалить')}
        </button>
      </form>
    </details>
  );
}
