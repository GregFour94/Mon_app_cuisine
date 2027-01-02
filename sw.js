// Programme de l'application installée (« service worker »).
// En ligne, tout vient du réseau comme avant, et une copie est gardée sur l'appareil au passage.
// Sans réseau (ou si le réseau ne répond pas au bout de quelques secondes), la copie prend le relais :
// pages, recettes, menus et liste de courses restent lisibles. Les modifications, elles,
// demandent le réseau (elles ne passent pas par ici).
const VERSION = '4';
const PAGES = 'pages-' + VERSION;   // pages, styles, scripts, icônes
const DATA = 'donnees';             // réponses du serveur : recettes, menus, carnets…
const PHOTOS = 'photos';            // photos des recettes déjà affichées
const FONTS = 'polices';
const MAX_PHOTOS = 500;
const WAIT = 4000;                  // au-delà, on montre la copie (réseau trop lent au magasin)

// Pages gardées dès l'installation, pour qu'elles s'ouvrent sans réseau même jamais visitées.
const CORE = ['/', '/courses.html', '/menus.html', '/catalogue.html', '/recettes.html', '/historique.html',
  '/carnets.html', '/importer.html', '/validation.html', '/cuisine.css', '/cuisine.js', '/app.js',
  '/app.webmanifest', '/icons/icon.svg', '/icons/icon-192.png'];

// Adresses du serveur jamais gardées : lecture d'un site ou d'une photo par l'IA.
const NEVER = /^\/api\/(extraire|image|lire-photo)/;

// « /courses.html », « /courses » et « /courses?x » sont la même page ; « /index.html » est « / ».
function pageKey(url) {
  let path = new URL(url, self.location.origin).pathname.replace(/\.html$/, '');
  if (path.endsWith('/index')) path = path.slice(0, -5);
  return self.location.origin + path;
}

// Seule une vraie réponse de ce site est gardée : pas une erreur, ni la page de connexion Cloudflare Access.
const keepable = res => res && res.ok && new URL(res.url || self.location.href).origin === self.location.origin;

// Copie gardée avec sa date (et sans la trace d'une redirection, que le navigateur refuserait).
async function stamped(res) {
  const headers = new Headers(res.headers);
  headers.set('X-Enregistre-Le', new Date().toISOString());
  return new Response(await res.clone().blob(), { status: res.status, statusText: res.statusText, headers });
}

// La copie servie sans réseau porte la date où elle a été gardée : la page l'affiche dans un bandeau.
function offline(hit) {
  const headers = new Headers(hit.headers);
  headers.set('X-Hors-Ligne', hit.headers.get('X-Enregistre-Le') || '');
  return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
}

async function save(cacheName, key, res) {
  const cache = await caches.open(cacheName);
  await cache.put(key, await stamped(res));
  if (cacheName === PHOTOS) {
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_PHOTOS)).map(k => cache.delete(k)));
  }
}

// Si une autre personne se connecte sur cet appareil, les données gardées de la précédente sont effacées.
async function checkPerson(res) {
  try {
    const email = (await res.clone().json()).email || '';
    const cache = await caches.open(DATA);
    const before = await cache.match('/__personne');
    if (before && (await before.text()) !== email) {
      await caches.delete(DATA);
      await caches.delete(PHOTOS);
    }
    await (await caches.open(DATA)).put('/__personne', new Response(email));
  } catch (e) { /* réponse illisible : rien à vérifier */ }
}

// Le réseau d'abord ; la copie si le réseau échoue ou tarde trop.
async function networkFirst(event, cacheName, key) {
  const network = fetch(event.request).then(async res => {
    if (keepable(res)) {
      if (key.endsWith('/api/moi')) await checkPerson(res);
      await save(cacheName, key, res);
    }
    return res;
  });
  event.waitUntil(network.catch(() => null));
  const fromCache = async () => {
    const hit = await caches.match(key, { cacheName });
    return hit ? offline(hit) : null;
  };
  const slow = new Promise(resolve => setTimeout(resolve, WAIT)).then(fromCache);
  const first = await Promise.race([
    network.then(res => ({ res }), () => ({ failed: true })),
    slow.then(hit => ({ hit, late: true }))
  ]);
  if (first.res) return first.res;
  if (first.hit) return first.hit;
  if (first.failed) return (await fromCache()) || unavailable(event.request);
  // Réseau lent et pas de copie : on attend quand même le réseau.
  try { return await network; } catch (e) { return (await fromCache()) || unavailable(event.request); }
}

