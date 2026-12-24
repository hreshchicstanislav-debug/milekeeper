import type { OdometerEntry, ServiceEvent, ServiceItem } from '../db/types';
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
export type Receipt = Pick<Notice, 'cycle' | 'stage' | 'slot'> & { state: string; updated_at: string };
export function localTime(now: Date, zone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).format(now);
}
export function plan(
  p: Preferences,
  now: Date,
  readings: OdometerEntry[],
  items: ServiceItem[],
  events: ServiceEvent[],
  history: Receipt[],
) {
  if (localTime(now, p.zone) < p.send_at.slice(0, 5)) return [];
  const day = civilDay(now, p.zone);
  const notices: Notice[] = [];
  const en = p.locale === 'en';
  function add(cycle: string, stage: string, text: string, path: string, repeat?: number) {
    const prior = history
      .filter(
        (h) =>
          h.cycle === cycle &&
          (h.stage === stage || (stage === 'late' && h.stage === 'due')) &&
          !['cancelled', 'retry'].includes(h.state),
      )
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
    if (prior && (!repeat || day - civilDay(new Date(prior.updated_at), p.zone) < repeat * DAY_MS)) return;
    const slot =
      history.find((h) => h.cycle === cycle && h.stage === stage && h.state === 'retry')?.slot ??
      new Date(day).toISOString().slice(0, 10);
    notices.push({ cycle, stage, text, path: en ? '/en' + path : path, slot });
  }
  const actual = readings
    .filter((r) => Date.parse(r.occurred_at) <= +now)
    .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))[0];
  const rate = calculateDailyMileageRateToBe(readings, now);
  const odo = computeEstimatedOdometer(actual ?? null, rate.dailyRate, now, p.zone);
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
    const lastEvent = latest.get(item.id);
    if (!lastEvent || !item.is_active) continue;
    const result = calcServiceStatus({
      serviceItem: item,
      latestOdometerMileageKm: odo.lastActualKm,
      estimatedKm: odo.estimatedKm,
      lastEvent,
      dailyKmRate: rate.dailyRate,
      now,
      timeZone: p.zone,
    });
    const stage =
      result.status === 'OVERDUE' ? 'late' : result.dueNow ? 'due' : result.status === 'SOON' ? 'soon' : null;
    if (!stage || (stage === 'soon' && !p.warn) || (stage === 'due' && !p.due)) continue;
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
      '/items/' + item.id,
      stage === 'late' ? p.overdue_days : undefined,
    );
  }
  if (actual) {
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
