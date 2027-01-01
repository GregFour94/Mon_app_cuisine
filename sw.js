// Programme de l'application installée (« service worker »).
// Étape 1 : il permet seulement d'installer le site comme une application ;
// il ne garde encore rien en mémoire, tout passe par le réseau comme avant.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
