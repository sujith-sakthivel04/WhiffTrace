// Only shows an alert and brings the page back when it is tapped. It keeps no copies of pages, so it can never serve an old version.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', e => { e.notification.close(); const url = e.notification.data; e.waitUntil(self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(l => { const w = l.find(c => c.url === url); return w ? w.focus() : self.clients.openWindow(url); })); });
