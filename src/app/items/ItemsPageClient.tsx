'use client';

import { useCopy } from '@/lib/i18n/client';
import AddServiceItemForm from '../components/AddServiceItemForm';
import MaintenanceList from '../components/MaintenanceList';
import type { MaintenanceRow } from '@/lib/service/maintenanceDisplay';

export default function ItemsPageClient({ rows }: { rows: MaintenanceRow[] }) {
  const { RU } = useCopy();
  return <div className="page-content">
    {rows.length ? <MaintenanceList rows={rows} /> :
      <div className="empty-state"><p>{RU.items.emptyMessage}</p></div>}
    <div className="add-item-section"><AddServiceItemForm /></div>
  </div>;
}
