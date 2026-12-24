import { callbackHome, type Locale } from '@/lib/i18n/routing';

const key = 'milekeeper:oauth-return';
/** Only these read-only application routes may survive a sign-in. */
export function recoveryPath(next: string | null, locale: Locale): string {
  if (
    next &&
    /^\/(?:en(?:\/|$|(?=\?)))?(?:items(?:\/[a-zA-Z0-9-]+(?:\?tab=(?:calc|history|details))?)?|history|\?mileage=1)?$/.test(
      next,
    )
  )
    return next;
  return callbackHome(locale);
}
export function rememberReturn(next: string | null, locale: Locale) {
  try {
    sessionStorage.setItem(key, recoveryPath(next, locale));
  } catch {
    /* locale fallback */
  }
}
export function takeReturn(locale: Locale) {
  try {
    const next = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    return recoveryPath(next, locale);
  } catch {
    return callbackHome(locale);
  }
}
