// Historique des menus validés et brouillon du menu de la semaine, partagés par le carnet.
// Un seul menu par semaine (valider à nouveau remplace) ; le brouillon a une version, comme les recettes.
import { json, HttpError, readJson } from './http.js';
import { requireMember } from './carnets.js';

const now = () => new Date().toISOString();

// GET /api/carnets/:id/menus
export async function list({ env, user, params }) {
  await requireMember(env, user.id, params.id);
  const { results } = await env.DB.prepare('SELECT id, data FROM menus WHERE carnet_id = ? ORDER BY week_start DESC').bind(params.id).all();
  return json(results.map(r => ({ ...JSON.parse(r.data), id: r.id })));
}

export async function saveMenu(env, carnetId, userId, menu) {
  const weekStart = String(menu.weekStart || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart) || !Array.isArray(menu.items)) throw new HttpError(400, 'Menu invalide.');
  const id = menu.id ? String(menu.id) : crypto.randomUUID();
  const at = menu.validatedAt || now();
  await env.DB.prepare(
    `INSERT INTO menus (id, carnet_id, week_start, data, validated_at, validated_by) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (carnet_id, week_start) DO UPDATE SET id = excluded.id, data = excluded.data,
       validated_at = excluded.validated_at, validated_by = excluded.validated_by`
  ).bind(id, carnetId, weekStart, JSON.stringify({ ...menu, id, weekStart, validatedAt: at }), at, userId).run();
  return { ...menu, id, weekStart, validatedAt: at };
}

// POST /api/carnets/:id/menus
export async function create({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  return json(await saveMenu(env, params.id, user.id, await readJson(request)));
}

// DELETE /api/carnets/:id/menus/:mid
export async function remove({ env, user, params }) {
  await requireMember(env, user.id, params.id);
  const result = await env.DB.prepare('DELETE FROM menus WHERE carnet_id = ? AND id = ?').bind(params.id, params.mid).run();
  if (!result.meta.changes) throw new HttpError(404, 'Menu introuvable.');
  return json({ ok: true });
}

async function readDraft(env, carnetId) {
  const row = await env.DB.prepare('SELECT data, version FROM menu_drafts WHERE carnet_id = ?').bind(carnetId).first();
  return row ? { data: JSON.parse(row.data), version: row.version } : { data: null, version: 0 };
}

// GET /api/carnets/:id/brouillon
export async function getDraft({ env, user, params }) {
  await requireMember(env, user.id, params.id);
  return json(await readDraft(env, params.id));
}

// PUT /api/carnets/:id/brouillon {data, version} — data null efface le brouillon.
export async function putDraft({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  const { data, version } = await readJson(request);
  const expected = Number(version) || 0;
  const conflict = async () => {
    throw new HttpError(409, 'Le menu de la semaine a été modifié entre-temps par un autre membre.', { current: await readDraft(env, params.id) });
  };
  if (data === null || data === undefined) {
    const result = await env.DB.prepare('DELETE FROM menu_drafts WHERE carnet_id = ? AND version = ?').bind(params.id, expected).run();
    if (!result.meta.changes && expected !== 0) await conflict();
    return json({ data: null, version: 0 });
  }
  const text = JSON.stringify(data);
  const result = expected === 0
    ? await env.DB.prepare('INSERT OR IGNORE INTO menu_drafts (carnet_id, data, version, updated_at, updated_by) VALUES (?, ?, 1, ?, ?)')
      .bind(params.id, text, now(), user.id).run()
    : await env.DB.prepare('UPDATE menu_drafts SET data = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE carnet_id = ? AND version = ?')
      .bind(text, now(), user.id, params.id, expected).run();
  if (!result.meta.changes) await conflict();
  return json(await readDraft(env, params.id));
}
