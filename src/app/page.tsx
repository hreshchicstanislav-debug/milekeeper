import { reviewedEvent } from '@/lib/service/replacementMileage';
import { getCopy } from '@/lib/i18n/server';
import { getMaxMileageEntry, listOdometerEntries } from '@/lib/actions/odometerActions';
import { listServiceItems, listLastServiceEventsForItems } from '@/lib/actions/serviceActions';

import { calculateDailyMileageRateToBe } from '@/lib/service/dailyMileageRateToBe';
import { calcServiceStatus } from '@/lib/service/calcServiceStatus';
import { computeEstimatedOdometer } from '@/lib/service/estimatedOdometer';
import { pickSoonMaintenanceItems, DEFAULT_THRESHOLDS, type SoonMaintenanceItemInput } from '@/lib/home/soonMaintenance';
import { buildServiceItemStatusVM, type ServiceItemStatusVM } from '@/lib/service/serviceItemStatusVM';
import { sortByUrgency } from '@/lib/service/serviceItemUrgencySort';
import {getServiceZone} from '@/lib/time/serviceZone';
import {getServerNow} from '@/lib/time/serverNow';
import { getAppMode } from '@/lib/appMode';
import AddMileageForm from './components/AddMileageForm';
import HomeAdaptiveContent from './components/HomeAdaptiveContent';
import HomeSoonMaintenanceBlock from './components/HomeSoonMaintenanceBlock';
import Notifications from './components/Notifications';
import HomeContentClient from './components/HomeContentClient';
import HomeGettingStarted from './components/HomeGettingStarted';
import { getGettingStartedStep } from '@/lib/home/gettingStarted';
import { time } from '@/lib/dev/timing';
import { startRequestScope, formatProfilerSummary } from '@/lib/dev/dbProfiler';
import Link from 'next/link';
import { LocalDateTime } from '@/app/components/LocalDateTime';
import { latestMileageGain } from '@/lib/mileage/mileageGain';
import { pickLatestReading } from '@/lib/mileage/readingChronology';

// Force dynamic rendering to ensure fresh data on every request
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

type UrgencyStatus = 'OVERDUE' | 'SOON' | 'OK';

