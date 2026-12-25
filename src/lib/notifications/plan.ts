import type { OdometerEntry, ServiceEvent, ServiceItem } from '../db/types';
import { reviewedEvent } from '../service/replacementMileage';
import { calculateDailyMileageRateToBe } from '../service/dailyMileageRateToBe';
import { computeEstimatedOdometer } from '../service/estimatedOdometer';
import { calcServiceStatus } from '../service/calcServiceStatus';
import { buildServiceItemStatusVM } from '../service/serviceItemStatusVM';
import { translateSystem } from '../i18n/copy';
import { civilDay, DAY_MS } from '../time/calendar';

export const defaults = {
  zone: 'Asia/Almaty',
  send_at: '10:00',
  mileage_days: 7,
  repeat_days: 7,
  overdue_days: 7,
  warn: true,
  due: true,
  locale: 'ru' as 'ru' | 'en',
};
export type Preferences = typeof defaults;
export type Notice = { cycle: string; stage: string; slot: string; text: string; path: string };
export type Receipt = Pick<Notice, 'cycle' | 'stage' | 'slot'> & {
  state: string;
  updated_at: string;
  attempts?: number;
  retry_at?: string | null;
};
export function localTime(now: Date, zone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).format(now);
}
export function sameCycle(a: string, b: string) {
  // Reading keys have two parts. Service keys also include event ID and mileage.
  const suffix = a.lastIndexOf('/');
  return a === b || (a.split('/').length === 4 && b.startsWith(a.slice(0, suffix + 1)));
}

export function plan(
  p: Preferences,
  now: Date,
  readings: OdometerEntry[],
  items: ServiceItem[],
  events: ServiceEvent[],
  history: Receipt[],
) {
  const clock = localTime(now, p.zone);
  const scheduled = p.send_at.slice(0, 5);
  const previous = clock < scheduled;
  const day = civilDay(now, p.zone) - (previous ? DAY_MS : 0);
  const slotDate = new Date(day).toISOString().slice(0, 10);
  // The first ticks after midnight can serve a missed end-of-day slot.
  // Outside this grace period only old, explicitly rejected work may run early.
  const retryOnly = previous && !(scheduled >= '23:50' && clock <= '00:10');
  if (retryOnly && !history.some((h) => h.state === 'retry' && h.slot === slotDate)) return [];
  const notices: Notice[] = [];
  const en = p.locale === 'en';
  function add(cycle: string, stage: string, text: string, path: string, repeat?: number) {
    // A correction keeps the event and timestamp. Read all legacy mileage suffixes,
    // including pending retries, without modifying the journal.
    const matches = (h: Receipt) => sameCycle(cycle, h.cycle);
    const prior = history
      .filter((h) => matches(h) && h.state !== 'cancelled')
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
    const same = prior.find((h) => h.stage === stage);
    if (
      prior.some((h) => ['retry', 'failed'].includes(h.state) && h.retry_at && Date.parse(h.retry_at) > +now)
    )
      return;
    // Start a fresh interval when uncertainty is recorded (including stale claims).
    // Only a confirmed due suppresses late. One-shot stages never replay.
    const last = prior.find(h =>
      (h.stage === stage && (h.state === 'sent' || h.state === 'unknown')) ||
      (stage === 'late' && h.stage === 'due' && h.state === 'sent'));
    if (last && (!repeat || day - civilDay(new Date(last.updated_at), p.zone) < repeat * DAY_MS)) return;
    if (same?.state === 'sending') return;
    if (same?.state === 'failed' && (!same.retry_at || same.slot >= slotDate)) return;

    if (retryOnly && !(same?.state === 'retry' && same.slot === slotDate)) return;
    if (
      history.some(
        (h) => matches(h) && h.stage === stage && h.slot === slotDate && h.state !== 'retry',
      )
    )
      return;
    if (same?.state === 'retry') cycle = same.cycle;
    const slot = same?.state === 'retry' ? same.slot : slotDate;
    notices.push({ cycle, stage, text, path: en ? '/en' + path : path, slot });
  }
  const actual = readings
    .filter((r) => Date.parse(r.occurred_at) <= +now)
    .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))[0];
  // Never evaluate tomorrow's mileage threshold in yesterday's slot.
  const forecastAt = previous
    ? new Date(
        +now -
          ((Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))) * 60000 +
            now.getUTCSeconds() * 1000 +
            now.getUTCMilliseconds() +
            1),
      )
    : now;
  const newerReading = !!actual && Date.parse(actual.occurred_at) > +forecastAt;
  const rate = calculateDailyMileageRateToBe(readings, forecastAt);
  const odo = computeEstimatedOdometer(
    newerReading ? null : (actual ?? null),
    rate.dailyRate,
    forecastAt,
    p.zone,
  );
  const latest = new Map<string, ServiceEvent>();
  for (const e of events) {
    const previous = latest.get(e.service_item_id);
    if (
      Date.parse(e.occurred_at) <= +now &&
      (!previous ||
        Date.parse(e.occurred_at) > Date.parse(previous.occurred_at) ||
        (e.occurred_at === previous.occurred_at && e.mileage_km > previous.mileage_km))
    )
      latest.set(e.service_item_id, e);
  }
  for (const item of items) {
    const lastEvent = reviewedEvent(readings, latest.get(item.id));
    if (!lastEvent || !item.is_active || Date.parse(lastEvent.occurred_at) > +forecastAt) continue;
    const result = calcServiceStatus({
      serviceItem: item,
      latestOdometerMileageKm: odo.lastActualKm,
      latestOdometerAt: odo.lastActualAt,
      estimatedKm: odo.estimatedKm,
      lastEvent,
      dailyKmRate: rate.dailyRate,
      now: forecastAt,
      timeZone: p.zone,
    });
    const stage =
      result.status === 'OVERDUE'
        ? 'late'
        : result.dueNow
          ? 'due'
          : result.projectedDue
            ? 'verify'
            : result.status === 'SOON'
              ? 'soon'
              : null;
    if (!stage || (stage === 'soon' && !p.warn) || ((stage === 'due' || stage === 'verify') && !p.due))
      continue;
    const vm = buildServiceItemStatusVM(item, result, {
      ...item,
      dailyKmRate: rate.dailyRate,
      confidence: rate.confidence,
      stale: rate.stale,
    });
    add(
      item.id + '/' + lastEvent.id + '/' + Date.parse(lastEvent.occurred_at) + '/' + lastEvent.mileage_km,
      stage,
      item.title.slice(0, 100) + ' · ' + translateSystem(p.locale, vm.statusText),
      stage === 'verify' ? '/?mileage=1' : '/items/' + item.id,
      stage === 'late' ? p.overdue_days : undefined,
    );
  }
  if (actual && !newerReading) {
    const age = (day - civilDay(new Date(actual.occurred_at), p.zone)) / DAY_MS;
    if (age >= p.mileage_days)
      add(
        actual.id + '/' + Date.parse(actual.occurred_at),
        'reading',
        (en ? 'Update your odometer' : 'Пора обновить пробег') +
          ' · ' +
          actual.mileage_km.toLocaleString(en ? 'en-US' : 'ru-RU') +
          (en ? ' km' : ' км') +
          ' · ' +
          new Intl.DateTimeFormat(en ? 'en-GB' : 'ru-RU', { timeZone: p.zone }).format(
            new Date(actual.occurred_at),
          ),
        '/?mileage=1',
        p.repeat_days,
      );
  }
  return notices;
}
