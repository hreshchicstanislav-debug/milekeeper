import { cookies } from 'next/headers';
import { APP_MODE_COOKIE_KEY, APP_NOW_COOKIE_KEY } from '../appCookieBridge';

export async function getServerNow() {
  if (process.env.NODE_ENV === 'development') {
    const store = await cookies();
    if (store.get(APP_MODE_COOKIE_KEY)?.value === 'TEST') {
      const date = new Date(store.get(APP_NOW_COOKIE_KEY)?.value ?? '');
      if (Number.isFinite(+date)) return date;
    }
  }
  return new Date();
}
