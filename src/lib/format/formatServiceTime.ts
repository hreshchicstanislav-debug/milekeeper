import { duration, DAY_MS } from '../time/calendar';
function pluralizeRu(count: number, one: string, few: string, many: string): string {
  const abs = Math.abs(count);
  const mod10 = abs % 10;
  const mod100 = abs % 100;

  if (mod100 >= 11 && mod100 <= 14) {
    return many;
  }
  if (mod10 === 1) {
    return one;
  }
  if (mod10 >= 2 && mod10 <= 4) {
    return few;
  }
  return many;
}

export function pluralizeDays(days: number): string {
  return pluralizeRu(days, 'день', 'дня', 'дней');
}

export function pluralizeMonths(months: number): string {
  return pluralizeRu(months, 'месяц', 'месяца', 'месяцев');
}

export function formatInterval(months: number, days: number) {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return [
    years && years + ' ' + pluralizeRu(years, 'год', 'года', 'лет'),
    rest && rest + ' ' + pluralizeMonths(rest),
    !years && days && days + ' ' + pluralizeDays(days),
  ]
    .filter(Boolean)
    .join(' и ');
}

export function formatServiceTimeFromSignedDays(value: number, today?: number) {
  if (!value) return 'Пора менять';
  const n = Math.ceil(Math.abs(value));
  const { months, days } =
    today === undefined
      ? { months: Math.floor(n / 30), days: n % 30 }
      : duration(today + Math.min(0, value) * DAY_MS, today + Math.max(0, value) * DAY_MS);
  const amount = formatInterval(months, days);
  const first = parseInt(amount, 10);
  const verb = first % 10 === 1 && first % 100 !== 11 ? 'Остался' : 'Осталось';
  return (value < 0 ? 'Просрочено на ' : verb + ' ') + amount;
}
export const formatRemainingDays = (n: number) => formatServiceTimeFromSignedDays(Math.max(0, n));
export const formatOverdueDays = (n: number) => formatServiceTimeFromSignedDays(-Math.abs(n));
