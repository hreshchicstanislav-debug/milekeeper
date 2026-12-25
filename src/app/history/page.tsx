import { getServerNow } from '@/lib/time/serverNow';
import { PrivateSnapshot } from '@/app/components/PrivateSnapshot';
import { requireCurrentUserId } from '@/lib/supabase/rlsServerClient';
import AddMileageForm from '../components/AddMileageForm';
import { getCopy } from '@/lib/i18n/server';
import { listOdometerEntries } from '@/lib/actions/odometerActions';
import Link from 'next/link';
import { LocalDateTime } from '@/app/components/LocalDateTime';
import DeleteLatestMileageButton from './components/DeleteLatestMileageButton';
import EditLatestMileageButton from './components/EditLatestMileageButton';
import { positiveMileageDelta } from '@/lib/mileage/mileageGain';

/**
 * Pick the latest entry from an already-loaded list.
 *
 * Reproduces exactly what `getLatestOdometerEntry()` asked the database for —
 * `ORDER BY occurred_at DESC, mileage_km DESC LIMIT 1` — so the tie-break between two
 * entries sharing the same `occurred_at` stays identical. `listOdometerEntries()` only
 * orders by `occurred_at DESC`, so `entries[0]` alone would not be equivalent.
 */
function pickLatestEntry<T extends { occurred_at: string; mileage_km: number }>(
  entries: T[]
): T | null {
  if (entries.length === 0) {
    return null;
  }
  return entries.reduce((latest, entry) => {
    const delta = new Date(entry.occurred_at).getTime() - new Date(latest.occurred_at).getTime();
    if (delta > 0) return entry;
    if (delta === 0 && entry.mileage_km > latest.mileage_km) return entry;
    return latest;
  });
}

// Reuse visited RSC segments in this tab only. Writes invalidate the root layout.
export const unstable_dynamicStaleTime = 60;

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ limit?: string }> }) {
  const { limit } = await searchParams;
  const visible = limit && /^\d+$/.test(limit) ? Math.max(50, Number(limit)) : 50;
  const { RU, formatNumber, path, t } = await getCopy();
  // One query instead of two: the latest entry is derived from the list we already load,
  // which removes a second round-trip to Supabase (auth + select) from this page.
  // One lookahead row keeps the gain correct at a page boundary.
  const entries = await listOdometerEntries(visible + 1);
  const latestEntry = pickLatestEntry(entries);

  return (
    <>
      <PrivateSnapshot userId={await requireCurrentUserId()} revision={+(await getServerNow())} />
      <div className="page-content">
        <h2>{t('Показания одометра')}</h2>
        {entries.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state-message">{RU.history.emptyMessage}</p>
          </div>
        ) : (
          <>
            <div className="history-list-group">
              <div className="panel history-list">
                {entries.slice(0, visible).map((entry, index) => {
                  const previousEntry = entries[index + 1];
                  // Backdated readings can make the difference zero or negative:
                  // such a difference is not a gain, so it is not shown with "+".
                  const deltaKm = positiveMileageDelta(entry.mileage_km, previousEntry?.mileage_km);

                  return (
                    <div key={entry.id} className={`history-row ${index === entries.length - 1 ? 'last' : ''}`}>
                      <div className="row data">
                        <small className="history-date"><LocalDateTime iso={entry.occurred_at} compact /></small>
                        <b className="history-mileage">
                          {formatNumber(entry.mileage_km)} {RU.common.km}
                          {deltaKm !== null && <small className="history-delta">+{formatNumber(deltaKm)} {RU.common.km}</small>}
                          {previousEntry?.mileage_km === entry.mileage_km && <small>{t('Пробег не изменился')}</small>}
                        </b>
                      </div>
                      {latestEntry && latestEntry.id === entry.id && <details className="history-actions">
                        <summary>{t('Действия с замером')}</summary>
                        <EditLatestMileageButton latestEntry={latestEntry} />
                        <DeleteLatestMileageButton latestEntry={latestEntry} />
                      </details>}
                      {entry.note && (
                        <div className="history-note">{entry.note}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            {entries.length > visible && (
              <Link className="btn-secondary history-more" scroll={false} prefetch={false} replace
                href={path('/history') + '?limit=' + (visible + 50)}>{t('Показать ещё')}</Link>
            )}
          </>
        )}
        <AddMileageForm lastMileageKm={latestEntry?.mileage_km} latestReadingAt={latestEntry?.occurred_at} />
      </div>
    </>
  );
}
