import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv, call } from './helpers/env.mjs';
import worker from '../server/worker.js';

let t, maison;
before(async () => {
  t = await createTestEnv();
  maison = (await call(worker, t.env, 'POST', '/api/carnets', { user: 'a@x.fr', body: { name: 'Maison' } })).data;
  const inv = (await call(worker, t.env, 'POST', `/api/carnets/${maison.id}/invitations`, { user: 'a@x.fr', body: { email: 'b@x.fr' } })).data;
  await call(worker, t.env, 'POST', `/api/invitations/${inv.id}/accepter`, { user: 'b@x.fr' });
});
after(() => t.dispose());
const api = (user, method, path, body) => call(worker, t.env, method, path, { user, body });
const menu = (weekStart, title) => ({ id: crypto.randomUUID(), weekStart, season: 'Hiver', validatedAt: new Date().toISOString(), items: [{ meal: 'soir', recipeId: 'r1', title, servings: 2 }] });

test('valider deux fois la même semaine → un seul menu, le plus récent', async () => {
  await api('a@x.fr', 'POST', `/api/carnets/${maison.id}/menus`, menu('2026-12-14', 'Soupe'));
  await api('b@x.fr', 'POST', `/api/carnets/${maison.id}/menus`, menu('2026-12-14', 'Gratin'));
  await api('a@x.fr', 'POST', `/api/carnets/${maison.id}/menus`, menu('2026-12-21', 'Tarte'));
  const list = await api('a@x.fr', 'GET', `/api/carnets/${maison.id}/menus`);
  assert.deepEqual(list.data.map(m => [m.weekStart, m.items[0].title]), [['2026-12-21', 'Tarte'], ['2026-12-14', 'Gratin']]);
});

test('supprimer un menu de l\'historique', async () => {
  const m = (await api('a@x.fr', 'POST', `/api/carnets/${maison.id}/menus`, menu('2026-11-02', 'Pâtes'))).data;
  const del = await api('a@x.fr', 'DELETE', `/api/carnets/${maison.id}/menus/${m.id}`);
  assert.equal(del.status, 200);
  const list = await api('a@x.fr', 'GET', `/api/carnets/${maison.id}/menus`);
  assert.ok(!list.data.some(x => x.id === m.id));
});

test('brouillon partagé : b retrouve celui de a ; version périmée → 409', async () => {
  const empty = await api('a@x.fr', 'GET', `/api/carnets/${maison.id}/brouillon`);
  assert.deepEqual(empty.data, { data: null, version: 0 });
  const saved = await api('a@x.fr', 'PUT', `/api/carnets/${maison.id}/brouillon`, { data: { weekStart: '2026-12-28', items: [] }, version: 0 });
  assert.equal(saved.data.version, 1);
  const seen = await api('b@x.fr', 'GET', `/api/carnets/${maison.id}/brouillon`);
  assert.deepEqual(seen.data, { data: { weekStart: '2026-12-28', items: [] }, version: 1 });
  const late = await api('b@x.fr', 'PUT', `/api/carnets/${maison.id}/brouillon`, { data: { weekStart: 'x' }, version: 0 });
  assert.equal(late.status, 409);
  assert.equal(late.data.current.version, 1);
  const cleared = await api('b@x.fr', 'PUT', `/api/carnets/${maison.id}/brouillon`, { data: null, version: 1 });
  assert.equal(cleared.status, 200);
  assert.deepEqual((await api('a@x.fr', 'GET', `/api/carnets/${maison.id}/brouillon`)).data, { data: null, version: 0 });
});

test('non-membre → 404 sur les menus et le brouillon', async () => {
  for (const [m, p, body] of [['GET', 'menus'], ['POST', 'menus', menu('2026-12-07', 'X')], ['GET', 'brouillon'], ['PUT', 'brouillon', { data: {}, version: 0 }]]) {
    const r = await api('z@x.fr', m, `/api/carnets/${maison.id}/${p}`, body);
    assert.equal(r.status, 404, `${m} ${p}`);
    assert.deepEqual(r.data, { error: 'Carnet introuvable.' });
  }
});
