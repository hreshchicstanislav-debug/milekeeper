import { PrivateSnapshot } from '@/app/components/PrivateSnapshot';
import { requireCurrentUserId } from '@/lib/supabase/rlsServerClient';
import { reviewedEvent } from '@/lib/service/replacementMileage';
import { getCopy } from '@/lib/i18n/server';
import { getMaxMileageEntry, listOdometerEntries } from '@/lib/actions/odometerActions';
import { listMaintenance } from '@/lib/actions/serviceActions';

import { calculateDailyMileageRateToBe } from '@/lib/service/dailyMileageRateToBe';
import { calcServiceStatus } from '@/lib/service/calcServiceStatus';
import { computeEstimatedOdometer } from '@/lib/service/estimatedOdometer';
import { maintenanceRow, sortMaintenance } from '@/lib/service/maintenanceDisplay';
import {getServiceZone} from '@/lib/time/serviceZone';
import {getServerNow} from '@/lib/time/serverNow';
import AddMileageForm from './components/AddMileageForm';
import HomeSoonMaintenanceBlock from './components/HomeSoonMaintenanceBlock';
import HomeContentClient from './components/HomeContentClient';
import HomeGettingStarted from './components/HomeGettingStarted';
import { getGettingStartedStep } from '@/lib/home/gettingStarted';
import { time } from '@/lib/dev/timing';
import { startRequestScope, formatProfilerSummary } from '@/lib/dev/dbProfiler';
import Link from 'next/link';
import { LocalDateTime } from '@/app/components/LocalDateTime';
import { latestMileageGain } from '@/lib/mileage/mileageGain';
import { pickLatestReading } from '@/lib/mileage/readingChronology';

// Server responses are always private and dynamic.
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

let hasLoggedDevGuestMode = false;

function isDevGuestEnabled() {
  return process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_DEV_GUEST_MODE === '1';
}

function isNotAuthenticatedReason(reason: unknown) {
  return reason === 'Not authenticated' || (reason instanceof Error && reason.message === 'Not authenticated');
}

function toError(reason: unknown) {
  if (reason instanceof Error) {
    return reason;
  }
  if (typeof reason === 'string') {
    return new Error(reason);
  }
  return new Error('Unknown error');
}

function logDevGuestModeOnce() {
  if (process.env.NODE_ENV === 'production' || hasLoggedDevGuestMode) {
    return;
  }
  hasLoggedDevGuestMode = true;
  const rawValue = process.env.NEXT_PUBLIC_DEV_GUEST_MODE;
  console.log(
    `[dev-guest] enabled=${isDevGuestEnabled()} NEXT_PUBLIC_DEV_GUEST_MODE=${rawValue ?? '<unset>'}`
  );
}

// Reuse visited RSC segments in this tab only. Writes invalidate the root layout.
export const unstable_dynamicStaleTime = 60;

