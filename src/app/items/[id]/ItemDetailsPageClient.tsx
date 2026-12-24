'use client';

import { useCopy } from '@/lib/i18n/client';

import { useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { LocalDateTime } from '@/app/components/LocalDateTime';
import type { ServiceItem, ServiceEvent } from '@/lib/db/types';
import MarkReplacementButton from '@/app/components/MarkReplacementButton';
import ItemHistoryList from '@/app/components/ItemHistoryList';
import { ITEM_HISTORY_FETCH_LIMIT } from '@/lib/service/replacementIntervals';
import AddServiceItemForm from '@/app/components/AddServiceItemForm';
import { formatInterval, formatServiceTimeFromSignedDays as formatTime } from '@/lib/format/formatServiceTime';
import { calcServiceStatus } from '@/lib/service/calcServiceStatus';
import type { EstimatedOdometerResult } from '@/lib/service/estimatedOdometer';
import { logMileageComparison } from '@/lib/dev/mileageDiagnostics';
import { getAppNow } from '@/lib/appNow';

interface ItemDetailsPageClientProps {
  item: ServiceItem;
  /** Actual (manually entered) odometer — used for recording real service events */
  latestOdometer: any;
  /** Estimated current odometer — used for forecasts and forecast UI */
  estimatedOdometer: EstimatedOdometerResult;
  lastEvent?: any;
  dailyKmRate?: number | null;
  initialTab?: 'history' | 'calc';
}

export default function ItemDetailsPageClient({
  item,
  latestOdometer,
  estimatedOdometer,
  lastEvent: propLastEvent,
  dailyKmRate = null,
  initialTab = 'history',
}: ItemDetailsPageClientProps) {
  const { RU, t, formatNumber, path, systemText, errorMessageText } = useCopy();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [history, setHistory] = useState<ServiceEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [editingItem, setEditingItem] = useState<ServiceItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'history' | 'calc'>(initialTab);
  const abortControllerRef = useRef<AbortController | null>(null);
  const itemDetailsBodyRef = useRef<HTMLDivElement>(null);

  // Load history on mount and when tab changes
  useEffect(() => {
    if (activeTab === 'history') {
      loadHistory();
    }
  }, [activeTab, item.id]);

  // No mount-time or visibilitychange refresh here.
  // This route is `export const dynamic = 'force-dynamic'`, so every navigation to it
  // already runs the server component against the database. The removed effect fired a
  // `router.replace('?_t=...')` plus a `router.refresh()` on every mount and on every
  // return to the app, which meant three full server renders per tap.

  // Update URL when tab changes (only if different from current URL)
  useEffect(() => {
    const currentTab = searchParams.get('tab') || 'history';
    // Only update URL if activeTab differs from URL param
    if (activeTab !== currentTab) {
      const params = new URLSearchParams();
      if (activeTab === 'calc') {
        params.set('tab', 'calc');
      }
      const newUrl = `/items/${item.id}${params.toString() ? `?${params.toString()}` : ''}`;
      router.replace(path(newUrl), { scroll: false });
    }
  }, [activeTab, item.id, router]); // Removed searchParams from dependencies to break the loop

  const loadHistory = async (force = false) => {
    // One record more than shown: it supplies the predecessor of the oldest visible row.
    const limit = ITEM_HISTORY_FETCH_LIMIT;
    const key = `${item.id}:${limit}`;

    // Cancel previous request if any
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }

    abortControllerRef.current = new AbortController();

    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(`/api/service-events?itemId=${encodeURIComponent(item.id)}&limit=${limit}`, {
        signal: abortControllerRef.current.signal,
      });

      if (!response.ok) {
        throw new Error(`Failed to load history: ${response.statusText}`);
      }

      const data = await response.json();
      if (!data.ok) {
        throw new Error(data.error || 'Failed to load history');
      }

      setHistory(data.events || []);
    } catch (err: any) {
      if (err.name === 'AbortError') {
        return; // Request was cancelled, ignore
      }
      setError(err.message || 'Failed to load history');
      console.error('[ItemDetailsPageClient] Load history error:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleMarkReplacementSuccess = () => {
    // Refresh history and navigate back or refresh
    loadHistory(true);
    router.refresh();
  };

  const handleOpenSettings = () => {
    // Open edit form modal
    setEditingItem(item);
  };

  const handleRefresh = () => {
    void loadHistory(true);
    router.refresh();
  };

  // Show only relevant interval based on measurement_mode
  const intervals: string[] = [];
  if (item.interval_km) intervals.push(RU.items.everyKm.replace('{value}', formatNumber(item.interval_km)));
  if (item.interval_days || item.interval_months) intervals.push(systemText(formatInterval(item.interval_months ?? 0,item.interval_days ?? 0)));

  // Get last event: from prop, or from history if available
  const lastEvent = propLastEvent ?? null;

  // Calculate status using helper (forecasts run on the estimated odometer)
  const currentMileage = estimatedOdometer.estimatedKm;
  
  // Diagnostic logging: log what we received from server component
  useEffect(() => {
    if (latestOdometer) {
      // Log the record we received (for comparison with Home page logs)
      logMileageComparison(
        `ItemDetails:${item.title}`,
        { query: 'getMaxMileageEntry (server component)', mileage: latestOdometer.mileage_km },
        { query: 'latestOdometer prop (client component)', mileage: latestOdometer.mileage_km }
      );
    } else {
      // Log if we received null
      logMileageComparison(
        `ItemDetails:${item.title}`,
        { query: 'getMaxMileageEntry (server component)', mileage: null },
        { query: 'latestOdometer prop (client component)', mileage: null }
      );
    }
  }, [latestOdometer, item.title]);
  
  const statusResult = calcServiceStatus({
    serviceItem: item,
    latestOdometerMileageKm: estimatedOdometer.lastActualKm,
      latestOdometerAt: estimatedOdometer.lastActualAt,
      estimatedKm: currentMileage, timeZone: estimatedOdometer.timeZone,
    lastEvent,
    dailyKmRate,
    now: getAppNow(),
  });

  const formatMetricValue = (value: number, unit: string) => {
    if (unit === 'дней') {
      return systemText(formatTime(value,statusResult.today));
    }
    if (statusResult.projectedDue && statusResult.estimatedRemaining) return t('Обновите пробег для уточнения');
    const prefix = statusResult.approximateLimit || statusResult.estimatedRemaining ? '≈ ' : '';
    if (value === 0) return prefix + t('Пора менять');
    if (value < 0) return systemText(statusResult.why);
    return prefix + formatNumber(value) + ' ' + systemText(unit);
  };

  return (
    <div className="item-details-page-route">
      <div className="item-details-page">
        <div className="item-details-page-shell">
        <div className="item-details-page-scroll">
        {/* Sticky Header */}
        <div className="item-details-page-header">
        <div className="item-details-page-header-row">
          <Link href={path('/items')} className="item-details-page-back">
            ←
          </Link>
          <div className="item-details-page-title-wrapper">
            <h1 className="item-details-page-title">{item.title}</h1>
            {intervals.length > 0 && (
              <div className="item-details-page-subtitle">{intervals.join(' • ')}</div>
            )}
          </div>
        </div>

        {/* Tabs */}
        <div className="details-tabs">
          <button
            type="button"
            className={`details-tab ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => setActiveTab('history')}
          >
            {RU.items.details.tabHistory}
          </button>
          <button
            type="button"
            className={`details-tab ${activeTab === 'calc' ? 'active' : ''}`}
            onClick={() => setActiveTab('calc')}
          >
            {RU.items.details.tabCalc}
          </button>
        </div>
        </div>

      {/* Scrollable Body */}
      <main className="item-details-page-body" ref={itemDetailsBodyRef}>
        {activeTab === 'history' ? (
          <div className="item-history">
            <h3 className="item-history-title">{RU.items.historyTitle}</h3>
            {isLoading ? (
              <div className="item-history-loading">{t("Загрузка…")}</div>
            ) : error ? (
              <div className="item-history-error">{errorMessageText(error)}</div>
            ) : history.length === 0 ? (
              <div className="item-history-empty">{RU.items.historyEmpty}</div>
            ) : (
              <ItemHistoryList events={history} onChange={handleRefresh} />
            )}
          </div>
        ) : (
          <div className="item-history">
            <h3 className="item-history-title">{RU.items.details.calcTitle}</h3>
            
            {/* Current mileage */}
            <div className="calc-block">
              <div className="calc-row">
                <span className="k">{estimatedOdometer.isEstimated ? RU.home.estimatedMileage : RU.home.lastActualMileage}</span>
                <span className="v">
                  {currentMileage !== null
                    ? `${estimatedOdometer.isEstimated ? '~' : ''}${formatNumber(currentMileage)} ${RU.common.km}`
                    : RU.items.details.calcNoCurrentMileage}
                </span>
              </div>
            </div>

            {estimatedOdometer.lastActualAt && <div className="calc-row">
              <span className="k">{RU.home.lastMeasurement}</span>
              <span className="v">{formatNumber(estimatedOdometer.lastActualKm!)} {RU.common.km} · <LocalDateTime iso={estimatedOdometer.lastActualAt} /></span>
            </div>}
            {/* Last replacement */}
            <div className="calc-block">
              <div className="calc-row">
                <span className="k">{RU.items.details.calcLastReplacement}</span>
                <span className="v">
                  {lastEvent ? (
                    <>
                      <LocalDateTime iso={lastEvent.occurred_at} /> • {statusResult.approximateLimit && '≈ '}{formatNumber(lastEvent.mileage_km)} {RU.common.km}
                    </>
                  ) : (
                    RU.items.details.calcNoLastReplacement
                  )}
                </span>
              </div>
            </div>

            {/* Intervals */}
            {item.interval_km !== null && (
              <div className="calc-block">
                <div className="calc-row" style={{ marginBottom: '8px', fontWeight: 600 }}>
                  <span>{RU.items.details.calcIntervals}</span>
                </div>
                <div className="calc-row">
                  <span className="k">{RU.items.details.calcByKm}</span>
                  <span className="v">{formatNumber(item.interval_km)} {RU.common.km}</span>
                </div>
              </div>
            )}
            {item.interval_days !== null && (
              <div className="calc-block">
                <div className="calc-row" style={{ marginBottom: '8px', fontWeight: 600 }}>
                  <span>{RU.items.details.calcIntervals}</span>
                </div>
                <div className="calc-row">
                  <span className="k">{RU.items.details.calcByTime}</span>
                  <span className="v">{systemText(formatInterval(item.interval_months ?? 0,item.interval_days))}</span>
                </div>
              </div>
            )}

            {/* Warning thresholds */}
            <div className="calc-block">
              <div className="calc-row" style={{ marginBottom: '8px', fontWeight: 600 }}>
                <span>{RU.items.details.calcNotifyThresholds}</span>
              </div>
              <div className="calc-row">
                <span className="k">{t("Уведомлять за, дней")}</span>
                <span className="v">{systemText(formatInterval(0,item.notify_before_days))}</span>
              </div>
              {item.interval_km != null && item.notify_before_km != null && <div className="calc-row">
                <span className="k">{t('Напомнить за (км)')}</span>
                <span className="v">{formatNumber(item.notify_before_km)} {RU.common.km}</span>
              </div>}
            </div>

            {/* Average daily km rate (for km-mode items) */}
            {!!item.interval_km && (
              <div className="calc-block">
                <div className="calc-row">
                  <span className="k">{RU.items.details.calcAvgDaily}</span>
                  <span className="v">
                    {statusResult.dailyKmRateUsed !== null && statusResult.dailyKmRateUsed !== undefined
                      ? `${formatNumber(Math.round(statusResult.dailyKmRateUsed*100)/100)} ${RU.common.km}${t("/день")}`
                      : RU.items.details.calcNoForecast}
                  </span>
                </div>
                {statusResult.dailyKmRateUsed !== null && statusResult.dailyKmRateUsed !== undefined && (
                  <div className="calc-row" style={{ marginTop: '4px', fontSize: '12px', color: 'rgba(0,0,0,0.55)' }}>
                    <span className="k">{RU.items.details.calcAvgDailyHint}</span>
                  </div>
                )}
              </div>
            )}

            {(statusResult.projectedDue || statusResult.needsReading) && <p>{t('Обновите пробег для уточнения')}</p>}
            {item.interval_days && !item.interval_months ? <small>{t('Интервал в днях учитывает 29 февраля.')}</small> : null}
            {/* Primary metric (limiting factor) */}
            {statusResult.status !== 'UNKNOWN' && (
              <>
                <div className="calc-block">
                  <div className="calc-row" style={{ marginBottom: '8px', fontWeight: 600 }}>
                    <span>{RU.items.details.calcPrimary}</span>
                  </div>
                  <div className="calc-row">
                    <span className="k">{systemText(statusResult.primary.label)}</span>
                    <span className="v">
                      {formatMetricValue(statusResult.primary.remainingValue, statusResult.primary.unit)}
                    </span>
                  </div>
                  {statusResult.primary.kind === 'km' && (
                    <>
                      <div className="calc-row" style={{ marginTop: '4px', fontSize: '12px', color: 'rgba(0,0,0,0.55)' }}>
                        <span className="k">{t("Следующая замена")}</span>
                        <span className="v">{statusResult.approximateLimit && '≈ '}{formatNumber(statusResult.primary.dueValue)} {RU.common.km}</span>
                      </div>
                      {statusResult.remainingDays !== null && statusResult.remainingDays > 0 && (
                        <div className="calc-row" style={{ marginTop: '4px', fontSize: '12px', color: 'rgba(0,0,0,0.55)' }}>
                          <span className="k">{t("Прогноз дней")}</span>
                          <span className="v">≈ {systemText(formatTime(statusResult.remainingDays,statusResult.today))}</span>
                        </div>
                      )}
                    </>
                  )}
                  {statusResult.primary.kind === 'time' && item.measurement_mode === 'calendar' && (
                    <div className="calc-row" style={{ marginTop: '4px', fontSize: '12px', color: 'rgba(0,0,0,0.55)' }}>
                      <span className="k">{t("Следующая замена")}</span>
                      <span className="v">
                        {new Date(statusResult.primary.dueValue).toLocaleDateString(undefined,{timeZone:'UTC'})}
                      </span>
                    </div>
                  )}
                </div>

                {/* Secondary metric (if exists) */}
                {item.measurement_mode==='calendar' && statusResult.secondary && statusResult.secondary.remainingValue !== null && (
                  <div className="calc-block">
                    <div className="calc-row" style={{ marginBottom: '8px', fontWeight: 600 }}>
                      <span>{RU.items.details.calcSecondary}</span>
                    </div>
                    <div className="calc-row">
                      <span className="k">{systemText(statusResult.secondary.label)}</span>
                      <span className="v">
                        {formatMetricValue(statusResult.secondary.remainingValue, statusResult.secondary.unit)}
                      </span>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </main>
        </div>

      {/* Footer */}
      <div className="item-details-page-footer">
        <button
          type="button"
          onClick={handleOpenSettings}
          className="btn btn-secondary"
        >
          {RU.items.settingsButton}
        </button>
        <div className="item-details-action-primary" onClick={(e) => e.stopPropagation()}>
          <MarkReplacementButton
            serviceItemId={item.id}
            serviceItemTitle={item.title}
            defaultMileage={latestOdometer?.mileage_km ?? null}
            lastReadingAt={latestOdometer?.occurred_at ?? null}
            disabled={!latestOdometer}
            disabledHint={RU.items.noMileageHint}
            onSuccess={handleMarkReplacementSuccess}
          />
        </div>
      </div>
        </div>
      </div>

      {/* Edit form modal (opened from Settings button) */}
      {editingItem && (
            <AddServiceItemForm
              mode="edit"
              initialItem={editingItem}
              onClose={() => setEditingItem(null)}
              onSuccess={handleRefresh}
              onReturnToDetails={(itemId) => {
                // Close edit form and refresh
                setEditingItem(null);
                handleRefresh();
              }}
            />
      )}
    </div>
  );
}

