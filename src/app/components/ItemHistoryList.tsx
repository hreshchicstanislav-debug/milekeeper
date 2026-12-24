'use client';

import { listOdometerEntries } from '@/lib/actions/odometerActions';
import { replacementConflict } from '@/lib/service/replacementMileage';
import { changeReplacement } from '@/lib/actions/serviceActions';
import { toDateTimeLocalValue } from '@/lib/time/datetimeLocal';
import { useState, useMemo } from 'react';
import { useCopy } from '@/lib/i18n/client';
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
  onChange,
}: {
  events: ServiceEvent[];
  onChange?: () => void;
}) {
  const { RU, formatNumber } = useCopy();
  const { rows, hasMore } = useMemo(() => buildItemHistory(events), [events]);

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
        {rows.map(({ event, interval }) => {
          const text = intervalText(interval);
          return (
            <li key={event.id} className="item-history-row">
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
                  {text}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {hasMore && <div className="item-history-hint">{RU.items.showAllHistoryHint}</div>}
    </>
  );
}

function ReplacementEditor({ event, changed }: { event: ServiceEvent; changed: () => void }) {
  const { t, locale } = useCopy();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const initial = toDateTimeLocalValue(new Date(event.occurred_at));
  async function save(form: FormData | null) {
    if (busy || (!form && !confirm(t('Удалить эту замену?')))) return;
    setBusy(true);
    setError('');
    try {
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
        event.id,
        event.service_item_id,
        form
          ? {
              occurredAt: untouched ? event.occurred_at : new Date(date).toISOString(),
              mileageKm: km,
              note: String(form.get('note')),
              mileageSource:
                untouched && km === event.mileage_km ? (event.mileage_source ?? 'manual') : 'manual',
            }
          : null,
      );
      changed();
    } catch {
      setError(t('Проверьте данные и повторите попытку'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="mk-editor" key={event.occurred_at + event.mileage_km + event.note}>
      <summary>{t('Изменить')}</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(new FormData(e.currentTarget));
        }}
      >
        <label>
          {t('Дата')}
          <input name="at" required type="datetime-local" defaultValue={initial} />
        </label>
        <label>
          {t('Пробег, км')}
          <input name="km" type="number" min="0" required defaultValue={event.mileage_km} />
        </label>
        <label>
          {t('Примечание')}
          <input name="note" defaultValue={event.note ?? ''} />
        </label>
        <button className="btn-primary" disabled={busy}>
          {t('Сохранить')}
        </button>
        <button className="btn-secondary" type="button" disabled={busy} onClick={() => save(null)}>
          {t('Удалить')}
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
    </details>
  );
}
