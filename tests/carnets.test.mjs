import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv, call } from './helpers/env.mjs';
import worker from '../server/worker.js';

let t;
before(async () => { t = await createTestEnv(); });
after(() => t.dispose());
const api = (user, method, path, body) => call(worker, t.env, method, path, { user, body });
const now = () => new Date().toISOString();

test('première visite : un carnet « Mon carnet », créé une seule fois', async () => {
  const a = await api('a@x.fr', 'GET', '/api/moi');
  assert.equal(a.status, 200);
  assert.equal(a.data.email, 'a@x.fr');
  assert.equal(a.data.carnets.length, 1);
  assert.equal(a.data.carnets[0].name, 'Mon carnet');
  assert.deepEqual(a.data.carnets[0].members, ['a@x.fr']);
  assert.deepEqual(a.data.invitations, []);
  const again = await api('a@x.fr', 'GET', '/api/moi');
  assert.equal(again.data.carnets.length, 1);
});

test('créer un carnet, nom obligatoire et limité à 60 caractères', async () => {
  const c = await api('a@x.fr', 'POST', '/api/carnets', { name: '  Maison  ' });
  assert.equal(c.status, 200);
  assert.equal(c.data.name, 'Maison');
  const moi = await api('a@x.fr', 'GET', '/api/moi');
  assert.ok(moi.data.carnets.some(k => k.id === c.data.id && k.name === 'Maison'));
  const vide = await api('a@x.fr', 'POST', '/api/carnets', { name: '   ' });
  assert.equal(vide.status, 400);
  assert.deepEqual(vide.data, { error: 'Donne un nom au carnet.' });
  const long = await api('a@x.fr', 'POST', '/api/carnets', { name: 'x'.repeat(61) });
  assert.equal(long.status, 400);
});

test('renommer : membre oui, non-membre → 404', async () => {
  const c = await api('a@x.fr', 'POST', '/api/carnets', { name: 'Essais' });
  const ok = await api('a@x.fr', 'PATCH', `/api/carnets/${c.data.id}`, { name: 'Essais 2' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.name, 'Essais 2');
  const autre = await api('z@x.fr', 'PATCH', `/api/carnets/${c.data.id}`, { name: 'Volé' });
  assert.equal(autre.status, 404);
  assert.deepEqual(autre.data, { error: 'Carnet introuvable.' });
});

async function remplir(carnetId) {
  await t.env.DB.batch([
    t.env.DB.prepare('INSERT INTO recipes (id, carnet_id, title, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind('r-' + carnetId, carnetId, 'Tarte', '{}', now(), now()),
    t.env.DB.prepare('INSERT INTO menus (id, carnet_id, week_start, data, validated_at) VALUES (?, ?, ?, ?, ?)').bind('m-' + carnetId, carnetId, '2026-12-14', '{}', now()),
    t.env.DB.prepare('INSERT INTO pending (id, carnet_id, data, created_at) VALUES (?, ?, ?, ?)').bind('p-' + carnetId, carnetId, '{}', now())
  ]);
  await t.env.PHOTOS.put(`carnets/${carnetId}/recettes/r-${carnetId}`, new Uint8Array([1, 2, 3]));
}
const count = async (table, carnetId) => (await t.env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE carnet_id = ?`).bind(carnetId).first()).n;

test('quitter un carnet dont on est le seul membre le supprime avec ses données et photos', async () => {
  const c = await api('b@x.fr', 'POST', '/api/carnets', { name: 'Solo' });
  await remplir(c.data.id);
  const r = await api('b@x.fr', 'DELETE', `/api/carnets/${c.data.id}/membres/moi`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { deleted: true });
  for (const table of ['recipes', 'menus', 'pending']) assert.equal(await count(table, c.data.id), 0, table);
  const photos = await t.env.PHOTOS.list({ prefix: `carnets/${c.data.id}/` });
  assert.equal(photos.objects.length, 0);
  const moi = await api('b@x.fr', 'GET', '/api/moi');
  assert.ok(!moi.data.carnets.some(k => k.id === c.data.id));
});

test('quitter un carnet partagé : l\'autre membre garde tout', async () => {
  const c = await api('c@x.fr', 'POST', '/api/carnets', { name: 'Duo' });
  const d = await api('d@x.fr', 'GET', '/api/moi');
  const dId = (await t.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind('d@x.fr').first()).id;
  await t.env.DB.prepare('INSERT INTO carnet_members (carnet_id, user_id, joined_at) VALUES (?, ?, ?)').bind(c.data.id, dId, now()).run();
  await remplir(c.data.id);
  const r = await api('c@x.fr', 'DELETE', `/api/carnets/${c.data.id}/membres/moi`);
  assert.deepEqual(r.data, { deleted: false });
  assert.equal(await count('recipes', c.data.id), 1);
  const moiD = await api('d@x.fr', 'GET', '/api/moi');
  const duo = moiD.data.carnets.find(k => k.id === c.data.id);
  assert.deepEqual(duo.members, ['d@x.fr']);
  assert.ok(d.status === 200);
});

test('quitter un carnet dont on n\'est pas membre → 404', async () => {
  const c = await api('e@x.fr', 'POST', '/api/carnets', { name: 'Privé' });
  const r = await api('f@x.fr', 'DELETE', `/api/carnets/${c.data.id}/membres/moi`);
  assert.equal(r.status, 404);
  assert.deepEqual(r.data, { error: 'Carnet introuvable.' });
});
