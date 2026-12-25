'use client';

import Link from 'next/link';
import { useLayoutEffect } from 'react';
import { useCopy } from '@/lib/i18n/client';
import { compactStatus, type MaintenanceRow } from '@/lib/service/maintenanceDisplay';
import PendingLink from './PendingLink';
import { Icon, partIcon } from './Icon';

let listPosition: number | undefined;

export default function MaintenanceList({ rows, home = false }: { rows: MaintenanceRow[]; home?: boolean }) {
  const { path, t, locale } = useCopy();
  useLayoutEffect(() => {
    if (home || listPosition == null) return;
    const position = listPosition;
    listPosition = undefined;
    const id = requestAnimationFrame(() => window.scrollTo(0, position));
    return () => cancelAnimationFrame(id);
  }, [home]);
  const mixed = rows.some(row => row.mixed || row.basis !== rows[0].basis);
  return <>
    {!home && rows.some(row => row.ratio !== null) && <p className="scale-hint">
      {mixed ? t('Полоса показывает остаток по указанному критерию')
        : rows[0].basis === 'km' ? t('Полоса показывает остаток по одометру') : t('Полоса показывает остаток срока')}
    </p>}
    <div className="panel items-list">
      {rows.map(row => {
        const label = row.basis === 'km' ? t('По одометру') : t('По календарю');
        return <Link key={row.id} prefetch={false} href={path('/items/' + row.id)}
          onNavigate={() => { listPosition = home ? undefined : window.scrollY; }}
          className="service-item-row" data-status={row.status}>
          <PendingLink />
          <span className="tile"><Icon name={partIcon(row.title)} /></span>
          <span className="stretch">
            <span>{row.title}</span>
            <span className="status">{compactStatus(row.statusText, locale)}</span>
            {!home && row.ratio !== null && row.status !== 'OVERDUE' && <>
              {mixed && <small>{label}</small>}
              <span className="bar" role="meter" aria-label={label} aria-valuenow={Math.round(row.ratio * 100)}
                aria-valuemin={0} aria-valuemax={100}>
                <span style={{ width: (100 * row.ratio) + '%' }} />
              </span>
            </>}
          </span>
          <Icon name="next" />
        </Link>;
      })}
    </div>
  </>;
}