interface ServiceItemWithStatus {
  item: Awaited<ReturnType<typeof listServiceItems>>[0];
  lastEvent: Awaited<ReturnType<typeof listLastServiceEventsForItems>>[string];
  remainingKm: number | null;
  remainingDays: number | null; // Semantic: calendar for 'calendar' mode, predicted for 'km' mode
  urgency: UrgencyStatus;
  deadlineDate: Date | null;
  statusResult?: ReturnType<typeof calcServiceStatus>; // For debugging
}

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
  let serviceItems: Awaited<ReturnType<typeof listServiceItems>> = [];

  // Phase 1: Load independent data in parallel (all start simultaneously)
  const phase1Results = await Promise.allSettled([
    time('home:load-odometer-max', () =>
      profiler.wrap('odometer:getMaxMileage', () => getMaxMileageEntry('Home'))
    ),
    time('home:load-odometer-entries', () =>
      profiler.wrap('odometer:list', () => listOdometerEntries())
    ),
    time('home:load-items', () =>
      profiler.wrap('service:items:list', () => listServiceItems())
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
      serviceItems = serviceItemsResult.value;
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

  // Phase 2: Load dependent data (requires serviceItems from phase 1)
  const lastEventsMap = await time('home:load-events', async () => {
    if (serviceItems.length === 0) {
      return {};
    }
    return profiler.wrap('service:events:lastForItems', () => 
      listLastServiceEventsForItems(serviceItems.map(item => item.id))
    );
  });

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
  const confidence = dailyRateResult.confidence;

  // Estimated current odometer: last actual reading + elapsed calendar days * dailyRate.
  // This (not the raw last reading) is what every forecast below is based on, so that
  // maintenance estimates keep moving with time even without new manual input.
  const estimatedOdometer = computeEstimatedOdometer(maxMileageEntry, dailyRate, appNow, zone);
  // Gain between the two latest actual readings (never the estimate); hidden when ambiguous.
  const lastGain = latestMileageGain(odometerEntries, maxMileageEntry);
  const currentMileage = estimatedOdometer.estimatedKm;
  
  // TO-BE: Single dailyRate is used for forecasting everywhere
  const forecastDailyKmRate = dailyRate; // number | null
  const isFallbackRate = dailyRateResult.isFallback;
  const windowDaysUsed = dailyRateResult.isFallback ? null : 30;
  
  // Dev-only: ensure dailyKmRate is a number
  // (Dev logs that assumed numeric dailyKmRate were removed; TO-BE allows insufficient data => null)

  // Compute status for each service item using new helper
  const itemsWithStatus: ServiceItemWithStatus[] = serviceItems.map((item) => {
    const lastEvent = reviewedEvent(odometerEntries, lastEventsMap[item.id]);
    
    // Use new calcServiceStatus helper with dailyKmRate for forecasting
    // Pass appNow (canonical AppNow) instead of new Date() for time-based calculations
    const statusResult = calcServiceStatus({
      serviceItem: item,
      latestOdometerMileageKm: estimatedOdometer.lastActualKm,
      latestOdometerAt: estimatedOdometer.lastActualAt,
      estimatedKm: currentMileage, timeZone: estimatedOdometer.timeZone,
      lastEvent,
      dailyKmRate: forecastDailyKmRate,
      now: appNow,
    });

    // Map to existing interface (for compatibility)
    // Use remainingDays and remainingKm directly from statusResult (already computed based on measurement_mode)
    const remainingKm = statusResult.remainingKm;
    const remainingDays = statusResult.remainingDays; // Already semantic: calendar for 'calendar' mode, predicted for 'km' mode
    
    // Determine deadlineDate for sorting (if needed)
    const deadlineDate = remainingDays == null ? null : new Date(+appNow + remainingDays*86400000);
    const urgency: UrgencyStatus = statusResult.status === 'UNKNOWN' ? 'OK' : statusResult.status;
    return {
      item,
      lastEvent,
      remainingKm,
      remainingDays, // Semantic: calendar for 'calendar' mode, predicted for 'km' mode
      urgency,
      deadlineDate,
      statusResult, // Keep statusResult for debugging (always present)
    };
  });

  // Dev-only: debug forecast days pipeline for specific items
  itemsWithStatus.sort((a, b) => {
    // Items without last events go to the end
    if (!a.lastEvent && b.lastEvent) return 1;
    if (a.lastEvent && !b.lastEvent) return -1;
    if (!a.lastEvent && !b.lastEvent) {
      return a.item.title.localeCompare(b.item.title);
    }

    // 1. OVERDUE first
    if (a.urgency === 'OVERDUE' && b.urgency !== 'OVERDUE') return -1;
    if (a.urgency !== 'OVERDUE' && b.urgency === 'OVERDUE') return 1;
    
    // Within OVERDUE, sort by most overdue (prioritize days, then km)
    if (a.urgency === 'OVERDUE' && b.urgency === 'OVERDUE') {
      // Compare by remainingDays first (if both available)
      if (a.remainingDays !== null && b.remainingDays !== null) {
        if (a.remainingDays !== b.remainingDays) return a.remainingDays - b.remainingDays;
      } else if (a.remainingDays !== null) return -1;
      else if (b.remainingDays !== null) return 1;
      // Fallback to remainingKm
      if (a.remainingKm !== null && b.remainingKm !== null) {
        if (a.remainingKm !== b.remainingKm) return a.remainingKm - b.remainingKm;
      }
    }

    // 2. By earliest deadlineDate
    if (a.deadlineDate && b.deadlineDate) {
      const dateDiff = a.deadlineDate.getTime() - b.deadlineDate.getTime();
      if (dateDiff !== 0) return dateDiff;
    } else if (a.deadlineDate) return -1;
    else if (b.deadlineDate) return 1;

    // 3. By smallest remainingKm
    if (a.remainingKm !== null && b.remainingKm !== null) {
      if (a.remainingKm !== b.remainingKm) return a.remainingKm - b.remainingKm;
    } else if (a.remainingKm !== null) return -1;
    else if (b.remainingKm !== null) return 1;

    // 4. By title
    return a.item.title.localeCompare(b.item.title);
  });

  // Compute soon maintenance items using helper module
  const soonMaintenanceInputs: SoonMaintenanceItemInput[] = itemsWithStatus
    .filter(({ lastEvent, statusResult }) => {
      // Only include items with lastEvent and statusResult
      return !!lastEvent && !!statusResult;
    })
    .map(({ item, statusResult }) => {
      // statusResult is guaranteed to exist due to filter above
      const status = statusResult!;
      const isOverdue = status.status === 'OVERDUE';
      return {
        id: item.id,
        title: item.title,
        mode: status.limitingFactor === 'km' ? 'km' : 'calendar',
        status: status.status === 'UNKNOWN' ? 'OK' : status.status,
        remainingKm: status.remainingKm,
        remainingDays: status.remainingDays,
        isOverdue,
        notifyBeforeDays: item.notify_before_days,
      };
    });

  const soonMaintenanceItems = pickSoonMaintenanceItems(soonMaintenanceInputs, {...DEFAULT_THRESHOLDS,MAX_ITEMS:Infinity});

  // Build statusVM for each soonMaintenanceItem (for Target UI v1)
  // Map soonMaintenanceItems to their corresponding itemsWithStatus to get full context
  const soonMaintenanceItemsWithVMUnsorted = soonMaintenanceItems.map(soonItem => {
    // Find corresponding item in itemsWithStatus
    const itemWithStatus = itemsWithStatus.find(i => i.item.id === soonItem.id);
    
    if (!itemWithStatus || !itemWithStatus.statusResult) {
      // Fallback: create a minimal statusVM (should not happen in practice)
      return {
        ...soonItem,
        statusVM: null as ServiceItemStatusVM | null,
      };
    }
    
    const { item, statusResult } = itemWithStatus;
    
    // Build view-model for Target UI (v1) - see docs/elements-status-ui-v1.md
    const statusVM = buildServiceItemStatusVM(item, statusResult, {
      measurement_mode: item.measurement_mode,
      interval_km: item.interval_km,
      interval_days: item.interval_days,
      notify_before_days: item.notify_before_days,
      dailyKmRate: forecastDailyKmRate,
      isFallbackRate: isFallbackRate, stale: dailyRateResult.stale,
      confidence: confidence, // Available from computeConfidence on Home
    });
    
    return {
      ...soonItem,
      statusVM,
    };
  });

  // Sort by urgency according to spec (sections 9-14)
  const soonMaintenanceItemsWithVMSorted = sortByUrgency(soonMaintenanceItemsWithVMUnsorted, (item) => {
    const statusResult = itemsWithStatus.find(i => i.item.id === item.id)?.statusResult;
    const status = statusResult?.status ?? 'UNKNOWN';
    return {
      status,
      remainingKm: statusResult?.remainingKm, dueNow:statusResult?.dueNow,
      daysToReplace: item.statusVM?.daysToReplace ?? null,
      isPredictionReliable: item.statusVM?.isPredictionReliable ?? false,
      titleOrId: item.title,
    };
  });

  // Enforce maximum 5 items after sorting (spec section 11.2)
  const soonMaintenanceItemsWithVM = soonMaintenanceItemsWithVMSorted;
  const urgentItemsForHome = itemsWithStatus
    .filter(({ item, lastEvent, statusResult }) => {
      // Exclude items without lastEvent
      if (!lastEvent) return false;
      
      // Include only OVERDUE or SOON items (using statusResult.status)
      if (!statusResult) return false;
      return statusResult.status === 'OVERDUE' || statusResult.status === 'SOON';
    })
    .map(({ item, lastEvent, statusResult }) => ({
      item,
      lastEvent,
      statusResult: statusResult!,
    }));


  return (
    <>
      <header className="page-header">
        <h1>{RU.home.title}</h1>
      </header>
      <HomeContentClient>
        <Notifications />
        {gettingStartedStep && <HomeGettingStarted step={gettingStartedStep} />}
        <div className="mileage-card">
          <div className="mileage-label">
            {estimatedOdometer.isEstimated ? RU.home.estimatedMileage : RU.home.lastActualMileage}
          </div>
          <div className="mileage-value">
            {estimatedOdometer.estimatedKm !== null
              ? `${estimatedOdometer.isEstimated ? '~' : ''}${formatNumber(estimatedOdometer.estimatedKm)} ${RU.common.km}`
              : RU.home.noEntriesYet}
          </div>
          {maxMileageEntry && (
            <div className="mileage-date" data-testid="home-last-reading">
              {RU.home.lastMeasurement}: {formatNumber(maxMileageEntry.mileage_km)} {RU.common.km} ·{' '}
              <LocalDateTime iso={maxMileageEntry.occurred_at} />
            </div>
          )}
          {lastGain.kind === 'gain' && (
            <div className="mileage-date mileage-gain" data-testid="home-last-gain">
              {lastGain.km===0?t('Пробег не изменился'):RU.home.lastGain.replace('{value}', formatNumber(lastGain.km))}
            </div>
          )}
        </div>

        {/* TO-BE: Daily mileage rate hint (independent of Soon Maintenance block visibility) */}
        <div className="prediction-hint" style={{ marginTop: 'var(--sp-3, 0.75rem)' }}>
          <p className="prediction-hint-text">
            {dailyRateResult.stale && dailyRate !== null && <>{t('Обновите пробег для уточнения')} · </>}
            {dailyRate !== null ? (
              isFallbackRate ? (
                <>{t("Средний пробег: ~")}{formatNumber(Math.round(dailyRate*100)/100)} {RU.common.km}{t("/день")}</>
              ) : (
                <>{t("Средний пробег за последние 30 дней: ~")}{formatNumber(Math.round(dailyRate*100)/100)} {RU.common.km}{t("/день")}</>
              )
            ) : (
              <>{dailyRateResult.stale?t('Обновите пробег для уточнения'):t('Средний пробег: недостаточно данных')}</>
            )}
          </p>
        </div>

        {gettingStartedStep?.kind !== 'odometer' && (
          <div className="add-mileage-section">
            <AddMileageForm
              lastMileageKm={maxMileageEntry?.mileage_km ?? null}
              latestReadingAt={pickLatestReading(odometerEntries)?.occurred_at ?? null}
            />
          </div>
        )}

        {itemsWithStatus.map(({ item, lastEvent }) => lastEvent?.review && (
          <div className="review-note" key={lastEvent.id}>
            <strong>{item.title}</strong> · <LocalDateTime iso={lastEvent.occurred_at} />
            <p>{lastEvent.review.approximate ? t('Оценка не совпадает с показаниями одометра.') :
              t('Сверьте запись с показаниями одометра.')}</p>
            <Link href={path(`/items/${item.id}`) + '#event-' + lastEvent.id}>
              {lastEvent.review.approximate ? t('Уточнить пробег замены') : t('Сверьте пробег замены')}
            </Link>
          </div>
        ))}

        {/* Soon Maintenance Block - Conditional */}
        <HomeSoonMaintenanceBlock 
          itemsWithVM={soonMaintenanceItemsWithVM} 
        dailyKmRate={forecastDailyKmRate ?? undefined}
          isFallbackRate={isFallbackRate}
          windowDaysUsed={windowDaysUsed}
        samplesUsed={undefined}
        fallbackReason={dailyRateResult.reason ?? null}
          odometerEntries={process.env.NODE_ENV !== 'production' ? odometerEntries : []}
          latestEntry={process.env.NODE_ENV !== 'production' ? (odometerEntries[0] ?? null) : null}
        />

        {/* Upcoming Replacements Section - Adaptive Dashboard */}
        {!gettingStartedStep && serviceItems.some(i => i.interval_km) && (
          <HomeAdaptiveContent
            urgentItems={urgentItemsForHome}
            odometerEntriesLength={odometerEntries.length}
            confidence={confidence}
            predictionHintText={RU.home.predictionHint[confidence]}
          />
        )}
      </HomeContentClient>
    </>
  );
}
