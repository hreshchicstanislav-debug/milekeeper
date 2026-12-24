// Push only. No fetch handler or Cache Storage.
self.addEventListener('push', (event) => {
  if (!event.data) return;
  const { body, path } = event.data.json();
  const local = new URL(path, self.location.origin);
  if (
    local.origin !== self.location.origin ||
    !/^\/(en\/?|en\/items\/[a-f\d-]+|items\/[a-f\d-]+)?$/.test(local.pathname)
  )
    return;
  event.waitUntil(
    self.registration.showNotification('MileKeeper', {
      body,
      icon: '/icon-192.png',
      data: { url: local.href },
    }),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.url);
  if (url.origin === self.location.origin) event.waitUntil(self.clients.openWindow(url.href));
});
