import Link from 'next/link';
import { getCopy } from '@/lib/i18n/server';
import type { MaintenanceRow } from '@/lib/service/maintenanceDisplay';
import MaintenanceList from './MaintenanceList';

export default async function HomeSoonMaintenanceBlock({ rows, total }: { rows: MaintenanceRow[]; total: number }) {
  if (!rows.length) return null;
  const { t, path } = await getCopy();
  const more = rows.slice(3).filter(row => row.status === 'SOON' || row.status === 'OVERDUE').length;
  return <section className="home-soon-maintenance">
    <div className="row mid">
      <h2>{t('Ближайшие работы')}</h2>
      <Link className="link" href={path('/items')}>{t('Все')} ({total})</Link>
    </div>
    <MaintenanceList rows={rows.slice(0, 3)} home />
    {more > 0 && <Link className="link" href={path('/items')}>{t('Ещё срочных работ')} · {more}</Link>}
  </section>;
}
