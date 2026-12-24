'use client';

import {useReplacement} from './useReplacement';
import { useCopy } from '@/lib/i18n/client';

import ModalSheet from './ModalSheet';

import { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createServiceItem, updateServiceItem, deleteServiceItem } from '@/lib/actions/serviceActions';
import { parseMileageInput, trimWhitespace } from '@/lib/utils/numberFormat';
import type { ServiceItem } from '@/lib/db/types';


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
      const scrollable = target.closest('.form-content');
      if (scrollable) {
        // Only allow swipe if at the very top of scrollable content
        if (scrollable.scrollTop > 5) {
          return; // User is scrolling content, don't start swipe
        }
        // Check if content is actually scrollable
        if (scrollable.scrollHeight > scrollable.clientHeight + 5) {
          // Content is scrollable, only allow swipe from top
          if (scrollable.scrollTop > 0) {
            return;
          }
        }
      }
      handleStart(e.touches[0].clientY);
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!isDraggingRef.current || startYRef.current === null) return;
      
      const target = e.target as HTMLElement;
      const scrollEl = target.closest('.form-content') as HTMLElement | null;
      
      // If touch is on scrollable content, check if user is trying to scroll
      if (scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight + 1) {
        const deltaY = e.touches[0].clientY - startYRef.current;
        const atTop = scrollEl.scrollTop <= 0;
        const atBottom = scrollEl.scrollTop >= scrollEl.scrollHeight - scrollEl.clientHeight - 1;
        
        // If user is attempting to scroll content, DO NOT preventDefault
        // Allow scroll in any direction when not at boundaries, or when scrolling within content
        if (!atTop && deltaY > 0) {
          // Scrolling down within content - allow native scroll
          isDraggingRef.current = false;
          startYRef.current = null;
          currentYRef.current = null;
          element.style.transition = '';
          element.style.transform = '';
          return;
        }
        if (!atBottom && deltaY < 0) {
          // Scrolling up within content - allow native scroll
          isDraggingRef.current = false;
          startYRef.current = null;
          currentYRef.current = null;
          element.style.transition = '';
          element.style.transform = '';
          return;
        }
        if (atTop && deltaY < 0) {
          // Scrolling up while at top - allow native scroll
          isDraggingRef.current = false;
          startYRef.current = null;
          currentYRef.current = null;
          element.style.transition = '';
          element.style.transform = '';
          return;
        }
        if (atBottom && deltaY > 0) {
          // Scrolling down while at bottom - allow native scroll
          isDraggingRef.current = false;
          startYRef.current = null;
          currentYRef.current = null;
          element.style.transition = '';
          element.style.transform = '';
          return;
        }
        
        // Only allow sheet-drag/swipe-to-close when: at top, dragging down, with threshold
        const DRAG_THRESHOLD = 10;
        if (atTop && deltaY > DRAG_THRESHOLD && scrollEl.scrollTop === 0) {
          // This is a clear drag gesture for swipe-to-close
          e.preventDefault();
          handleMove(e.touches[0].clientY);
          return;
        }
        
        // If at top but small movement, likely scroll attempt - don't preventDefault
        if (atTop && Math.abs(deltaY) <= DRAG_THRESHOLD) {
          isDraggingRef.current = false;
          startYRef.current = null;
          currentYRef.current = null;
          element.style.transition = '';
          element.style.transform = '';
          return;
        }
      }
      
      // If scrollEl doesn't exist (touch on header/grabber/outside content), allow drag
      e.preventDefault();
      handleMove(e.touches[0].clientY);
    };

    const handleTouchEnd = () => {
      handleEnd();
    };

    // Pointer events (for mouse support)
    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return; // Only handle touch
      const target = e.target as HTMLElement;
      const scrollable = target.closest('.form-content');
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
      if (!isDraggingRef.current || e.pointerType === 'mouse' || startYRef.current === null) return;
      
      const target = e.target as HTMLElement;
      const scrollEl = target.closest('.form-content') as HTMLElement | null;
      
      // If touch is on scrollable content, check if user is trying to scroll
      if (scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight + 1) {
        const deltaY = e.clientY - startYRef.current;
        const atTop = scrollEl.scrollTop <= 0;
        const atBottom = scrollEl.scrollTop >= scrollEl.scrollHeight - scrollEl.clientHeight - 1;
        
        // If user is attempting to scroll content, DO NOT preventDefault
        if (!atTop && deltaY > 0) {
          // Scrolling down within content - allow native scroll
          isDraggingRef.current = false;
          startYRef.current = null;
          currentYRef.current = null;
          startTimeRef.current = null;
          element.style.transition = '';
          element.style.transform = '';
          return;
        }
        if (!atBottom && deltaY < 0) {
          // Scrolling up within content - allow native scroll
          isDraggingRef.current = false;
          startYRef.current = null;
          currentYRef.current = null;
          startTimeRef.current = null;
          element.style.transition = '';
          element.style.transform = '';
          return;
        }
        if (atTop && deltaY < 0) {
          // Scrolling up while at top - allow native scroll
          isDraggingRef.current = false;
          startYRef.current = null;
          currentYRef.current = null;
          startTimeRef.current = null;
          element.style.transition = '';
          element.style.transform = '';
          return;
        }
        if (atBottom && deltaY > 0) {
          // Scrolling down while at bottom - allow native scroll
          isDraggingRef.current = false;
          startYRef.current = null;
          currentYRef.current = null;
          startTimeRef.current = null;
          element.style.transition = '';
          element.style.transform = '';
          return;
        }
        
        // Only allow sheet-drag/swipe-to-close when: at top, dragging down, with threshold
        const DRAG_THRESHOLD = 10;
        if (atTop && deltaY > DRAG_THRESHOLD && scrollEl.scrollTop === 0) {
          // This is a clear drag gesture for swipe-to-close
          e.preventDefault();
          handleMove(e.clientY);
          return;
        }
        
        // If at top but small movement, likely scroll attempt - don't preventDefault
        if (atTop && Math.abs(deltaY) <= DRAG_THRESHOLD) {
          isDraggingRef.current = false;
          startYRef.current = null;
          currentYRef.current = null;
          startTimeRef.current = null;
          element.style.transition = '';
          element.style.transform = '';
          return;
        }
      }
      
      // If scrollEl doesn't exist (touch on header/grabber/outside content), allow drag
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

