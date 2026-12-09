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
const item = title => ({ origin: 'lien', platform: 'site', note: '', importedAt: new Date().toISOString(), allYear: false, hasImage: false, recipe: { title, category: 'Plat', seasons: [], meals: [], ingredients: [], steps: [] } });

test('ajouter plusieurs recettes à valider, les lister, en modifier une', async () => {
  const added = await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/attente`, [item('Soupe'), item('Tarte')]);
  assert.equal(added.status, 200);
  assert.equal(added.data.length, 2);
  assert.ok(added.data[0].id);
  const list = await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/attente`);
  assert.deepEqual(list.data.map(p => p.recipe.title).sort(), ['Soupe', 'Tarte']);
  const p = { ...added.data[0], allYear: true };
  const up = await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/attente/${p.id}`, p);
  assert.equal(up.data.allYear, true);
});

test('valider : la recette est créée avec la photo déplacée, l\'attente disparaît', async () => {
  const [p] = (await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/attente`, [item('Gratin')])).data;
  await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/photos/attente/${p.id}`, new Uint8Array([9, 8, 7]));
  const photo = await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/photos/attente/${p.id}`);
  assert.deepEqual([...photo.data], [9, 8, 7]);
  const recipe = { ...p.recipe, seasons: ['Hiver'], meals: ['soir'] };
  const v = await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/attente/${p.id}/valider`, { recipe });
  assert.equal(v.status, 200);
  assert.equal(v.data.title, 'Gratin');
  assert.equal(v.data.image, true);
  const moved = await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/photos/recettes/${v.data.id}`);
  assert.deepEqual([...moved.data], [9, 8, 7]);
  assert.equal(await t.env.PHOTOS.get(`carnets/${carnet.id}/attente/${p.id}`), null);
  const list = await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/attente`);
  assert.ok(!list.data.some(x => x.id === p.id));
});

test('rejeter : l\'attente et sa photo sont supprimées', async () => {
  const [p] = (await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/attente`, [item('Rejet')])).data;
  await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/photos/attente/${p.id}`, new Uint8Array([1]));
  const del = await api('a@x.fr', 'DELETE', `/api/carnets/${carnet.id}/attente/${p.id}`);
  assert.equal(del.status, 200);
  assert.equal(await t.env.PHOTOS.get(`carnets/${carnet.id}/attente/${p.id}`), null);
});

test('non-membre → 404 sur les recettes à valider', async () => {
  const [p] = (await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/attente`, [item('Privé')])).data;
  const base = `/api/carnets/${carnet.id}`;
  for (const [m, path, body] of [['GET', `${base}/attente`], ['POST', `${base}/attente`, [item('X')]],
    ['PUT', `${base}/attente/${p.id}`, p], ['DELETE', `${base}/attente/${p.id}`],
    ['POST', `${base}/attente/${p.id}/valider`, { recipe: p.recipe }], ['GET', `${base}/photos/attente/${p.id}`]]) {
    const r = await api('z@x.fr', m, path, body);
    assert.equal(r.status, 404, `${m} ${path}`);
    assert.deepEqual(r.data, { error: 'Carnet introuvable.' });
  }
});
