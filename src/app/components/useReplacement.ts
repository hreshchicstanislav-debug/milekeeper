'use client';

import { useEffect, useState } from 'react';
import { listOdometerEntries } from '@/lib/actions/odometerActions';
import type { OdometerEntry } from '@/lib/db/types';
import { parseMileageInput } from '@/lib/utils/numberFormat';
import { replacementConflict, suggestMileage } from '@/lib/service/replacementMileage';
import { getAppNow } from '@/lib/appNow';
import { toDateTimeLocalValue, fromDateTimeLocalValue } from '@/lib/time/datetimeLocal';
import { useCopy } from '@/lib/i18n/client';

export function useReplacement(active: boolean) {
  const [entries, setEntries] = useState<OdometerEntry[]>([]);
  const [date, setLocalDate] = useState('');
  const [instant, setInstant] = useState<Date | null>(null);
  function setDate(value: string) {
    setInstant(null);
    setLocalDate(value);
  }
  const [manual, setManual] = useState<string | null>(null);
  const { locale } = useCopy();
  useEffect(() => {
    if (!active) return;
    let current = true;
    setManual(null);
    // Keep sub-minute precision until the owner actually edits the date.
    const opened = getAppNow();
    setInstant(opened);
    setLocalDate(toDateTimeLocalValue(opened));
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
  const at = instant ?? (date ? fromDateTimeLocalValue(date) : new Date(NaN));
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
  const value = manual ?? String(suggestion?.mileageKm ?? '');
  const km = parseMileageInput(value);
  return {
    conflict: km === null || km <= 0 ? null : replacementConflict(entries, at, km, locale),
    date,
    setDate,
    at,
    manual: setManual,
    value,
    source,
    label: label[source],
  };
}
