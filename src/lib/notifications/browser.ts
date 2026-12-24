export async function subscription() {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg?.pushManager?.getSubscription() ?? null;
}
export async function forgetDevice() {
  const sub = await subscription();
  localStorage.removeItem('mk-device-owner');
  if (sub) {
    await sub.unsubscribe();
    await fetch('/api/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'unsubscribe', endpoint: sub.endpoint }),
    });
  }
}
