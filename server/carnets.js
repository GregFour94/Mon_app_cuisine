// Personnes, carnets et membres.
// Chaque personne qui se connecte pour la première fois reçoit un carnet « Mon carnet ».
// Tous les membres d'un carnet ont les mêmes droits ; un carnet sans membre est supprimé
// avec toutes ses données et ses photos.
import { json, HttpError, readJson } from './http.js';

const now = () => new Date().toISOString();
const NOT_FOUND = 'Carnet introuvable.';

export async function ensureUser(env, email) {
  const found = await env.DB.prepare('SELECT id, email FROM users WHERE email = ?').bind(email).first();
  if (found) return found;
  const user = { id: crypto.randomUUID(), email };
  const carnetId = crypto.randomUUID();
  const at = now();
  try {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)').bind(user.id, email, at),
      env.DB.prepare('INSERT INTO carnets (id, name, created_at, created_by) VALUES (?, ?, ?, ?)').bind(carnetId, 'Mon carnet', at, user.id),
      env.DB.prepare('INSERT INTO carnet_members (carnet_id, user_id, joined_at) VALUES (?, ?, ?)').bind(carnetId, user.id, at)
    ]);
  } catch (e) {
    // Deux premières requêtes simultanées : l'autre a déjà créé la personne.
    const again = await env.DB.prepare('SELECT id, email FROM users WHERE email = ?').bind(email).first();
    if (again) return again;
    throw e;
  }
  return user;
}

export async function requireMember(env, userId, carnetId) {
  const row = await env.DB.prepare('SELECT 1 AS ok FROM carnet_members WHERE carnet_id = ? AND user_id = ?')
    .bind(carnetId, userId).first();
  if (!row) throw new HttpError(404, NOT_FOUND);
}

function cleanName(value) {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new HttpError(400, 'Donne un nom au carnet.');
  if (name.length > 60) throw new HttpError(400, 'Le nom du carnet ne doit pas dépasser 60 caractères.');
  return name;
}

async function carnetView(env, carnetId) {
  const carnet = await env.DB.prepare('SELECT id, name FROM carnets WHERE id = ?').bind(carnetId).first();
  const { results } = await env.DB.prepare(
    'SELECT u.email FROM carnet_members m JOIN users u ON u.id = m.user_id WHERE m.carnet_id = ? ORDER BY m.joined_at, u.email'
  ).bind(carnetId).all();
  return { ...carnet, members: results.map(r => r.email) };
}

// Supprime toutes les photos d'un carnet dans R2 (par lots de 1000 clés).
async function deletePhotos(env, carnetId) {
  let cursor;
  do {
    const page = await env.PHOTOS.list({ prefix: `carnets/${carnetId}/`, cursor });
    if (page.objects.length) await env.PHOTOS.delete(page.objects.map(o => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

const listCarnetIds = (env, userId) => env.DB.prepare(
  'SELECT c.id FROM carnet_members m JOIN carnets c ON c.id = m.carnet_id WHERE m.user_id = ? ORDER BY c.created_at, c.name'
).bind(userId).all();

// GET /api/moi — une personne qui n'a plus aucun carnet (elle a quitté le dernier) en retrouve un vide.
export async function moi({ env, user }) {
  let { results: carnets } = await listCarnetIds(env, user.id);
  if (!carnets.length) {
    const id = crypto.randomUUID();
    const at = now();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO carnets (id, name, created_at, created_by) VALUES (?, ?, ?, ?)').bind(id, 'Mon carnet', at, user.id),
      env.DB.prepare('INSERT INTO carnet_members (carnet_id, user_id, joined_at) VALUES (?, ?, ?)').bind(id, user.id, at)
    ]);
    ({ results: carnets } = await listCarnetIds(env, user.id));
  }
  const { results: invitations } = await env.DB.prepare(
    `SELECT i.id, c.id AS carnet_id, c.name AS carnet_name, u.email AS invited_by
       FROM invitations i JOIN carnets c ON c.id = i.carnet_id JOIN users u ON u.id = i.invited_by
      WHERE i.email = ? ORDER BY i.created_at`
  ).bind(user.email).all();
  return json({
    email: user.email,
    carnets: await Promise.all(carnets.map(c => carnetView(env, c.id))),
    invitations: invitations.map(i => ({ id: i.id, carnet: { id: i.carnet_id, name: i.carnet_name }, invitedBy: i.invited_by }))
  });
}

// POST /api/carnets {name}
export async function createCarnet({ request, env, user }) {
  const name = cleanName((await readJson(request)).name);
  const id = crypto.randomUUID();
  const at = now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO carnets (id, name, created_at, created_by) VALUES (?, ?, ?, ?)').bind(id, name, at, user.id),
    env.DB.prepare('INSERT INTO carnet_members (carnet_id, user_id, joined_at) VALUES (?, ?, ?)').bind(id, user.id, at)
  ]);
  return json(await carnetView(env, id));
}

