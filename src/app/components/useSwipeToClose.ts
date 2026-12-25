'use client';

import { useEffect } from 'react';
import { useCopy } from '@/lib/i18n/client';

// A drag must start on the sheet header. Inputs, text selection and scrolling
// inside the sheet always keep their native gestures.
export function useSwipeToClose<T extends HTMLElement>(
  elementRef: React.RefObject<T | null>, onClose: () => void, enabled = true,
) {
  const { t } = useCopy();
  useEffect(() => {
    const form = elementRef.current;
    const header = form?.querySelector<HTMLElement>('.form-header');
    if (!form || !header || !enabled) return;
    let start: number | undefined;
    const begin = (e: TouchEvent) => {
      if ((e.target as Element).closest('button') || e.touches.length !== 1) return;
      start = e.touches[0].clientY;
    };
    const end = (e: TouchEvent) => {
      const distance = e.changedTouches[0].clientY - (start ?? Infinity);
      start = undefined;
      if (distance < 80) return;
      if (form.dataset.dirty && !confirm(t('Изменения не сохранены. Закрыть форму?'))) return;
      onClose();
    };
    const dirty = () => { form.dataset.dirty = '1'; };
    header.addEventListener('touchstart', begin, { passive: true });
    header.addEventListener('touchend', end);
    form.addEventListener('input', dirty);
    return () => {
      header.removeEventListener('touchstart', begin);
      header.removeEventListener('touchend', end);
      form.removeEventListener('input', dirty);
    };
  }, [enabled, elementRef, onClose, t]);
}
