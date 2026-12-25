'use client';

import { useCopy } from '@/lib/i18n/client';

import ModalSheet from './ModalSheet';

import { useState, useEffect, useRef } from 'react';
import { LocalDateTime } from '@/app/components/LocalDateTime';
import type { ServiceItem, ServiceEvent } from '@/lib/db/types';
import MarkReplacementButton from './MarkReplacementButton';
import ItemHistoryList from './ItemHistoryList';
import { ITEM_HISTORY_FETCH_LIMIT } from '@/lib/service/replacementIntervals';
import { formatInterval, formatServiceTimeFromSignedDays as formatTime } from '@/lib/format/formatServiceTime';
import { calcServiceStatus } from '@/lib/service/calcServiceStatus';
import type { EstimatedOdometerResult } from '@/lib/service/estimatedOdometer';
import { useToast } from './ToastProvider';
import { getAppNow } from '@/lib/appNow';

// Hook for swipe-to-close gesture
function useSwipeToClose<T extends HTMLElement>(
  elementRef: React.RefObject<T | null>,
  onClose: () => void,
  enabled: boolean = true
) {
  const startYRef = useRef<number | null>(null);
  const currentYRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const startTimeRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled || !elementRef.current) return;

    const element = elementRef.current;

    const handleStart = (clientY: number) => {
      startYRef.current = clientY;
      currentYRef.current = clientY;
      startTimeRef.current = Date.now();
      isDraggingRef.current = true;
      element.style.transition = 'none';
    };

    const handleMove = (clientY: number) => {
      if (!isDraggingRef.current || startYRef.current === null) return;

      const deltaY = clientY - startYRef.current;
      
      // Only allow downward swipes
      if (deltaY > 0) {
        currentYRef.current = clientY;
        // Apply rubber-band effect: reduce movement for larger drags
        const dragAmount = Math.min(deltaY, deltaY * 0.5 + 50);
        element.style.transform = `translateY(${dragAmount}px)`;
      }
    };

    const handleEnd = () => {
      if (!isDraggingRef.current || startYRef.current === null || currentYRef.current === null || startTimeRef.current === null) {
        isDraggingRef.current = false;
        return;
      }

      const deltaY = currentYRef.current - startYRef.current;
      const deltaTime = Date.now() - startTimeRef.current;
      const velocity = Math.abs(deltaY / deltaTime); // px/ms

      element.style.transition = 'transform 0.3s ease-out';

      // Close if dragged > 80px or high velocity (> 0.5 px/ms)
      if (deltaY > 80 || (deltaY > 30 && velocity > 0.5)) {
        element.style.transform = 'translateY(100%)';
        setTimeout(() => {
          onClose();
        }, 300);
      } else {
        // Snap back
        element.style.transform = 'translateY(0)';
      }

      startYRef.current = null;
      currentYRef.current = null;
      startTimeRef.current = null;
      isDraggingRef.current = false;
    };

    // Touch events
    const handleTouchStart = (e: TouchEvent) => {
      // Don't start swipe if user is interacting with scrollable content
      const target = e.target as HTMLElement;
      const scrollable = target.closest('.item-history, .form-content');
      if (scrollable) {
        // Only allow swipe if at the very top of scrollable content (within 2px tolerance)
        if (scrollable.scrollTop > 2) {
          return; // User is scrolling content, don't start swipe
        }
        // Check if content is actually scrollable
        if (scrollable.scrollHeight > scrollable.clientHeight + 2) {
          // Content is scrollable, only allow swipe from absolute top
          if (scrollable.scrollTop > 0) {
            return;
          }
        }
      }
      handleStart(e.touches[0].clientY);
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!isDraggingRef.current) return;
      
      // Only preventDefault if we're actually dragging the sheet
      // Check if user is trying to scroll content instead
      const target = e.target as HTMLElement;
      const scrollable = target.closest('.item-history, .form-content');
      if (scrollable && scrollable.scrollTop > 0) {
        // User is scrolling content, cancel drag
        isDraggingRef.current = false;
        startYRef.current = null;
        currentYRef.current = null;
        element.style.transition = '';
        element.style.transform = '';
        return;
      }
      
      e.preventDefault(); // Prevent scrolling only when dragging sheet
      handleMove(e.touches[0].clientY);
    };

    const handleTouchEnd = () => {
      handleEnd();
    };

    // Pointer events (for mouse support)
    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return; // Only handle touch
      const target = e.target as HTMLElement;
      const scrollable = target.closest('.item-history, .form-content');
      if (scrollable) {
        // Only allow swipe if at the very top of scrollable content (within 2px tolerance)
        if (scrollable.scrollTop > 2) {
          return; // User is scrolling content, don't start swipe
        }
        // Check if content is actually scrollable
        if (scrollable.scrollHeight > scrollable.clientHeight + 2) {
          // Content is scrollable, only allow swipe from absolute top
          if (scrollable.scrollTop > 0) {
            return;
          }
        }
      }
      handleStart(e.clientY);
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!isDraggingRef.current || e.pointerType === 'mouse') return;
      
      // Check if user is trying to scroll content instead of dragging sheet
      const target = e.target as HTMLElement;
      const scrollable = target.closest('.item-history, .form-content');
      
      // If user is scrolling content (scrollTop > 0), cancel drag immediately
      if (scrollable && scrollable.scrollTop > 0) {
        // User is scrolling content, cancel drag and allow native scroll
        isDraggingRef.current = false;
        startYRef.current = null;
        currentYRef.current = null;
        startTimeRef.current = null;
        element.style.transition = '';
        element.style.transform = '';
        return; // Don't preventDefault - allow native scroll
      }
      
      // Only preventDefault when we're actually dragging the sheet (not scrolling content)
      e.preventDefault();
      handleMove(e.clientY);
    };

    const handlePointerUp = () => {
      if (isDraggingRef.current) {
        handleEnd();
      }
    };

    element.addEventListener('touchstart', handleTouchStart, { passive: false });
    element.addEventListener('touchmove', handleTouchMove, { passive: false });
    element.addEventListener('touchend', handleTouchEnd);
    element.addEventListener('pointerdown', handlePointerDown);
    element.addEventListener('pointermove', handlePointerMove);
    element.addEventListener('pointerup', handlePointerUp);

    return () => {
      element.removeEventListener('touchstart', handleTouchStart);
      element.removeEventListener('touchmove', handleTouchMove);
      element.removeEventListener('touchend', handleTouchEnd);
      element.removeEventListener('pointerdown', handlePointerDown);
      element.removeEventListener('pointermove', handlePointerMove);
      element.removeEventListener('pointerup', handlePointerUp);
    };
  }, [enabled, elementRef, onClose]);
}

