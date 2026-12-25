'use client';

import { useCopy } from '@/lib/i18n/client';

import { useState, useRef } from 'react';
import { compactStatus } from '@/lib/service/maintenanceDisplay';
import { DAY_MS } from '@/lib/time/calendar';
import { LocalDateTime } from '@/app/components/LocalDateTime';
import type { ServiceItem, ServiceEvent } from '@/lib/db/types';
import MarkReplacementButton from '@/app/components/MarkReplacementButton';
import ItemHistoryList from '@/app/components/ItemHistoryList';
import AddServiceItemForm from '@/app/components/AddServiceItemForm';
import { formatInterval, formatServiceTimeFromSignedDays as formatTime } from '@/lib/format/formatServiceTime';
import { calcServiceStatus } from '@/lib/service/calcServiceStatus';
import type { EstimatedOdometerResult } from '@/lib/service/estimatedOdometer';


interface ItemDetailsPageClientProps {
  item: ServiceItem;
  /** Actual (manually entered) odometer — used for recording real service events */
  latestOdometer: import('@/lib/db/types').OdometerEntry | null;
  now: string;
  reliable: boolean;
  stale: boolean;
  /** Estimated current odometer — used for forecasts and forecast UI */
  estimatedOdometer: EstimatedOdometerResult;
  history: ServiceEvent[];
  visible: number;
  dailyKmRate?: number | null;
  initialTab?: 'history' | 'calc';
}