export default async function Home() {
  const { RU, t, formatNumber, path } = await getCopy();
  // Start DB profiler scope (dev-only)
  const profiler = startRequestScope('home');
  logDevGuestModeOnce();
  
  // Total timing for all data loading (dev-only)
  const totalStart = process.env.NODE_ENV !== 'production' ? performance.now() : 0;

  const zonePromise = getServiceZone();
  const devGuestEnabled = isDevGuestEnabled();
  let maxMileageEntry: Awaited<ReturnType<typeof getMaxMileageEntry>> = null;
  let odometerEntries: Awaited<ReturnType<typeof listOdometerEntries>> = [];
  let serviceItems: Awaited<ReturnType<typeof listMaintenance>>['items'] = [];
  let lastEventsMap: Awaited<ReturnType<typeof listMaintenance>>['lastEvents'] = {};

  // Phase 1: Load independent data in parallel (all start simultaneously)
  const phase1Results = await Promise.allSettled([
    time('home:load-odometer-max', () =>
      profiler.wrap('odometer:getMaxMileage', () => getMaxMileageEntry('Home'))
    ),
    time('home:load-odometer-entries', () =>
      profiler.wrap('odometer:list', () => listOdometerEntries())
    ),
    time('home:load-items', () =>
      profiler.wrap('service:items:list', () => listMaintenance())
    ),
  ]);

  const phase1Rejections = phase1Results.filter(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  );

  if (phase1Rejections.length === 0) {
    const [maxMileageEntryResult, odometerEntriesResult, serviceItemsResult] = phase1Results;
    if (
      maxMileageEntryResult.status === 'fulfilled' &&
      odometerEntriesResult.status === 'fulfilled' &&
      serviceItemsResult.status === 'fulfilled'
    ) {
      maxMileageEntry = maxMileageEntryResult.value;
      odometerEntries = odometerEntriesResult.value;
      serviceItems = serviceItemsResult.value.items;
      lastEventsMap = serviceItemsResult.value.lastEvents;
    }
  } else if (!devGuestEnabled) {
    throw toError(phase1Rejections[0].reason);
  } else {
    const firstNonAuthRejection = phase1Rejections.find(
      ({ reason }) => !isNotAuthenticatedReason(reason)
    );
    if (firstNonAuthRejection) {
      throw toError(firstNonAuthRejection.reason);
    }
    // Dev-guest mode: all phase-1 failures are auth-related, so continue with empty/null defaults.
  }

  // Log total timing and DB profiler summary (dev-only)
  if (process.env.NODE_ENV !== 'production') {
    const totalMs = performance.now() - totalStart;
    console.log(`Server  home:total: ${totalMs.toFixed(2)}ms`);
    const summary = profiler.summary();
    console.log(formatProfilerSummary(summary));
  }

  // Use canonical AppNow for all time-based calculations (TEST mode uses stored AppNow, LIVE uses real time)
  const appNow = await getServerNow();
  const zone = await zonePromise;

  // TO-BE: Compute daily mileage rate (30 elapsed days with a sparse-history anchor)
  const dailyRateResult = calculateDailyMileageRateToBe(odometerEntries, appNow);
  const dailyRate = dailyRateResult.dailyRate;
  const gettingStartedStep = getGettingStartedStep({
    loaded: phase1Rejections.length === 0,
    maxMileageEntry, odometerEntries, serviceItems, lastEventsMap, dailyRate,
  });

  // Estimated current odometer: last actual reading + elapsed calendar days * dailyRate.
  // This (not the raw last reading) is what every forecast below is based on, so that
  // maintenance estimates keep moving with time even without new manual input.
  const estimatedOdometer = computeEstimatedOdometer(maxMileageEntry, dailyRate, appNow, zone);
  // Gain between the two latest actual readings (never the estimate); hidden when ambiguous.
  const lastGain = latestMileageGain(odometerEntries, maxMileageEntry);
  const currentMileage = estimatedOdometer.estimatedKm;
  
  const entries = serviceItems.map(item => {
    const lastEvent = reviewedEvent(odometerEntries, lastEventsMap[item.id]);
    const result = calcServiceStatus({
      serviceItem: item, lastEvent, now: appNow, dailyKmRate: dailyRate,
      latestOdometerMileageKm: estimatedOdometer.lastActualKm,
      latestOdometerAt: estimatedOdometer.lastActualAt,
      estimatedKm: currentMileage, timeZone: estimatedOdometer.timeZone,
    });
    return { item, lastEvent, row: maintenanceRow(item, result, dailyRateResult) };
  });
  const rows = sortMaintenance(entries.filter(e => e.lastEvent && (!e.lastEvent.review || e.row.status !== 'UNKNOWN')).map(e => e.row));
  const compact = gettingStartedStep?.kind === 'replacement' && entries.some(e => e.lastEvent);
  const estimated = estimatedOdometer.isEstimated;

  return (
    <HomeContentClient>
      {!devGuestEnabled && <PrivateSnapshot userId={await requireCurrentUserId()} revision={+appNow} zone={zone} />}
      {maxMileageEntry && currentMileage !== null && <section className="mileage-card" data-testid="home-last-reading">
        <small>{estimated ? t('Расчётный пробег сейчас') : t('Показание одометра')}</small>
        <div className="mileage-value">
          {estimated && '≈ '}{formatNumber(currentMileage)} <span>{RU.common.km}</span>
        </div>
        <div className="fact row">
          <div><strong>{RU.home.lastMeasurement}</strong>
            <small><LocalDateTime iso={maxMileageEntry.occurred_at} compact /></small>
          </div>
          <div className="fact-value">
            {estimated && <b>{formatNumber(maxMileageEntry.mileage_km)} {RU.common.km}</b>}
            {lastGain.kind === 'gain' && <small className="mileage-gain" data-testid="home-last-gain">
              {lastGain.km === 0 ? t('Пробег не изменился') : <>
                <span className="sr-only">{RU.home.lastGain.replace('{value}', formatNumber(lastGain.km))}</span>
                <span aria-hidden="true">+{formatNumber(lastGain.km)} {RU.common.km}</span>
              </>}
            </small>}
          </div>
        </div>
      </section>}
      {gettingStartedStep?.kind !== 'odometer' && <AddMileageForm
        lastMileageKm={maxMileageEntry?.mileage_km ?? null}
        latestReadingAt={pickLatestReading(odometerEntries)?.occurred_at ?? null}
      />}
      {maxMileageEntry && <div className="row pace">
        <span>{dailyRateResult.stale ? t('Обновите пробег для уточнения')
          : dailyRate === null ? t('Средний пробег: недостаточно данных')
          : dailyRateResult.confidence === 'low' ? t('Мало замеров')
          : dailyRateResult.daysSpan === 30 ? t('В среднем за 30 дней') : t('Средний темп')}</span>
        {dailyRate !== null && <b>{formatNumber(Math.round(dailyRate * 100) / 100)} {RU.common.km}{t('/день')}</b>}
      </div>}
      {rows.length > 0 && <HomeSoonMaintenanceBlock rows={rows} total={entries.length} />}
      {entries.map(({ item, lastEvent }) => lastEvent?.review && (
        <div className="review-note panel pad" key={lastEvent.id}>
          <strong>{item.title}</strong> · <LocalDateTime iso={lastEvent.occurred_at} />
          <p>{lastEvent.review.approximate ? t('Оценка не совпадает с показаниями одометра.') :
            t('Сверьте запись с показаниями одометра.')}</p>
          <Link className="link" href={path('/items/' + item.id) + '#event-' + lastEvent.id}>
            {lastEvent.review.approximate ? t('Уточнить пробег замены') : t('Сверьте пробег замены')}
          </Link>
        </div>
      ))}
      {gettingStartedStep && (compact && gettingStartedStep.kind === 'replacement'
        ? <div className="panel row missing-item"><b>{gettingStartedStep.item.title}</b>
            <Link className="link" href={path('/items/' + gettingStartedStep.item.id)}>{t('Указать замену')}</Link>
          </div>
        : <HomeGettingStarted step={gettingStartedStep} />)}
    </HomeContentClient>
  );
}
