'use client';

import {useReplacement} from './useReplacement';
import { useCopy } from '@/lib/i18n/client';

import { checkWrite } from '@/lib/actions/checkWrite';
import { Icon } from './Icon';
import ModalSheet from './ModalSheet';

import { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createServiceItem, updateServiceItem, deleteServiceItem } from '@/lib/actions/serviceActions';
import { parseMileageInput, trimWhitespace } from '@/lib/utils/numberFormat';
import type { ServiceItem } from '@/lib/db/types';


import { useSwipeToClose } from './useSwipeToClose';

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
  const [started, setStarted] = useState(false);
  const replacement = useReplacement(isOpen && started);
  const request = useRef<string|null>(null);
  const resetCycle = () => {
    setStarted(false); setFirst(false); setWarnKm(''); setIntervalYears(0); setIntervalMonths(0); setIntervalDaysParts(0);
    request.current=null;
  };
  const [notifyBeforeDays, setNotifyBeforeDays] = useState(initialItem?.notify_before_days ? String(initialItem.notify_before_days) : (mode === 'create' ? '30' : ''));
  
  const handleMeasurementModeChange = setMeasurementMode;
  const [note, setNote] = useState(initialItem?.note || '');
  const [error, setError] = useState<string | null>(null);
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

  const saving = useRef(false);
  const unconfirmed = t('Сохранение не подтверждено. Проверьте запись перед повтором.');
  const confirmed = t('Предыдущая запись уже сохранена. Проверьте её перед изменением.');
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving.current) return;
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

    saving.current = true;
    try {
      if (request.current && await checkWrite('item', request.current)) {
        setError(confirmed);
        return;
      }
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

      setError(null);
      setTitle('');
      setMeasurementMode('km');
      setIntervalKm('');
      resetCycle();
      setNotifyBeforeDays('30');
      setNote('');
      setIsOpen(false);
      onSuccess?.();
      if (mode === 'edit' && initialItem && onReturnToDetails) onReturnToDetails(initialItem.id);
      else onClose?.();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : (mode === 'edit' ? RU.items.errorUpdateFailed : RU.items.errorFailedToAdd);
      // Map known errors to RU strings
      if (errorMessage.includes('At least one interval') || errorMessage.includes('хотя бы один интервал')) {
        setError(RU.items.errorIntervalRequired);
      } else if (errorMessage.includes('Название обязательно') || errorMessage.includes('title')) {
        setError(RU.items.errorTitleRequired);
      } else if (errorMessage.includes('положительным числом') || errorMessage.includes('positive')) {
        setError(RU.items.errorInvalidInterval);
      } else {
        setError(unconfirmed);
      }
    } finally {
      saving.current = false;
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
    if (saving.current || (error === unconfirmed && !confirm(t('Изменения не сохранены. Закрыть форму?')))) return;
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
    if (onClose) onClose();
  };

  const handleDeleteCancel = () => {
    setShowDeleteConfirm(false);
  };

  // Swipe-to-close gesture for main form
  useSwipeToClose<HTMLFormElement>(formRef, handleCancel, isOpen && !showDeleteConfirm && !isSubmitting);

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
        <Icon name="plus" />{RU.items.addItem}
      </button>
      )}
      {isOpen && (
    <ModalSheet label={mode === 'edit' ? RU.items.editTitle : RU.items.formTitle} onClose={handleCancel} busy={isSubmitting} dismissOnBackdrop={mode === 'edit'} returnFocusSelector=".add-mileage-button">
      <form ref={formRef} onInvalid={e => {
        const panel = (e.target as HTMLElement).closest('details');
        if (panel) panel.open = true;
      }} onSubmit={handleSubmit} className="add-mileage-form">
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
              <Icon name="close" />
            </button>
          </div>
        </div>

        <div className="form-content">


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
              <span style={{ color: 'var(--r)' }}> *</span>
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
              <span style={{ color: 'var(--r)' }}> *</span>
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

        {mode === 'create' && <div className="form-field">
          <label><input type="checkbox" checked={first} onChange={e => { setFirst(e.target.checked); setStarted(true); }}/> {t('Указать последнюю замену')}</label>
          {first && <>
            <input aria-label={RU.items.serviceEvent.changeDate} type="datetime-local" required className="date-input"
              value={replacement.date} onChange={e=>replacement.setDate(e.target.value)}/>
            <label>{RU.items.serviceEvent.mileageLabel}<input inputMode="numeric" required className="mileage-input"
              value={formatMileageInput(replacement.value)} onChange={e=>replacement.manual(e.target.value)}/></label>
            <small>{replacement.conflict && <span role="alert">{replacement.conflict}<br /></span>}{replacement.label} · <button type="button" className="toggle-button" onClick={()=>replacement.manual(null)}>{t('Пересчитать')}</button></small>
          </>}
        </div>}
        <details className="thresholds">
          <summary>{RU.items.details.calcNotifyThresholds} · {notifyBeforeDays} {RU.units.daysShort}
            {measurementMode !== 'calendar' && warnKm && <> · {warnKm} {RU.common.km}</>}
          </summary>
        <div className="form-field">
          <label htmlFor="notifyBeforeDays">
            {RU.items.notifyBeforeDaysLabel}
            <span style={{ color: 'var(--r)' }}> *</span>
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
        </details>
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

        {error && <div className="error-message" role="alert">{errorMessageText(error)}</div>}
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
            disabled={isSubmitting || !title.trim()}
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
                  <Icon name="close" />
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

