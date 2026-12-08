// Transfert, en une fois, des données qu'un navigateur gardait localement (avant D1) vers un carnet.
// Relancer le transfert n'ajoute rien : chaque élément garde son identifiant d'origine. Si cet
// identifiant est déjà pris dans un autre carnet (mêmes données transférées deux fois), on en dérive
// un nouveau, toujours le même pour ce carnet. La réponse donne la correspondance des identifiants,
// pour que le navigateur envoie ensuite les photos au bon endroit.
import { json, HttpError, readJson } from './http.js';
import { requireMember } from './carnets.js';
import { saveMenu } from './menus.js';

const now = () => new Date().toISOString();
const MAX_BYTES = 5 * 1024 * 1024;

// Identifiant à utiliser dans ce carnet, et s'il y existe déjà.
async function placeId(env, table, carnetId, originalId) {
  const id = String(originalId || crypto.randomUUID());
  const row = await env.DB.prepare(`SELECT carnet_id FROM ${table} WHERE id = ?`).bind(id).first();
  if (!row) return { id, exists: false };
  if (row.carnet_id === carnetId) return { id, exists: true };
  const derived = `${id}-${carnetId.slice(0, 8)}`;
  const again = await env.DB.prepare(`SELECT 1 AS ok FROM ${table} WHERE id = ?`).bind(derived).first();
  return { id: derived, exists: Boolean(again) };
}

// POST /api/carnets/:id/transfert {recettes, historique, brouillon, attente}
export async function transfer({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  const body = await readJson(request, MAX_BYTES);
  const list = value => (Array.isArray(value) ? value.filter(x => x && typeof x === 'object') : []);
  const result = { recettes: 0, menus: 0, attente: 0, brouillon: false, ids: {} };
  const at = now();

  for (const recipe of list(body.recettes)) {
    const title = String(recipe.title ?? '').trim();
    if (!title) continue;
    const { id, exists } = await placeId(env, 'recipes', params.id, recipe.id);
    result.ids[recipe.id ?? id] = id;
    if (exists) continue;
    await env.DB.prepare(
      'INSERT INTO recipes (id, carnet_id, title, data, version, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, 1, ?, ?, ?)'
    ).bind(id, params.id, title, JSON.stringify({ ...recipe, id, title }), recipe.createdAt || at, at, user.id).run();
    result.recettes++;
  }

  for (const menu of list(body.historique)) {
    const { id, exists } = await placeId(env, 'menus', params.id, menu.id);
    if (exists) continue;
    const taken = await env.DB.prepare('SELECT 1 AS ok FROM menus WHERE carnet_id = ? AND week_start = ?').bind(params.id, String(menu.weekStart)).first();
    if (taken) continue;
    try {
      await saveMenu(env, params.id, user.id, { ...menu, id });
      result.menus++;
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
    }
  }

  for (const item of list(body.attente)) {
    if (typeof item.recipe !== 'object' || !item.recipe) continue;
    const { id, exists } = await placeId(env, 'pending', params.id, item.id);
    result.ids[item.id ?? id] = id;
    if (exists) continue;
    await env.DB.prepare('INSERT INTO pending (id, carnet_id, data, created_at, created_by) VALUES (?, ?, ?, ?, ?)')
      .bind(id, params.id, JSON.stringify({ ...item, id }), item.importedAt || at, user.id).run();
    result.attente++;
  }

  if (body.brouillon && typeof body.brouillon === 'object') {
    const inserted = await env.DB.prepare(
      'INSERT OR IGNORE INTO menu_drafts (carnet_id, data, version, updated_at, updated_by) VALUES (?, ?, 1, ?, ?)'
    ).bind(params.id, JSON.stringify(body.brouillon), at, user.id).run();
    result.brouillon = inserted.meta.changes > 0;
  }
  return json(result);
}
