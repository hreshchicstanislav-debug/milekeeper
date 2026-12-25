'use client';

import { useLinkStatus } from 'next/link';
import { useCopy } from '@/lib/i18n/client';

export default function PendingLink() {
  const { pending } = useLinkStatus();
  const { t } = useCopy();
  return pending ? <span role="status" aria-label={t('Загрузка…')} data-pending="true" /> : null;
}