interface ItemDetailsSheetProps {
  item: ServiceItem;
  /** Actual (manually entered) odometer — used for recording real service events */
  latestOdometer: any;
  /** Estimated current odometer — used for forecasts and forecast UI */
  estimatedOdometer: EstimatedOdometerResult;
  lastEvent?: any; // Last service event for this item (optional, can be computed from history)
  dailyKmRate?: number | null; // Daily km rate for forecasting (optional)
  onClose: () => void;
  onOpenSettings: (item: ServiceItem) => void;
  onRefresh?: () => void;
}

export default function ItemDetailsSheet({
  item,
  latestOdometer,
  estimatedOdometer,
  lastEvent: propLastEvent,
  dailyKmRate = null,
  onClose,
  onOpenSettings,
  onRefresh,
}: ItemDetailsSheetProps) {
  const { RU, t, formatNumber, systemText, errorMessageText } = useCopy();
  const toast = useToast();
  const [history, setHistory] = useState<ServiceEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'history' | 'calc'>('history');
  const lastLoadedKeyRef = useRef<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const modalContentRef = useRef<HTMLDivElement>(null);
  const itemHistoryRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const itemDetailsBodyRef = useRef<HTMLDivElement>(null);

  // Swipe-to-close gesture
  useSwipeToClose<HTMLDivElement>(modalContentRef, onClose, true);

  const loadHistory = async (force = false) => {
    // One record more than shown: it supplies the predecessor of the oldest visible row.
    const limit = ITEM_HISTORY_FETCH_LIMIT;
    const key = `${item.id}:${limit}`;

    // Guard against fetch-loop: skip if already loaded (unless forced)
    if (!force && lastLoadedKeyRef.current === key) {
      return;
    }

    // Cancel previous request if any
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }

    // Create new AbortController for this request
    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/service-events?itemId=${encodeURIComponent(item.id)}&limit=${limit}`,
        {
          cache: 'no-store',
          signal: abortController.signal,
        }
      );

      // Check if request was aborted
      if (abortController.signal.aborted) {
        return;
      }

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${response.status}`);
      }

      const data = await response.json();
      if (!data.ok) {
        throw new Error(data.error || 'Failed to load history');
      }

      setHistory(data.events || []);
      lastLoadedKeyRef.current = key;
    } catch (err) {
      // Ignore abort errors
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }

      const errorMessage =
        err instanceof Error
          ? err.message
          : RU.items.historyLoadError || t("Не удалось загрузить историю");
      setError(errorMessage);
      if (process.env.NODE_ENV !== 'production') {
        console.error('[ItemDetailsSheet] Failed to load history:', err);
      }
    } finally {
      // Only update loading state if request wasn't aborted
      if (!abortController.signal.aborted) {
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    loadHistory();
    // Cleanup: abort request on unmount or item change
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);

  // Removed duplicate body scroll lock - already handled above at line 223

  // Reset scroll positions on mount
  useEffect(() => {
    // CRITICAL: Reset ALL scroll positions immediately on mount
    // This must happen before any layout calculations
    const resetAllScrolls = () => {
      if (itemHistoryRef.current) {
        itemHistoryRef.current.scrollTop = 0;
      }
      if (modalContentRef.current) {
        modalContentRef.current.scrollTop = 0;
      }
      // Also reset window scroll if any
      window.scrollTo(0, 0);
    };
    
    // Reset immediately
    resetAllScrolls();
    
    // Reset scroll to top - CRITICAL: must reset both history and content scroll
    if (itemHistoryRef.current) {
      itemHistoryRef.current.scrollTop = 0;
      
      // Also reset modal-content scroll if it exists
      const modalContent = modalContentRef.current;
      if (modalContent) {
        modalContent.scrollTop = 0;
      }
    }
  }, [item.id]);

  const handleRefresh = () => {
    loadHistory(true); // Force reload
    if (onRefresh) onRefresh();
  };

  const handleMarkReplacementSuccess = () => {
    // Manual test checklist (smoke test):
    // 1. Open item details sheet
    // 2. Tap "Отметить замену"
    // 3. Fill form and submit
    // 4. ✅ Toast appears centered with "Готово" / "Замена сохранена"
    // 5. ✅ Sheet closes automatically
    // 6. ✅ /items list shows updated "Последняя замена" (no manual reload)
    // 7. ✅ Home "Скоро замена" recalculates (item may disappear or move)
    // 8. ✅ No double refresh loops (router.refresh called once)
    // 9. ✅ Rapid taps create only one event (button disabled while submitting)
    
    // Show toast first (before closing sheet to ensure it's called)
    // Toast provider is global, so it will persist even if sheet unmounts
    toast.success({
      title: t("Готово"),
      subtitle: t("Замена отмечена"),
      durationMs: 2000,
    });
    
    // Close the details sheet
    onClose();
    
    // Refresh data (history and parent component)
    // This will trigger router.refresh() in AddServiceEventForm as well,
    // but hasRefreshedRef guard prevents double refresh
    handleRefresh();
  };

  // Show only relevant interval based on measurement_mode
  const intervals: string[] = [];
  if (item.interval_km) intervals.push(RU.items.everyKm.replace('{value}', formatNumber(item.interval_km)));
  if (item.interval_days || item.interval_months) intervals.push(systemText(formatInterval(item.interval_months ?? 0,item.interval_days ?? 0)));

  // Get last event: from prop, or from history if available
  const lastEvent = propLastEvent ?? null;

  // Calculate status using new helper (forecasts run on the estimated odometer)
  const currentMileage = estimatedOdometer.estimatedKm;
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
    <ModalSheet label={item.title} onClose={onClose} dismissOnBackdrop>
      <div className="modal-content" ref={modalContentRef} onClick={(e) => e.stopPropagation()}>
        <div className="item-details-header">
          {/* Grabber bar - iOS style */}
          <div className="sheet-grabber" />
          
          {/* Header top row: title + close button */}
          <div className="item-details-header-row">
            <div>
              <h2 className="item-details-title">{item.title}</h2>
              {intervals.length > 0 && (
                <div className="item-details-sub">{intervals.join(' • ')}</div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="close-button"
              aria-label={RU.items.closeButton}
            >
              ×
            </button>
          </div>

          {/* Tabs - part of sticky header */}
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

        {/* Scrollable body content - wraps tab content */}
        <div className="item-details-body" ref={itemDetailsBodyRef}>
          {activeTab === 'history' ? (
            <div className="item-history">
            <h3 className="item-history-title">{RU.items.historyTitle}</h3>
            {isLoading ? (
              <div className="item-history-loading">

                {t("Загрузка…")}
              </div>
            ) : error ? (
              <div className="item-history-error">
                {errorMessageText(error)}
              </div>
            ) : history.length === 0 ? (
              <div className="item-history-empty">
                {RU.items.historyEmpty}
              </div>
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

            {/* Intervals - show only relevant based on measurement_mode */}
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
                      <div className="calc-row" style={{ marginTop: '4px', fontSize: '12px', color: 'rgba(0,0,0,0.55)' }}>
                        <span className="k">{t("Следующая замена")}</span>
                        <span className="v">{statusResult.approximateLimit && '≈ '}{formatNumber(statusResult.primary.dueValue)} {RU.common.km}</span>
                      </div>
                      {/* Show predicted days for km mode if available */}
                      {statusResult.remainingDays !== null && statusResult.remainingDays > 0 && (
                        <div className="calc-row" style={{ marginTop: '4px', fontSize: '12px', color: 'rgba(0,0,0,0.55)' }}>
                          <span className="k">{t("Прогноз дней")}</span>
                          <span className="v">≈ {systemText(formatTime(statusResult.remainingDays,statusResult.today))}</span>
                        </div>
                      )}
                      {item.measurement_mode === 'km' && statusResult.remainingKm !== null && statusResult.remainingDays === null && (
                        <div className="calc-row" style={{ marginTop: '4px', fontSize: '12px', color: 'rgba(0,0,0,0.55)' }}>
                          <span className="k">{t("Прогноз дней")}</span>
                          <span className="v">{RU.items.details.calcNoForecast}</span>
                        </div>
                      )}
                    </>
                  )}
                  {statusResult.primary.kind === 'time' && item.measurement_mode === 'calendar' && (
                    <div className="calc-row" style={{ marginTop: '4px', fontSize: '12px', color: 'rgba(0,0,0,0.55)' }}>
                      <span className="k">{t("Следующая замена")}</span>
                      <span className="v">{new Date(statusResult.primary.dueValue).toLocaleDateString(undefined, {timeZone:'UTC'})}</span>
                    </div>
                  )}
                </div>

                {/* Secondary metric (if available) - only for calendar mode with both intervals */}
                {statusResult.secondary && item.measurement_mode === 'calendar' && (
                  <div className="calc-block">
                    <div className="calc-row" style={{ marginBottom: '8px', fontWeight: 600, fontSize: '13px' }}>
                      <span>{RU.items.details.calcSecondary}</span>
                    </div>
                    <div className="calc-row">
                      <span className="k" style={{ fontSize: '13px' }}>{systemText(statusResult.secondary.label)}</span>
                      <span className="v" style={{ fontSize: '13px' }}>
                        {statusResult.secondary.remainingValue !== null
                          ? formatMetricValue(statusResult.secondary.remainingValue, statusResult.secondary.unit)
                          : '—'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Status explanation */}
                <div className="calc-block">
                  <div className="calc-row" style={{ marginBottom: '8px', fontWeight: 600 }}>
                    <span>{RU.items.details.calcStatusWhy}</span>
                  </div>
                  <div className="calc-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '4px' }}>
                    <span style={{ 
                      fontSize: '13px', 
                      color: statusResult.status === 'OVERDUE' ? '#c33' : statusResult.status === 'SOON' ? '#f59e0b' : 'rgba(0,0,0,0.7)' 
                    }}>
                      {systemText(statusResult.why)}
                    </span>
                  </div>
                </div>
              </>
            )}
            </div>
          )}
        </div>

        <div className="item-details-actions" ref={footerRef}>
          <button
            type="button"
            onClick={() => onOpenSettings(item)}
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
    </ModalSheet>
  );
}

