// Point d'entrée du Worker Cloudflare (voir wrangler.jsonc).
// Les pages du site (HTML, CSS, JS) sont servies directement comme fichiers statiques ;
// seules les adresses /api/… arrivent ici, et toutes exigent une personne connectée.
import * as extraire from './extraire.js';
import * as image from './image.js';
import * as lecturePhoto from './lecture-photo.js';
import { identify } from './auth.js';
import * as carnets from './carnets.js';
import * as recettes from './recettes.js';
import * as menus from './menus.js';
import * as attente from './attente.js';
import * as transfert from './transfert.js';
import { json, HttpError, route } from './http.js';

export const routes = [
  ['GET', '/api/extraire', extraire.onRequestGet],
  ['POST', '/api/extraire', extraire.onRequestPost],
  ['GET', '/api/image', image.onRequestGet],
  ['GET', '/api/lire-photo', lecturePhoto.onRequestGet],
  ['POST', '/api/lire-photo', lecturePhoto.onRequestPost],
  ['GET', '/api/moi', carnets.moi],
  ['POST', '/api/carnets', carnets.createCarnet],
  ['PATCH', '/api/carnets/:id', carnets.renameCarnet],
  ['DELETE', '/api/carnets/:id/membres/moi', carnets.leaveCarnet],
  ['POST', '/api/carnets/:id/invitations', carnets.invite],
  ['POST', '/api/invitations/:id/accepter', carnets.acceptInvitation],
  ['POST', '/api/invitations/:id/refuser', carnets.refuseInvitation],
  ['GET', '/api/carnets/:id/recettes', recettes.list],
  ['POST', '/api/carnets/:id/recettes', recettes.create],
  ['PUT', '/api/carnets/:id/recettes/:rid', recettes.update],
  ['DELETE', '/api/carnets/:id/recettes/:rid', recettes.remove],
  ['GET', '/api/carnets/:id/photos/recettes/:rid', recettes.getPhoto],
  ['PUT', '/api/carnets/:id/photos/recettes/:rid', recettes.putPhoto],
  ['DELETE', '/api/carnets/:id/photos/recettes/:rid', recettes.deletePhoto],
  ['GET', '/api/carnets/:id/menus', menus.list],
  ['POST', '/api/carnets/:id/menus', menus.create],
  ['DELETE', '/api/carnets/:id/menus/:mid', menus.remove],
  ['GET', '/api/carnets/:id/brouillon', menus.getDraft],
  ['PUT', '/api/carnets/:id/brouillon', menus.putDraft],
  ['GET', '/api/carnets/:id/attente', attente.list],
  ['POST', '/api/carnets/:id/attente', attente.create],
  ['PUT', '/api/carnets/:id/attente/:pid', attente.update],
  ['DELETE', '/api/carnets/:id/attente/:pid', attente.remove],
  ['POST', '/api/carnets/:id/attente/:pid/valider', attente.validate],
  ['GET', '/api/carnets/:id/photos/attente/:pid', attente.getPhoto],
  ['PUT', '/api/carnets/:id/photos/attente/:pid', attente.putPhoto],
  ['DELETE', '/api/carnets/:id/photos/attente/:pid', attente.deletePhoto],
  ['POST', '/api/carnets/:id/transfert', transfert.transfer]
];

// Une prévisualisation : VARIANTE = « test » (voir wrangler.jsonc), ou une adresse de version ou de branche
// (« 1a2b3c4d-mon-app-cuisine.… », « claude-xxx-mon-app-cuisine.… ») ; la production est « mon-app-cuisine.… »
// ou un nom de domaine à soi.
export const isPreview = (request, env) => env.VARIANTE === 'test' ||
  /^[a-z0-9-]+-mon-app-cuisine\.[a-z0-9-]+\.workers\.dev$/.test(new URL(request.url).hostname);

// Fiche de l'application, demandée par les pages à /app.webmanifest : aucune page du site ne porte ce nom,
// donc l'adresse arrive toujours au Worker, qui lit le fichier manifest.webmanifest. Sur une prévisualisation,
// l'application installée porte un autre nom et une icône orange, pour ne pas être confondue avec la vraie ;
// « variante » permet aux pages d'afficher le bandeau « Version de test ».
export async function manifest(request, env) {
  const res = await env.ASSETS.fetch(new Request(new URL('/manifest.webmanifest', request.url), request));
  if (!res.ok) return res;
  const data = await res.json();
  const headers = { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' };
  if (!isPreview(request, env)) return new Response(JSON.stringify(data), { headers });
  Object.assign(data, {
    name: 'Mon App Cuisine (version de test)',
    short_name: 'Cuisine TEST',
    theme_color: '#e8590c',
    variante: 'test',
    icons: data.icons.map(i => ({ ...i, src: i.src.replace('/icons/', '/icons/test/') }))
  });
  return new Response(JSON.stringify(data), { headers });
}

// Partage reçu sans le service worker (application pas encore prête) : le lien et le texte passent par
// l'adresse de la page Importer ; les photos ne peuvent pas suivre, la page le signale.
export async function share(request) {
  let text = '', photos = 0;
  try {
    const form = await request.formData();
    text = ['title', 'text', 'url'].map(k => form.get(k) || '').filter(v => typeof v === 'string' && v).join('\n').slice(0, 4000);
    photos = form.getAll('fichiers').filter(f => typeof f !== 'string' && f.size).length;
  } catch (e) { /* formulaire illisible */ }
  const to = new URL('/importer.html', request.url);
  to.searchParams.set('partage', '1');
  if (text) to.searchParams.set('texte', text);
  if (photos) to.searchParams.set('photos-perdues', String(photos));
  return Response.redirect(to.href, 303);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/app.webmanifest') return manifest(request, env);
    if (pathname === '/partage' && request.method === 'POST') return share(request);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const who = await identify(request, env);
    if (!who) return json({ error: 'Connexion requise.' }, 401);

    const found = route(routes, request);
    if (!found) return json({ error: 'Adresse inconnue.' }, 404);
    if (!found.handler) {
      return new Response('Méthode non autorisée.', { status: 405, headers: { Allow: found.allowed.join(', ') } });
    }
    try {
      const user = await carnets.ensureUser(env, who.email);
      return await found.handler({ request, env, params: found.params, email: who.email, user });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
      throw e;
    }
  }
};
