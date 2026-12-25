'use client';

import {useReplacement} from './useReplacement';
import { useCopy } from '@/lib/i18n/client';

import { checkWrite } from '@/lib/actions/checkWrite';
import { Icon } from './Icon';
import ModalSheet from './ModalSheet';

import { useState, useRef, useEffect } from 'react';
import { addServiceEvent } from '@/lib/actions/serviceActions';
import { parseMileageInput, trimWhitespace } from '@/lib/utils/numberFormat';

import { LocalDateTime } from './LocalDateTime';

import { useSwipeToClose } from './useSwipeToClose';

interface AddServiceEventFormProps {
  serviceItemId: string;
  serviceItemTitle: string;
  /** Last actual odometer reading; prefilled into the field and shown as a hint. */
  defaultMileage?: number | null;
  /** Date of that reading, if known. */
  lastReadingAt?: string | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export default function AddServiceEventForm({
  serviceItemId,
  serviceItemTitle,
  defaultMileage,
  lastReadingAt = null,
  isOpen,
  onClose,
  onSuccess,
}: AddServiceEventFormProps) {
  const { formatMileageInput, formatNumber, RU, t, errorMessageText } = useCopy();
  const estimate = useReplacement(isOpen);
  const {date: occurredAt, setDate:setOccurredAt, manual:setMileageKm, value:mileageKm} = estimate;
  const request = useRef<string|null>(null);

  const [showNote, setShowNote] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const mileageInputRef = useRef<HTMLInputElement>(null);
  const hasRefreshedRef = useRef(false); // Guard to prevent multiple refreshes
  const formRef = useRef<HTMLFormElement>(null);

  // Swipe-to-close gesture


  useEffect(() => {
    if (isOpen) {
      // Сбрасываем форму при открытии
      setMileageKm(null);
      request.current = null;
      setNote('');

      setShowNote(false);
      setError(null);
      // Reset refresh guard when form opens
      hasRefreshedRef.current = false;
      // Фокус на поле пробега
      mileageInputRef.current?.focus();
    }
  }, [isOpen]);

  const saving = useRef(false);
  const unconfirmed = t('Сохранение не подтверждено. Проверьте запись перед повтором.');
  const confirmed = t('Предыдущая запись уже сохранена. Проверьте её перед изменением.');
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving.current) return;
    setError(null);
    setIsSubmitting(true);

    if (estimate.conflict) { setIsSubmitting(false); return; }
    const mileage = parseMileageInput(mileageKm);
    
    if (mileage === null || mileage <= 0) {
      if (!mileageKm.trim()) {
        setError(RU.items.serviceEvent.errorMileageRequired);
      } else {
        setError(RU.items.serviceEvent.errorMileageInvalid);
      }
      setIsSubmitting(false);
      return;
    }