export default function ItemDetailsPageClient({
  item, now, reliable, stale,
  latestOdometer,
  estimatedOdometer,
  history,
  visible,
  dailyKmRate = null,
  initialTab = 'history',
}: ItemDetailsPageClientProps) {
  const { RU, t, formatNumber, locale, intlLocale, systemText } = useCopy();
  const [editingItem, setEditingItem] = useState<ServiceItem | null>(null);
  const [activeTab, setTab] = useState(initialTab);
  const itemDetailsBodyRef = useRef<HTMLDivElement>(null);
  // Both tabs already have the same fresh, RLS-scoped server snapshot.
  function setActiveTab(tab: 'history' | 'calc') {
    setTab(tab);
    const url = new URL(location.href);
    if (tab === 'calc') url.searchParams.set('tab', tab);
    else url.searchParams.delete('tab');
    url.hash = '';
    window.history.replaceState(null, '', url);
    itemDetailsBodyRef.current?.scrollIntoView({ block: 'nearest' });
  }
  const handleRefresh = () => setEditingItem(null);

  // Show only relevant interval based on measurement_mode
  const intervals: string[] = [];
  if (item.interval_km) intervals.push(RU.items.everyKm.replace('{value}', formatNumber(item.interval_km)));
  if (item.interval_days || item.interval_months) intervals.push(systemText(formatInterval(item.interval_months ?? 0,item.interval_days ?? 0)));

  // The first entry and displayed history come from the same response.
  const lastEvent = history[0] ?? null;

  // Calculate status using helper (forecasts run on the estimated odometer)
  const currentMileage = estimatedOdometer.estimatedKm;
  
  const statusResult = calcServiceStatus({
    serviceItem: item,
    latestOdometerMileageKm: estimatedOdometer.lastActualKm,
      latestOdometerAt: estimatedOdometer.lastActualAt,
      estimatedKm: currentMileage, timeZone: estimatedOdometer.timeZone,
    lastEvent,
    dailyKmRate,
    now: new Date(now),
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

  const byKm = statusResult.limitingFactor === 'km';
  const days = statusResult.remainingDays;
  const calendar = [statusResult.primary, statusResult.secondary].find(m => m?.kind === 'time');
  const mixed = !!item.interval_km && !!(item.interval_days || item.interval_months);
  const hasCalendar = !!(item.interval_days || item.interval_months);
  const forecast = byKm && statusResult.status !== 'OVERDUE' && !statusResult.dueNow;
  const canDate = days != null && days > 0 && (!byKm || reliable);
  const headline = forecast && (stale || statusResult.projectedDue) ? t('Уточните пробег')
    : forecast && days != null && days > 0 ? '≈ ' + compactStatus(formatTime(days, statusResult.today), locale)
    : systemText(statusResult.why);
  const approx = statusResult.approximateLimit ? '≈ ' : '';
  const remaining = statusResult.measuredRemainingKm;
  const date = (ms: number, monthOnly = false) => new Date(ms).toLocaleDateString(intlLocale, {
    timeZone: 'UTC', year: 'numeric', month: monthOnly ? 'long' : 'short', day: monthOnly ? undefined : 'numeric',
  });

  return (
    <div className="item-details-page">
      <h1 className="item-details-page-title">{item.title}</h1>
      <p className="sub">{intervals.join(' · ')}</p>
      <section className="panel pad next-service" data-status={statusResult.status}>
        <small>{t('Следующая замена')}</small>
        <h2>{headline}</h2>
        {canDate && <p>{date(statusResult.today! + days * DAY_MS, true)}</p>}
        {mixed && statusResult.predictedDaysFromKm != null && calendar && reliable &&
          <p>{calendar.remainingValue === statusResult.predictedDaysFromKm ? t('Сроки совпадают') :
            byKm ? t('Раньше по пробегу') : t('Раньше по времени')}</p>}
        {mixed && !reliable && !statusResult.dueNow && statusResult.status !== 'OVERDUE' &&
          <p>{t('Уточните пробег')}</p>}
      </section>
      {lastEvent && <section className="panel facts">
        {item.interval_km && !lastEvent.review && <div className="row data">
          <small>{t('Порог замены')}</small><b>{approx}{formatNumber(lastEvent.mileage_km + item.interval_km)} {RU.common.km}</b>
        </div>}
        {hasCalendar && calendar?.dueValue != null && <div className="row data">
          <small>{t('По календарю')}</small><b>{date(calendar.dueValue)}</b>
        </div>}
        <div className="row data"><small>{t('Последняя замена')}</small>
          <b>{approx}{formatNumber(lastEvent.mileage_km)} {RU.common.km}</b>
        </div>
        {remaining != null && <div className="row data">
          <small>{t('По одометру')}</small>
          <b>{remaining < 0 ? systemText(statusResult.why) : remaining === 0 ? t('Пора менять') :
            <>{approx}{t('Осталось')} {formatNumber(remaining)} {RU.common.km}</>}</b>
        </div>}
        {item.interval_km && remaining == null && <div className="row data"><small>{t('По одометру')}</small>
          <b>{lastEvent.review ? t('Сверьте пробег замены') : t('Уточните пробег')}</b></div>}
      </section>}
        <div className="item-details-action-primary" onClick={(e) => e.stopPropagation()}>
          <MarkReplacementButton
            serviceItemId={item.id}
            serviceItemTitle={item.title}
            defaultMileage={latestOdometer?.mileage_km ?? null}
            lastReadingAt={latestOdometer?.occurred_at ?? null}
            disabled={!latestOdometer}
            disabledHint={RU.items.noMileageHint}
            onSuccess={() => setActiveTab('history')}
          />
        </div>
        <div className="details-tabs">
          <button
            type="button"
            className={`details-tab ${activeTab === 'history' ? 'active' : ''}`}
            aria-pressed={activeTab === 'history'} onClick={() => setActiveTab('history')}
          >
            {RU.items.details.tabHistory}
          </button>
          <button
            type="button"
            className={`details-tab ${activeTab === 'calc' ? 'active' : ''}`}
            aria-pressed={activeTab === 'calc'} onClick={() => setActiveTab('calc')}
          >
            {RU.items.details.tabCalc}
          </button>
        </div>

      <div className="item-details-page-body" ref={itemDetailsBodyRef}>
        {activeTab === 'history' ? (
          <div className="item-history">
            <h3 className="item-history-title">{RU.items.historyTitle}</h3>
            {history.length === 0 ? (
              <div className="item-history-empty">{RU.items.historyEmpty}</div>
            ) : (
              <ItemHistoryList visible={visible} events={history} onChange={handleRefresh} />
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
                    ? `${estimatedOdometer.isEstimated ? '≈ ' : ''}${formatNumber(currentMileage)} ${RU.common.km}`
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
            {hasCalendar && (
              <div className="calc-block">
                <div className="calc-row" style={{ marginBottom: '8px', fontWeight: 600 }}>
                  <span>{RU.items.details.calcIntervals}</span>
                </div>
                <div className="calc-row">
                  <span className="k">{RU.items.details.calcByTime}</span>
                  <span className="v">{systemText(formatInterval(item.interval_months ?? 0,item.interval_days ?? 0))}</span>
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
                  <div className="calc-row" style={{ marginTop: '4px', fontSize: '0.875rem', color: 'var(--mut)' }}>
                    <span className="k">{RU.items.details.calcAvgDailyHint}</span>
                  </div>
                )}
              </div>
            )}

            {lastEvent?.review && <button type="button" className="toggle-button" onClick={() => setActiveTab('history')}>
              {lastEvent.review.approximate ? t('Уточнить пробег замены') : t('Сверьте пробег замены')}
            </button>}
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
                      <div className="calc-row" style={{ marginTop: '4px', fontSize: '0.875rem', color: 'var(--mut)' }}>
                        <span className="k">{t("Следующая замена")}</span>
                        <span className="v">{statusResult.approximateLimit && '≈ '}{formatNumber(statusResult.primary.dueValue)} {RU.common.km}</span>
                      </div>
                      {statusResult.remainingDays !== null && statusResult.remainingDays > 0 && !stale && (
                        <div className="calc-row" style={{ marginTop: '4px', fontSize: '0.875rem', color: 'var(--mut)' }}>
                          <span className="k">{t('До замены')}</span>
                          <span className="v">≈ {systemText(formatTime(statusResult.remainingDays,statusResult.today))}</span>
                        </div>
                      )}
                    </>
                  )}
                  {statusResult.primary.kind === 'time' && item.measurement_mode === 'calendar' && (
                    <div className="calc-row" style={{ marginTop: '4px', fontSize: '0.875rem', color: 'var(--mut)' }}>
                      <span className="k">{t("Следующая замена")}</span>
                      <span className="v">
                        {date(statusResult.primary.dueValue)}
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
      </div>
      {item.note && <p className="panel pad">{item.note}</p>}
      <button type="button" onClick={() => setEditingItem(item)} className="btn-secondary item-settings">
        {t('Настройки расходника')}
      </button>
      {/* Edit form modal (opened from Settings button) */}
      {editingItem && (
            <AddServiceItemForm
              mode="edit"
              initialItem={editingItem}
              onClose={() => setEditingItem(null)}
              onSuccess={handleRefresh}
              onReturnToDetails={() => {
                // Close edit form and refresh
                setEditingItem(null);
                handleRefresh();
              }}
            />
      )}
    </div>
  );
}