// PATCH /api/carnets/:id {name}
export async function renameCarnet({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  const name = cleanName((await readJson(request)).name);
  await env.DB.prepare('UPDATE carnets SET name = ? WHERE id = ?').bind(name, params.id).run();
  return json(await carnetView(env, params.id));
}

// DELETE /api/carnets/:id/membres/moi
export async function leaveCarnet({ env, user, params }) {
  await requireMember(env, user.id, params.id);
  await env.DB.prepare('DELETE FROM carnet_members WHERE carnet_id = ? AND user_id = ?').bind(params.id, user.id).run();
  const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM carnet_members WHERE carnet_id = ?').bind(params.id).first();
  if (left.n > 0) return json({ deleted: false });
  // Dernier membre parti : les données suivent le carnet (ON DELETE CASCADE), les photos sont effacées de R2.
  await env.DB.prepare('DELETE FROM carnets WHERE id = ?').bind(params.id).run();
  await deletePhotos(env, params.id);
  return json({ deleted: true });
}

// ---- Invitations ----
// L'invitation est liée à une adresse e-mail : la personne la voit à sa prochaine visite (GET /api/moi).
// Elle doit aussi être autorisée dans Cloudflare Access pour pouvoir se connecter.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// POST /api/carnets/:id/invitations {email}
export async function invite({ request, env, user, params }) {
  await requireMember(env, user.id, params.id);
  const email = String((await readJson(request)).email ?? '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw new HttpError(400, 'Adresse e-mail invalide.');
  const member = await env.DB.prepare(
    'SELECT 1 AS ok FROM carnet_members m JOIN users u ON u.id = m.user_id WHERE m.carnet_id = ? AND u.email = ?'
  ).bind(params.id, email).first();
  if (member) throw new HttpError(409, 'Cette personne fait déjà partie du carnet.');
  await env.DB.prepare(
    'INSERT OR IGNORE INTO invitations (id, carnet_id, email, invited_by, created_at) VALUES (?, ?, ?, ?, ?)'
  ).bind(crypto.randomUUID(), params.id, email, user.id, now()).run();
  const inv = await env.DB.prepare('SELECT id, email FROM invitations WHERE carnet_id = ? AND email = ?').bind(params.id, email).first();
  return json(inv);
}

async function ownInvitation(env, user, id) {
  const inv = await env.DB.prepare('SELECT id, carnet_id FROM invitations WHERE id = ? AND email = ?').bind(id, user.email).first();
  if (!inv) throw new HttpError(404, 'Invitation introuvable.');
  return inv;
}

// POST /api/invitations/:id/accepter
export async function acceptInvitation({ env, user, params }) {
  const inv = await ownInvitation(env, user, params.id);
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO carnet_members (carnet_id, user_id, joined_at) VALUES (?, ?, ?)').bind(inv.carnet_id, user.id, now()),
    env.DB.prepare('DELETE FROM invitations WHERE id = ?').bind(inv.id)
  ]);
  return json(await carnetView(env, inv.carnet_id));
}

// POST /api/invitations/:id/refuser
export async function refuseInvitation({ env, user, params }) {
  const inv = await ownInvitation(env, user, params.id);
  await env.DB.prepare('DELETE FROM invitations WHERE id = ?').bind(inv.id).run();
  return json({ ok: true });
}