// Page jamais ouverte sur cet appareil, et pas de réseau.
function unavailable(request) {
  if (request.mode !== 'navigate') return Response.error();
  const html = '<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Hors connexion – Mon App Cuisine</title><link rel="stylesheet" href="/cuisine.css"></head><body><main class="container" style="padding-top:40px">' +
    '<h1>Pas de réseau</h1><p>Cette page n\'a pas encore été ouverte sur cet appareil : elle s\'affichera quand le réseau sera revenu.</p>' +
    '<p style="margin-top:16px"><a class="btn primary" href="/courses.html">Ma liste de courses</a> <a class="btn" href="/">Accueil</a></p></main></body></html>';
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

// Polices Google : la copie d'abord (elles ne changent pas), mise à jour en arrière-plan.
async function fonts(event) {
  const cache = await caches.open(FONTS);
  const hit = await cache.match(event.request);
  const network = fetch(event.request).then(res => {
    if (res.ok || res.type === 'opaque') cache.put(event.request, res.clone());
    return res;
  });
  event.waitUntil(network.catch(() => null));
  return hit || network;
}

// Partage depuis une autre application du téléphone (« Partager › Ma Cuisine », voir share_target dans
// manifest.webmanifest) : lien, texte et photos sont gardés sur l'appareil, puis la page Importer s'ouvre
// et les reprend. Rien ne part sur le réseau ici : même si la connexion Cloudflare a expiré, la photo
// attend sur le téléphone le temps de se reconnecter.
const SHARE = 'partage';
async function receiveShare(request) {
  try {
    const form = await request.formData();
    await caches.delete(SHARE);
    const cache = await caches.open(SHARE);
    const files = [];
    for (const file of form.getAll('fichiers')) {
      if (!(file instanceof File) || !file.size) continue;
      const key = '/__partage/fichier-' + files.length;
      await cache.put(key, new Response(file, { headers: { 'Content-Type': file.type || 'application/octet-stream' } }));
      files.push({ key, name: file.name || 'photo.jpg', type: file.type || '' });
    }
    const info = { title: form.get('title') || '', text: form.get('text') || '', url: form.get('url') || '', files, at: Date.now() };
    await cache.put('/__partage/info', new Response(JSON.stringify(info), { headers: { 'Content-Type': 'application/json' } }));
  } catch (e) { /* partage illisible : la page Importer s'ouvre simplement */ }
  return Response.redirect('/importer.html?partage=1', 303);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(PAGES);
    await Promise.all(CORE.map(async url => {
      try {
        const res = await fetch(url, { credentials: 'same-origin' });
        if (keepable(res)) await cache.put(pageKey(url), await stamped(res));
      } catch (e) { /* connexion expirée ou réseau coupé : la page sera gardée à la prochaine visite */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = [PAGES, DATA, PHOTOS, FONTS, SHARE];
    await Promise.all((await caches.keys()).filter(k => !keep.includes(k)).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/partage') {
    event.respondWith(receiveShare(request));
    return;
  }
  if (request.method !== 'GET') return;
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(fonts(event));
    return;
  }
  if (url.origin !== self.location.origin || NEVER.test(url.pathname)) return;
  if (url.pathname.startsWith('/api/')) {
    const photo = /\/photos\//.test(url.pathname);
    event.respondWith(networkFirst(event, photo ? PHOTOS : DATA, url.origin + url.pathname));
    return;
  }
  event.respondWith(networkFirst(event, PAGES, pageKey(request.url)));
});