    saving.current = true;
    try {
      if (request.current && await checkWrite('event', request.current)) {
        setError(confirmed);
        return;
      }
      await addServiceEvent({
        serviceItemId,
        occurredAt: estimate.at,
        mileageSource:estimate.source, requestId:request.current ??= crypto.randomUUID(),
        mileageKm: mileage,
        note: note ? trimWhitespace(note) : null,
      });

      // Success: reset form
      setMileageKm(null);
      request.current = null;
      setNote('');

      setShowNote(false);
      
      // Call onSuccess BEFORE closing (to ensure toast/close actions happen before unmount)
      // Refresh only once after successful action (hasRefreshedRef guard prevents double refresh)
      if (!hasRefreshedRef.current) {
        hasRefreshedRef.current = true;
        // addServiceEvent() is a server action that calls revalidatePath('/') and
        // revalidatePath('/items', 'layout'), so Next.js already re-renders the current
        // route and returns the fresh RSC payload together with the action result.
        // onSuccess() only needs to handle client-owned state (toast, parent sheet,
        // and the /api/service-events history list, which RSC does not cover).
        if (onSuccess) {
          onSuccess();
        }
      }
      
      // Close form after success callback
      onClose();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : RU.items.serviceEvent.errorFailedToAdd;
      // Переводим известные ошибки с сервера
      if (errorMessage.includes('Service mileage cannot be less') || errorMessage.includes('less than latest odometer')) {
        setError(RU.items.serviceEvent.errorMileageTooLow);
      } else if (errorMessage.includes('Mileage required')) {
        setError(RU.items.serviceEvent.errorMileageRequired);
      } else {
        setError(unconfirmed);
      }
    } finally {
      saving.current = false;
      setIsSubmitting(false);
    }
  };

  const handleCancel = () => {
    if (saving.current || (error === unconfirmed && !confirm(t('Изменения не сохранены. Закрыть форму?')))) return;
    setMileageKm(null);
      request.current = null;
    setNote('');
    setError(null);

    setShowNote(false);
    onClose();
  };

  useSwipeToClose<HTMLFormElement>(formRef, handleCancel, isOpen && !isSubmitting);
  if (!isOpen) {
    return null;
  }

  return (
    <ModalSheet label={RU.items.markReplacement} onClose={handleCancel} busy={isSubmitting}>
      <form ref={formRef} onSubmit={handleSubmit} className="add-mileage-form">
        <div className="form-header">
          {/* Grabber bar - iOS style */}
          <div className="sheet-grabber" />
          
          <div className="form-header-content">
            <h2>{RU.items.markReplacement}</h2>
            <button
              type="button"
              onClick={handleCancel}
              className="close-button"
              aria-label={RU.common.close}
            >
              <Icon name="close" />
            </button>
          </div>
        </div>

        <div className="form-content">


          <b>{serviceItemTitle}</b>
          <div className="form-field">
            <label htmlFor="eventDate">{t('Когда заменили')}</label>
            <input type="datetime-local" id="eventDate" value={occurredAt} required
              onChange={e => setOccurredAt(e.target.value)} disabled={isSubmitting} className="date-input" />
          </div>
          <div className="form-field">
            <label htmlFor="serviceEventMileageKm">{RU.items.serviceEvent.mileageLabel}</label>
            <input
              ref={mileageInputRef}
              id="serviceEventMileageKm"
              type="text"
              inputMode="numeric"
              pattern="[0-9,\s]*"
              value={formatMileageInput(mileageKm)}
              onChange={(e) => setMileageKm(formatMileageInput(e.target.value))}
              required
              disabled={isSubmitting}
              placeholder={RU.items.serviceEvent.mileagePlaceholder}
              className="mileage-input"
              aria-describedby={defaultMileage ? 'serviceEventLastReading' : undefined}
            />
            <div className="form-field-hint">{estimate.conflict && <span role="alert">{estimate.conflict}<br /></span>}{estimate.label} · <button type="button" className="toggle-button" onClick={()=>setMileageKm(null)}>{t('Пересчитать')}</button></div>
            {defaultMileage ? (
              <p id="serviceEventLastReading" className="form-field-hint" data-testid="service-event-last-reading">
                {RU.items.serviceEvent.lastReading.replace('{value}', formatNumber(defaultMileage))}
                {lastReadingAt && <> · <LocalDateTime iso={lastReadingAt} dateOnly fallback="" /></>}
              </p>
            ) : null}
          </div>

          <div className="form-field">
            <button
              type="button"
              onClick={() => setShowNote(!showNote)}
              className="toggle-button"
            >
              {showNote ? '✓' : '○'} {RU.items.serviceEvent.noteLabel}
            </button>
            {showNote && (
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                disabled={isSubmitting}
                placeholder={RU.items.serviceEvent.notePlaceholder}
                rows={3}
                className="note-input"
              />
            )}
          </div>
        </div>

        {error && <div className="error-message" role="alert">{errorMessageText(error)}</div>}
        <div className="form-actions">
          <button
            type="button"
            onClick={handleCancel}
            disabled={isSubmitting}
            className="cancel-button"
          >
            {RU.items.serviceEvent.cancel}
          </button>
          <button
            type="submit"
            disabled={isSubmitting || !mileageKm}
            className="submit-button"
          >
            {isSubmitting ? RU.items.serviceEvent.saving : RU.items.serviceEvent.save}
          </button>
        </div>
      </form>
    </ModalSheet>
  );
}