interface AddServiceItemFormProps {
  mode?: 'create' | 'edit';
  initialItem?: ServiceItem;
  onClose?: () => void;
  onSuccess?: () => void; // Callback after successful save/delete
  onReturnToDetails?: (itemId: string) => void; // Callback to return to Item Details Sheet after edit (only for edit-from-details flow)
}

export default function AddServiceItemForm({ 
  mode = 'create', 
  initialItem,
  onClose,
  onSuccess,
  onReturnToDetails
}: AddServiceItemFormProps = {}) {
  const { formatMileageInput, RU, t, errorMessageText } = useCopy();
  const [isOpen, setIsOpen] = useState(mode === 'edit');
  const [title, setTitle] = useState(initialItem?.title || '');
  const [measurementMode, setMeasurementMode] = useState<'km' | 'calendar' | 'both'>('km');
  const [intervalKm, setIntervalKm] = useState('');
  const [intervalYears, setIntervalYears] = useState(0);
  const [intervalMonths, setIntervalMonths] = useState(0);
  const [intervalDaysParts, setIntervalDaysParts] = useState(0);
  const [warnKm,setWarnKm] = useState('');
  const [first,setFirst] = useState(false);
  const replacement = useReplacement(isOpen && first);
  const request = useRef<string|null>(null);
  const resetCycle = () => {
    setFirst(false); setWarnKm(''); setIntervalYears(0); setIntervalMonths(0); setIntervalDaysParts(0);
    request.current=null;
  };
  const [notifyBeforeDays, setNotifyBeforeDays] = useState(initialItem?.notify_before_days ? String(initialItem.notify_before_days) : (mode === 'create' ? '30' : ''));
  
  const handleMeasurementModeChange = setMeasurementMode;
  const [note, setNote] = useState(initialItem?.note || '');
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const router = useRouter();
  const titleInputRef = useRef<HTMLInputElement>(null);
  const hasRefreshedRef = useRef(false); // Guard to prevent multiple refreshes
  const formRef = useRef<HTMLFormElement>(null);
  const deleteConfirmRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen && titleInputRef.current) {
      titleInputRef.current.focus();
    }
    // Reset refresh guard when form opens/closes or item changes
    hasRefreshedRef.current = false;
  }, [isOpen, initialItem?.id, mode]);

  // Update form when initialItem changes (for edit mode)
  useEffect(() => {
    if (initialItem && mode === 'edit') {
      setTitle(initialItem.title || '');
      setMeasurementMode(initialItem.interval_km && (initialItem.interval_days || initialItem.interval_months) ? 'both' : initialItem.measurement_mode);
      setIntervalKm(initialItem.interval_km ? formatMileageInput(String(initialItem.interval_km)) : '');
      setIntervalYears(Math.floor((initialItem.interval_months ?? 0)/12));
      setIntervalMonths((initialItem.interval_months ?? 0)%12);
      setIntervalDaysParts(initialItem.interval_extra_days ?? initialItem.interval_days ?? 0);
      setWarnKm(String(initialItem.notify_before_km ?? ''));
      setNotifyBeforeDays(initialItem.notify_before_days ? String(initialItem.notify_before_days) : '');
      setNote(initialItem.note || '');
    }
  }, [initialItem?.id, initialItem?.title, initialItem?.measurement_mode, initialItem?.interval_km, initialItem?.interval_days, initialItem?.interval_months, initialItem?.interval_extra_days, initialItem?.notify_before_km, initialItem?.notify_before_days, initialItem?.note, mode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    // Валидация: название обязательно
    if (!title.trim()) {
      setError(RU.items.errorTitleRequired);
      setIsSubmitting(false);
      return;
    }

    // Валидация: интервал обязателен в зависимости от режима
    const kmValue = intervalKm.trim() ? parseMileageInput(intervalKm) : null;
    
    const months = measurementMode === 'km' ? 0 : intervalYears*12+intervalMonths;
    if (measurementMode !== 'calendar' && (!kmValue || kmValue <= 0)) {
      setError(RU.items.intervalKmRequired); setIsSubmitting(false); return;
    }
    if (months > 1200 || (measurementMode !== 'km' && !months && !intervalDaysParts)) {
      setError(RU.items.intervalDaysRequired); setIsSubmitting(false); return;
    }
    if (first && replacement.conflict) { setIsSubmitting(false); return; }
    if (first && !parseMileageInput(replacement.value)) {
      setError(RU.items.serviceEvent.errorMileageRequired); setIsSubmitting(false); return;
    }
    // Валидация: notifyBeforeDays обязателен
    const notifyDaysValue = notifyBeforeDays.trim() ? parseInt(notifyBeforeDays.trim(), 10) : null;

    if (!notifyDaysValue || isNaN(notifyDaysValue) || notifyDaysValue <= 0) {
      setError(RU.items.errorNotifyBeforeDaysRequired);
      setIsSubmitting(false);
      return;
    }

    // Валидация: максимальное значение 365 дней
    if (notifyDaysValue > 365) {
      setError(t("Поле «Уведомлять за, дней» не должно превышать 365 дней"));
      setIsSubmitting(false);
      return;
    }

    try {
      // Prepare interval values: send null for hidden field
      const finalIntervalKm = measurementMode !== 'calendar' ? kmValue : null;
      const finalIntervalDays = measurementMode !== 'km' ? intervalDaysParts : null;

      // Use measurementMode from state (explicit user choice, no auto-detection)
      if (mode === 'edit' && initialItem) {
        // Update existing item
        await updateServiceItem(initialItem.id, {
          title: trimWhitespace(title),
          intervalKm: finalIntervalKm,
          intervalDays: finalIntervalDays,
          notifyBeforeDays: notifyDaysValue,
          notifyBeforeKm: finalIntervalKm && warnKm ? Number(warnKm) : null,
          intervalMonths: months,
          measurementMode: measurementMode === 'both' ? 'calendar' : measurementMode,
          note: note ? trimWhitespace(note) : null,
        });
      } else {
        // Create new item
        await createServiceItem({
          requestId: request.current ??= crypto.randomUUID(),
          replacement: first ? {occurredAt:replacement.at,mileageKm:parseMileageInput(replacement.value)!,
            mileageSource:replacement.source} : undefined,
          title: trimWhitespace(title),
          intervalKm: finalIntervalKm,
          intervalDays: finalIntervalDays,
          notifyBeforeDays: notifyDaysValue,
          notifyBeforeKm: finalIntervalKm && warnKm ? Number(warnKm) : null,
          intervalMonths: months,
          measurementMode: measurementMode === 'both' ? 'calendar' : measurementMode,
          note: note ? trimWhitespace(note) : null,
        });
      }

      // Success: show success message, refresh, then auto-close form
      setError(null);
      setSuccessMessage(mode === 'edit' ? RU.items.successSaved : RU.items.successSaved);
      
      // Refresh only once after successful action
      if (!hasRefreshedRef.current) {
        hasRefreshedRef.current = true;
        await router.refresh();
        if (onSuccess) onSuccess();
      }
      
      // Auto-close form after showing success message (800ms delay)
      setTimeout(() => {
        // Reset form and close
        setTitle('');
        setMeasurementMode('km');
        setIntervalKm('');
        resetCycle();
        setNotifyBeforeDays(mode === 'create' ? '30' : '');
        setNote('');
        setSuccessMessage(null);
        setIsOpen(false);
        
        // If edit mode and onReturnToDetails is provided, return to Item Details Sheet
        if (mode === 'edit' && initialItem && onReturnToDetails) {
          onReturnToDetails(initialItem.id);
        } else {
          // Otherwise, use standard close behavior
          if (onClose) onClose();
        }
      }, 800);
    } catch (err) {
      setSuccessMessage(null); // Clear success message on error
      const errorMessage = err instanceof Error ? err.message : (mode === 'edit' ? RU.items.errorUpdateFailed : RU.items.errorFailedToAdd);
      // Map known errors to RU strings
      if (errorMessage.includes('At least one interval') || errorMessage.includes('хотя бы один интервал')) {
        setError(RU.items.errorIntervalRequired);
      } else if (errorMessage.includes('Название обязательно') || errorMessage.includes('title')) {
        setError(RU.items.errorTitleRequired);
      } else if (errorMessage.includes('положительным числом') || errorMessage.includes('positive')) {
        setError(RU.items.errorInvalidInterval);
      } else {
        setError(errorMessage);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!initialItem || mode !== 'edit') return;

    setIsSubmitting(true);
    setError(null);

    try {
      await deleteServiceItem(initialItem.id);
      
      // Refresh only once after successful deletion
      if (!hasRefreshedRef.current) {
        hasRefreshedRef.current = true;
        await router.refresh();
        if (onSuccess) onSuccess();
      }
      
      // Close form AFTER refresh
      setIsOpen(false);
      if (onClose) onClose();
      setShowDeleteConfirm(false);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : RU.items.errorDeleteFailed;
      setError(errorMessage);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = () => {
    setIsOpen(false);
    if (mode === 'create') {
      setTitle('');
      setMeasurementMode('km');
      setIntervalKm('');
      resetCycle();
      setNotifyBeforeDays('30');
      setNote('');
    }
    setError(null);
    setSuccessMessage(null);
    if (onClose) onClose();
  };

  const handleDeleteCancel = () => {
    setShowDeleteConfirm(false);
  };

  // Swipe-to-close gesture for main form
  useSwipeToClose<HTMLFormElement>(formRef, handleCancel, isOpen && !showDeleteConfirm);

  // Swipe-to-close gesture for delete confirmation
  useSwipeToClose<HTMLDivElement>(deleteConfirmRef, handleDeleteCancel, isOpen && showDeleteConfirm);

  return (
    <>
      {mode === 'create' && (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="add-mileage-button"
      >
        {RU.items.addItem}
      </button>
      )}
      {isOpen && (
    <ModalSheet label={mode === 'edit' ? RU.items.editTitle : RU.items.formTitle} onClose={handleCancel} busy={isSubmitting} dismissOnBackdrop={mode === 'edit'} returnFocusSelector=".add-mileage-button">
      <form ref={formRef} onSubmit={handleSubmit} className="add-mileage-form">
        <div className="form-header">
          {/* Grabber bar - iOS style */}
          <div className="sheet-grabber" />
          
          <div className="form-header-content">
            <h2>{mode === 'edit' ? RU.items.editTitle : RU.items.formTitle}</h2>
            <button
              type="button"
              onClick={handleCancel}
              className="close-button"
              aria-label={RU.common.close}
              disabled={isSubmitting}
            >
              ×
            </button>
          </div>
        </div>

        <div className="form-content">
          {error && <div className="error-message">{errorMessageText(error)}</div>}
          {successMessage && <div className="success-message">{successMessage}</div>}

          <div className="form-field">
          <label htmlFor="title">{RU.items.titleLabel}</label>
          <input
            ref={titleInputRef}
            id="title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            disabled={isSubmitting}
            placeholder={RU.items.titlePlaceholder}
            className="mileage-input"
          />
        </div>

        <div className="form-field">
          <label>{RU.items.measurementModeLabel}</label>
          <div className="segmented">
            <button
              type="button"
              className={measurementMode === 'km' ? 'active' : ''}
              onClick={() => handleMeasurementModeChange('km')}
              disabled={isSubmitting}
            >
              {RU.items.measurementModeKm}
            </button>
            <button
              type="button"
              className={measurementMode === 'calendar' ? 'active' : ''}
              onClick={() => handleMeasurementModeChange('calendar')}
              disabled={isSubmitting}
            >
              {RU.items.measurementModeCalendar}
            </button>
            <button type="button" className={measurementMode === 'both' ? 'active' : ''}
              onClick={()=>handleMeasurementModeChange('both')} disabled={isSubmitting}>{t('По пробегу или времени')}</button>
          </div>
          <small className="form-help-text">
            {measurementMode === 'km' 
              ? RU.items.measurementModeHelpKm 
              : measurementMode === 'both' ? t('По пробегу или времени') : RU.items.measurementModeHelpCalendar}
          </small>
        </div>

        {/* Show intervalKm only for km mode */}
        {measurementMode !== 'calendar' && (
          <div className="form-field">
            <label htmlFor="intervalKm">
              {RU.items.intervalKmLabel}
              <span style={{ color: '#dc2626' }}> *</span>
            </label>
            <input
              id="intervalKm"
              type="text"
              inputMode="numeric"
              pattern="[0-9,\s]*"
              value={formatMileageInput(intervalKm)}
              onChange={(e) => setIntervalKm(formatMileageInput(e.target.value))}
              disabled={isSubmitting}
              placeholder={RU.items.intervalKmPlaceholder}
              className="mileage-input"
              required
            />
          </div>
        )}

        {/* Calendar components remain independent, including legacy exact days */}
        {measurementMode !== 'km' && (
          <div className="form-field">
            <label>
              {RU.items.intervalCalendarLabel}
              <span style={{ color: '#dc2626' }}> *</span>
            </label>
            <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:8}}>
              {([
                [t('Годы'), intervalYears, setIntervalYears, 100],
                [t('Месяцы'), intervalMonths, setIntervalMonths, 1200],
                [t('Дни'), intervalDaysParts, setIntervalDaysParts, 36500],
              ] as const).map(([label, value, setValue, max]) => (
                <label key={label}>{label}
                  <input type="number" inputMode="numeric" className="mileage-input" min="0" max={max}
                    value={value || ''} placeholder="0" disabled={isSubmitting}
                    onChange={event => setValue(Number(event.target.value))}/>
                </label>
              ))}
            </div>
          </div>
        )}

        <div className="form-field">
          <label htmlFor="notifyBeforeDays">
            {RU.items.notifyBeforeDaysLabel}
            <span style={{ color: '#dc2626' }}> *</span>
          </label>
          <input
            id="notifyBeforeDays"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={notifyBeforeDays}
            onChange={(e) => setNotifyBeforeDays(e.target.value.replace(/\D/g, ''))}
            required
            disabled={isSubmitting}
            placeholder={RU.items.notifyBeforeDaysPlaceholder}
            className="mileage-input"
          />
          <small className="form-help-text">{RU.items.notifyBeforeDaysHelp}</small>
        </div>


        {measurementMode !== 'calendar' && <label className="form-field">{t('Напомнить за (км)')}
          <input type="number" min="1" value={warnKm} onChange={e=>setWarnKm(e.target.value)} className="mileage-input"/></label>}
        {mode === 'create' && <div className="form-field">
          <label><input type="checkbox" checked={first} onChange={e=>setFirst(e.target.checked)}/> {t('Указать последнюю замену')}</label>
          {first && <>
            <input aria-label={RU.items.serviceEvent.changeDate} type="datetime-local" required className="date-input"
              value={replacement.date} onChange={e=>replacement.setDate(e.target.value)}/>
            <label>{RU.items.serviceEvent.mileageLabel}<input inputMode="numeric" required className="mileage-input"
              value={formatMileageInput(replacement.value)} onChange={e=>replacement.manual(e.target.value)}/></label>
            <small>{replacement.conflict && <span role="alert">{replacement.conflict}<br /></span>}{replacement.label} · <button type="button" className="toggle-button" onClick={()=>replacement.manual(null)}>{t('Пересчитать')}</button></small>
          </>}
        </div>}
        <div className="form-field">
          <label htmlFor="note">{RU.items.noteLabel}</label>
          <textarea
            id="note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={isSubmitting}
            placeholder={RU.items.notePlaceholder}
            rows={3}
            className="note-input"
          />
        </div>

        {/* Delete button (only in edit mode) */}
        {mode === 'edit' && (
          <div className="form-field">
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              disabled={isSubmitting}
              className="delete-item-button"
            >
              {RU.items.deleteButton}
            </button>
          </div>
        )}
        </div>

        <div className="form-actions">
          <button
            type="button"
            onClick={handleCancel}
            disabled={isSubmitting}
            className="cancel-button"
          >
            {RU.mileageForm.cancel}
          </button>
          <button
            type="submit"
            disabled={isSubmitting || !!successMessage || !title.trim()}
            className="submit-button"
          >
            {isSubmitting 
              ? (mode === 'edit' ? RU.items.savingChanges : RU.mileageForm.saving)
              : (mode === 'edit' ? RU.items.saveChanges : RU.mileageForm.save)
            }
          </button>
        </div>
      </form>

      {/* Delete confirmation */}
      {showDeleteConfirm && (
        <ModalSheet label={RU.items.deleteConfirmTitle} onClose={handleDeleteCancel} busy={isSubmitting}>
          <div ref={deleteConfirmRef} className="add-mileage-form">
            <div className="form-header">
              {/* Grabber bar - iOS style */}
              <div className="sheet-grabber" />
              
              <div className="form-header-content">
                <h2>{RU.items.deleteConfirmTitle}</h2>
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirm(false)}
                  className="close-button"
                  aria-label={RU.common.close}
                  disabled={isSubmitting}
                >
                  ×
                </button>
              </div>
            </div>

            <div className="form-content">
              <div className="form-field">
                <p className="delete-confirm-message">{RU.items.deleteConfirmText}</p>
              </div>
            </div>

            <div className="form-actions">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                disabled={isSubmitting}
                className="cancel-button"
              >
                {RU.items.cancelDelete}
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={isSubmitting}
                className="delete-button"
              >
                {isSubmitting ? RU.items.savingChanges : RU.items.confirmDelete}
              </button>
            </div>
          </div>
        </ModalSheet>
      )}
    </ModalSheet>
      )}
    </>
  );
}

