// Shows an alert on this phone or tablet, and opens the right page when it is tapped.
self.addEventListener('push', e => {
  let m = {}; try { m = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(m.title || 'Family chore chart', { body: m.body || 'Tap to see what’s new.', icon: 'icon-192.png', tag: m.tag || 'news', renotify: true, data: m.page || 'chores' }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const page = /^[a-z]+$/.test(e.notification.data) ? e.notification.data : 'chores', scope = self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(all => {
    const open = all.find(c => c.url.startsWith(scope));
    if (open) { open.postMessage({ page }); return open.focus(); }
    return self.clients.openWindow(scope + '#' + page);
  }));
});
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
