import { PrivateSnapshot } from '@/app/components/PrivateSnapshot';
import { requireCurrentUserId } from '@/lib/supabase/rlsServerClient';
import { notFound } from 'next/navigation';
import { listServiceItems, listServiceEventsByItem } from '@/lib/actions/serviceActions';
import { reviewedEvent } from '@/lib/service/replacementMileage';
import { ITEM_HISTORY_VISIBLE_LIMIT } from '@/lib/service/replacementIntervals';
import { pickMaxReading } from '@/lib/mileage/readingChronology';
import { listOdometerEntries } from '@/lib/actions/odometerActions';
import { calculateDailyMileageRateToBe } from '@/lib/service/dailyMileageRateToBe';
import { computeEstimatedOdometer } from '@/lib/service/estimatedOdometer';
import ItemDetailsPageClient from './ItemDetailsPageClient';
import {getServiceZone} from '@/lib/time/serviceZone';
import {getServerNow} from '@/lib/time/serverNow';

// Force dynamic rendering to ensure fresh data on every request
export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; limit?: string }>;
}

export default async function ItemDetailsPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const { tab, limit } = await searchParams;
  const visible = limit && /^\d+$/.test(limit) ? Math.max(ITEM_HISTORY_VISIBLE_LIMIT, Number(limit)) : ITEM_HISTORY_VISIBLE_LIMIT;
  
  const [items, odometerEntries, events, zone] = await Promise.all([
    listServiceItems(), listOdometerEntries(), listServiceEventsByItem(id, visible + 1),
    getServiceZone(),
  ]);
  const item = items.find(i => i.id === id);
  if (!item) notFound();
  const latestOdometer = pickMaxReading(odometerEntries);
  const history = events.map(event => reviewedEvent(odometerEntries, event)!);
  const appNow = await getServerNow();
  const dailyRateResult = calculateDailyMileageRateToBe(odometerEntries, appNow);
  const forecastDailyKmRate = dailyRateResult.dailyRate; // number | null

  // Forecasts run on the estimated current odometer, not on the raw last reading
  const estimatedOdometer = computeEstimatedOdometer(latestOdometer, forecastDailyKmRate, appNow, zone);

  // Validate tab param
  const activeTab = tab === 'calc' ? 'calc' : 'history';
  
  return (
    <>
      <PrivateSnapshot userId={await requireCurrentUserId()} revision={+appNow} zone={zone} />
      <ItemDetailsPageClient
        item={item}
        now={appNow.toISOString()}
        reliable={dailyRateResult.confidence !== 'low' && !dailyRateResult.stale}
        stale={dailyRateResult.stale}
        latestOdometer={latestOdometer}
        estimatedOdometer={estimatedOdometer}
        history={history}
        visible={visible}
        dailyKmRate={forecastDailyKmRate}
        initialTab={activeTab}
      />
    </>
  );
}

