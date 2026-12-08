// Photos rangées dans R2, toujours derrière une vérification d'appartenance au carnet.
// Clés : carnets/<carnetId>/recettes/<recipeId> et carnets/<carnetId>/attente/<pendingId>.
import { HttpError } from './http.js';

export const MAX_PHOTO = 2 * 1024 * 1024;
export const photoKey = (carnetId, kind, id) => `carnets/${carnetId}/${kind}/${id}`;

// Lit le corps binaire d'une requête (photo JPEG déjà réduite par le navigateur).
export async function readPhoto(request) {
  const length = Number(request.headers.get('content-length'));
  if (length > MAX_PHOTO) throw new HttpError(413, 'Photo trop lourde (2 Mo au maximum).');
  const data = await request.arrayBuffer();
  if (data.byteLength > MAX_PHOTO) throw new HttpError(413, 'Photo trop lourde (2 Mo au maximum).');
  if (!data.byteLength) throw new HttpError(400, 'Photo vide.');
  return data;
}

export async function storePhoto(env, key, data) {
  await env.PHOTOS.put(key, data, { httpMetadata: { contentType: 'image/jpeg' } });
}

export async function photoResponse(env, key) {
  const object = await env.PHOTOS.get(key);
  if (!object) throw new HttpError(404, 'Photo introuvable.');
  return new Response(object.body, {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' }
  });
}

export async function movePhoto(env, fromKey, toKey) {
  const object = await env.PHOTOS.get(fromKey);
  if (!object) return false;
  await storePhoto(env, toKey, await object.arrayBuffer());
  await env.PHOTOS.delete(fromKey);
  return true;
}
