import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv, call } from './helpers/env.mjs';
import worker from '../server/worker.js';

let t, carnet;
before(async () => {
  t = await createTestEnv();
  carnet = (await call(worker, t.env, 'GET', '/api/moi', { user: 'a@x.fr' })).data.carnets[0];
});
after(() => t.dispose());
const api = (user, method, path, body) => call(worker, t.env, method, path, { user, body });

const donnees = {
  recettes: [
    { id: 'r1', title: 'Crêpes', ingredients: ['250 g de farine', '4 œufs'], steps: [], createdAt: '2026-01-01T00:00:00.000Z' },
    { id: 'r2', title: 'Soupe', ingredients: [], steps: [], image: true },
    { id: 'r3', title: 'Tarte', ingredients: [], steps: [] }
  ],
  historique: [
    { id: 'm1', weekStart: '2026-11-02', items: [{ meal: 'soir', recipeId: 'r1', title: 'Crêpes', servings: 2 }] },
    { id: 'm2', weekStart: '2026-11-09', items: [] }
  ],
  brouillon: { weekStart: '2026-12-14', items: [] },
  attente: [{ id: 'p1', origin: 'lien', recipe: { title: '', source: 'https://x.fr/r' } }]
};

test('transférer recettes, menus, brouillon et recettes à valider', async () => {
  const r = await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/transfert`, donnees);
  assert.equal(r.status, 200);
  assert.deepEqual({ ...r.data, ids: undefined }, { recettes: 3, menus: 2, attente: 1, brouillon: true, ids: undefined });
  assert.equal(r.data.ids.r2, 'r2');
  assert.equal(r.data.ids.p1, 'p1');
  const recettes = (await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/recettes`)).data;
  assert.deepEqual(recettes.map(x => x.id).sort(), ['r1', 'r2', 'r3']);
  assert.deepEqual(recettes.find(x => x.id === 'r1').ingredients, ['250 g de farine', '4 œufs']);
  const draft = (await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/brouillon`)).data;
  assert.deepEqual(draft.data, donnees.brouillon);
});

test('relancer le même transfert n\'ajoute rien', async () => {
  const r = await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/transfert`, donnees);
  assert.deepEqual({ ...r.data, ids: undefined }, { recettes: 0, menus: 0, attente: 0, brouillon: false, ids: undefined });
  const recettes = (await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/recettes`)).data;
  assert.equal(recettes.length, 3);
  const menus = (await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/menus`)).data;
  assert.equal(menus.length, 2);
});

test('photo transférée ensuite par la route des photos', async () => {
  const put = await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/photos/recettes/r2`, new Uint8Array([4, 5]));
  assert.equal(put.status, 200);
  const photo = await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/photos/recettes/r2`);
  assert.deepEqual([...photo.data], [4, 5]);
});

test('non-membre → 404', async () => {
  const r = await api('z@x.fr', 'POST', `/api/carnets/${carnet.id}/transfert`, donnees);
  assert.equal(r.status, 404);
  assert.deepEqual(r.data, { error: 'Carnet introuvable.' });
});

test('plus de 5 Mo → 413', async () => {
  const big = { recettes: [{ id: 'big', title: 'Gros', notes: 'x'.repeat(5 * 1024 * 1024) }] };
  const r = await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/transfert`, big);
  assert.equal(r.status, 413);
  assert.deepEqual(r.data, { error: 'Envoi trop volumineux.' });
});

test('mêmes données transférées dans un deuxième carnet : copies distinctes, correspondance des identifiants', async () => {
  const second = (await api('a@x.fr', 'POST', '/api/carnets', { name: 'Second' })).data;
  const r = await api('a@x.fr', 'POST', `/api/carnets/${second.id}/transfert`, donnees);
  assert.equal(r.data.recettes, 3);
  assert.notEqual(r.data.ids.r2, 'r2');
  const recettes = (await api('a@x.fr', 'GET', `/api/carnets/${second.id}/recettes`)).data;
  assert.ok(recettes.some(x => x.id === r.data.ids.r2 && x.title === 'Soupe'));
  const again = await api('a@x.fr', 'POST', `/api/carnets/${second.id}/transfert`, donnees);
  assert.equal(again.data.recettes, 0);
  assert.equal(again.data.ids.r2, r.data.ids.r2);
  const first = (await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/recettes`)).data;
  assert.equal(first.length, 3);
});
