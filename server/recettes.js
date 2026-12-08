// Recettes d'un carnet et leurs photos.
// La recette est gardée telle que le site la produit (format de Cuisine.cleanRecipe) dans la colonne data ;
// le serveur n'en recopie que le nom (tri) et gère la version, pour qu'une modification faite
// entre-temps par un autre membre ne soit jamais écrasée sans prévenir (réponse 409).
import { json, HttpError, readJson } from './http.js';
import { requireMember } from './carnets.js';
import { readPhoto, storePhoto, photoResponse, photoKey } from './photos.js';

const now = () => new Date().toISOString();

const view = row => ({ ...JSON.parse(row.data), id: row.id, version: row.version, updatedBy: row.updated_by_email || '' });

const SELECT = `SELECT r.id, r.data, r.version, u.email AS updated_by_email
  FROM recipes r LEFT JOIN users u ON u.id = r.updated_by`;

export async function getRecipe(env, carnetId, id) {
  const row = await env.DB.prepare(`${SELECT} WHERE r.carnet_id = ? AND r.id = ?`).bind(carnetId, id).first();
  if (!row) throw new HttpError(404, 'Recette introuvable.');
  return view(row);
}

// Prépare la recette reçue : nom obligatoire, champs du serveur retirés de data.
export function cleanIncoming(body) {
  const { version, updatedBy, ...data } = body && typeof body === 'object' ? body : {};
  const title = String(data.title ?? '').trim();
  if (!title) throw new HttpError(400, 'Donne un nom à la recette.');
  return { data: { ...data, title }, version };
}

export async function insertRecipe(env, carnetId, userId, data) {
  const id = data.id ? String(data.id) : crypto.randomUUID();
  const at = now();
  await env.DB.prepare(
    'INSERT INTO recipes (id, carnet_id, title, data, version, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, 1, ?, ?, ?)'
  ).bind(id, carnetId, data.title, JSON.stringify({ ...data, id }), data.createdAt || at, at, userId).run();
  return id;
}

// GET /api/carnets/:id/recettes
export async function list({ env, user, params }) {
  await requireMember(env, user.id, params.id);
  const { results } = await env.DB.prepare(`${SELECT} WHERE r.carnet_id = ? ORDER BY r.title COLLATE NOCASE`).bind(params.id).all();
  return json(results.map(view));
}

// POST /api/carnets/:id/recettes
export async function create({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  const { data } = cleanIncoming(await readJson(request));
  if (data.id) {
    const taken = await env.DB.prepare('SELECT 1 AS ok FROM recipes WHERE id = ?').bind(String(data.id)).first();
    if (taken) delete data.id;
  }
  const id = await insertRecipe(env, params.id, user.id, data);
  return json(await getRecipe(env, params.id, id));
}

// PUT /api/carnets/:id/recettes/:rid {…recette, version}
export async function update({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  const current = await getRecipe(env, params.id, params.rid);
  const { data, version } = cleanIncoming(await readJson(request));
  const result = await env.DB.prepare(
    'UPDATE recipes SET title = ?, data = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE carnet_id = ? AND id = ? AND version = ?'
  ).bind(data.title, JSON.stringify({ ...data, id: params.rid }), now(), user.id, params.id, params.rid, Number(version)).run();
  if (!result.meta.changes) {
    const fresh = await getRecipe(env, params.id, params.rid);
    throw new HttpError(409, `Cette recette a été modifiée entre-temps${fresh.updatedBy ? ' par ' + fresh.updatedBy : ''}.`, { current: fresh });
  }
  return json(await getRecipe(env, params.id, current.id));
}

// DELETE /api/carnets/:id/recettes/:rid
export async function remove({ env, user, params }) {
  await requireMember(env, user.id, params.id);
  await getRecipe(env, params.id, params.rid);
  await env.DB.prepare('DELETE FROM recipes WHERE carnet_id = ? AND id = ?').bind(params.id, params.rid).run();
  await env.PHOTOS.delete(photoKey(params.id, 'recettes', params.rid));
  return json({ ok: true });
}

// Met à jour le champ image de la recette sans changer sa version (la photo n'entre pas en conflit).
async function setImage(env, carnetId, id, value) {
  const recipe = await getRecipe(env, carnetId, id);
  const { version, updatedBy, ...data } = recipe;
  await env.DB.prepare('UPDATE recipes SET data = ? WHERE carnet_id = ? AND id = ?')
    .bind(JSON.stringify({ ...data, image: value }), carnetId, id).run();
}

// GET /api/carnets/:id/photos/recettes/:rid
export async function getPhoto({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  await getRecipe(env, params.id, params.rid);
  return photoResponse(env, photoKey(params.id, 'recettes', params.rid), request);
}

// PUT /api/carnets/:id/photos/recettes/:rid (corps : JPEG)
export async function putPhoto({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  await getRecipe(env, params.id, params.rid);
  await storePhoto(env, photoKey(params.id, 'recettes', params.rid), await readPhoto(request));
  await setImage(env, params.id, params.rid, true);
  return json({ ok: true });
}

// DELETE /api/carnets/:id/photos/recettes/:rid
export async function deletePhoto({ env, user, params }) {
  await requireMember(env, user.id, params.id);
  await getRecipe(env, params.id, params.rid);
  await env.PHOTOS.delete(photoKey(params.id, 'recettes', params.rid));
  await setImage(env, params.id, params.rid, false);
  return json({ ok: true });
}
