// Outils communs des routes /api/… : réponses JSON, erreurs lisibles et routeur à motifs.

export const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
});

// Erreur à renvoyer telle quelle au navigateur : json({ error: message, ...extra }, status).
export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

// Table de routes : [[méthode, '/api/carnets/:id/recettes/:rid', handler], …].
// Renvoie { handler, params } pour la première route qui correspond, sinon null.
// Si l'adresse existe pour une autre méthode, renvoie { allowed: [méthodes] }.
export function route(table, request) {
  const { pathname } = new URL(request.url);
  const parts = pathname.split('/').filter(Boolean);
  const allowed = [];
  for (const [method, pattern, handler] of table) {
    const want = pattern.split('/').filter(Boolean);
    if (want.length !== parts.length) continue;
    const params = {};
    const ok = want.every((p, i) => {
      if (p.startsWith(':')) { params[p.slice(1)] = decodeURIComponent(parts[i]); return true; }
      return p === parts[i];
    });
    if (!ok) continue;
    if (method === request.method) return { handler, params };
    allowed.push(method);
  }
  return allowed.length ? { allowed } : null;
}

// Lit le corps JSON d'une requête, ou lève une erreur 400 lisible.
export async function readJson(request, maxBytes = 1024 * 1024) {
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Envoi trop volumineux.');
  try {
    return text ? JSON.parse(text) : {};
  } catch (e) {
    throw new HttpError(400, 'Requête invalide.');
  }
}
