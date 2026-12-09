// Recettes importées en attente de validation, partagées par le carnet, et leurs photos.
// Valider crée la recette dans le carnet (la photo suit) puis retire l'élément de la file.
import { json, HttpError, readJson } from './http.js';
import { requireMember } from './carnets.js';
import { readPhoto, storePhoto, photoResponse, photoKey, movePhoto } from './photos.js';
import { cleanIncoming, insertRecipe, getRecipe } from './recettes.js';

const now = () => new Date().toISOString();

async function getItem(env, carnetId, id) {
  const row = await env.DB.prepare('SELECT id, data FROM pending WHERE carnet_id = ? AND id = ?').bind(carnetId, id).first();
  if (!row) throw new HttpError(404, 'Recette à valider introuvable.');
  return { ...JSON.parse(row.data), id: row.id };
}

export async function insertItem(env, carnetId, userId, item) {
  const id = item.id ? String(item.id) : crypto.randomUUID();
  await env.DB.prepare('INSERT OR IGNORE INTO pending (id, carnet_id, data, created_at, created_by) VALUES (?, ?, ?, ?, ?)')
    .bind(id, carnetId, JSON.stringify({ ...item, id }), item.importedAt || now(), userId).run();
  return { ...item, id };
}

// GET /api/carnets/:id/attente
export async function list({ env, user, params }) {
  await requireMember(env, user.id, params.id);
  const { results } = await env.DB.prepare('SELECT id, data FROM pending WHERE carnet_id = ? ORDER BY created_at').bind(params.id).all();
  return json(results.map(r => ({ ...JSON.parse(r.data), id: r.id })));
}

// POST /api/carnets/:id/attente [éléments]
export async function create({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  const items = await readJson(request);
  if (!Array.isArray(items) || items.some(i => !i || typeof i.recipe !== 'object')) throw new HttpError(400, 'Requête invalide.');
  const added = [];
  for (const item of items) added.push(await insertItem(env, params.id, user.id, { ...item, id: undefined }));
  return json(added);
}

// PUT /api/carnets/:id/attente/:pid
export async function update({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  await getItem(env, params.id, params.pid);
  const item = await readJson(request);
  if (!item || typeof item.recipe !== 'object') throw new HttpError(400, 'Requête invalide.');
  await env.DB.prepare('UPDATE pending SET data = ? WHERE carnet_id = ? AND id = ?')
    .bind(JSON.stringify({ ...item, id: params.pid }), params.id, params.pid).run();
  return json(await getItem(env, params.id, params.pid));
}

// DELETE /api/carnets/:id/attente/:pid
export async function remove({ env, user, params }) {
  await requireMember(env, user.id, params.id);
  await getItem(env, params.id, params.pid);
  await env.DB.prepare('DELETE FROM pending WHERE carnet_id = ? AND id = ?').bind(params.id, params.pid).run();
  await env.PHOTOS.delete(photoKey(params.id, 'attente', params.pid));
  return json({ ok: true });
}

// POST /api/carnets/:id/attente/:pid/valider {recipe}
// L'élément est d'abord retiré de la file en une seule opération : si deux validations arrivent en même
// temps (double clic, deux membres), une seule le récupère et crée la recette ; l'autre reçoit 404.
export async function validate({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  const { data } = cleanIncoming((await readJson(request)).recipe);
  delete data.id;
  const claimed = await env.DB.prepare('DELETE FROM pending WHERE carnet_id = ? AND id = ? RETURNING id')
    .bind(params.id, params.pid).first();
  if (!claimed) throw new HttpError(404, 'Recette à valider introuvable.');
  const recipeId = await insertRecipe(env, params.id, user.id, { ...data, image: false });
  const moved = await movePhoto(env, photoKey(params.id, 'attente', params.pid), photoKey(params.id, 'recettes', recipeId));
  if (moved) {
    await env.DB.prepare('UPDATE recipes SET data = json_set(data, \'$.image\', json(\'true\')) WHERE id = ?').bind(recipeId).run();
  }
  return json(await getRecipe(env, params.id, recipeId));
}

// GET|PUT|DELETE /api/carnets/:id/photos/attente/:pid
export async function getPhoto({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  await getItem(env, params.id, params.pid);
  return photoResponse(env, photoKey(params.id, 'attente', params.pid), request);
}

export async function putPhoto({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  const item = await getItem(env, params.id, params.pid);
  await storePhoto(env, photoKey(params.id, 'attente', params.pid), await readPhoto(request));
  await env.DB.prepare('UPDATE pending SET data = ? WHERE id = ?').bind(JSON.stringify({ ...item, hasImage: true }), params.pid).run();
  return json({ ok: true });
}

export async function deletePhoto({ env, user, params }) {
  await requireMember(env, user.id, params.id);
  const item = await getItem(env, params.id, params.pid);
  await env.PHOTOS.delete(photoKey(params.id, 'attente', params.pid));
  await env.DB.prepare('UPDATE pending SET data = ? WHERE id = ?').bind(JSON.stringify({ ...item, hasImage: false }), params.pid).run();
  return json({ ok: true });
}
