'use client';

import { useEffect, useState } from 'react';
import { listOdometerEntries } from '@/lib/actions/odometerActions';
import type { OdometerEntry } from '@/lib/db/types';
import { suggestMileage } from '@/lib/service/replacementMileage';
import { getAppNow } from '@/lib/appNow';
import { toDateTimeLocalValue, fromDateTimeLocalValue } from '@/lib/time/datetimeLocal';
import { useCopy } from '@/lib/i18n/client';

export function useReplacement(active: boolean) {
  const [entries, setEntries] = useState<OdometerEntry[]>([]);
  const [date, setDate] = useState('');
  const [manual, setManual] = useState<string | null>(null);
  const { locale } = useCopy();
  useEffect(() => {
    if (!active) return;
    let current = true;
    setManual(null);
    setDate(toDateTimeLocalValue(getAppNow()));
    setEntries([]);
    listOdometerEntries()
      .then((rows) => {
        if (current) setEntries(rows);
      })
      .catch(() => {
        /* manual entry remains available */
      });
    return () => {
      current = false;
    };
  }, [active]);
  const at = date ? fromDateTimeLocalValue(date) : new Date(NaN);
  const suggestion = active && manual === null && date ? suggestMileage(entries, at, getAppNow()) : null;
  const source = suggestion?.mileageSource ?? 'manual';
  const label =
    locale === 'en'
      ? {
          actual: 'Odometer reading',
          interpolated: '≈ Between readings',
          estimated: '≈ Estimated',
          manual: 'Manual entry',
        }
      : {
          actual: 'По одометру',
          interpolated: '≈ Между показаниями',
          estimated: '≈ По среднему пробегу',
          manual: 'Вручную',
        };
  return {
    date,
    setDate,
    at,
    manual: setManual,
    value: manual ?? String(suggestion?.mileageKm ?? ''),
    source,
    label: label[source],
  };
}
