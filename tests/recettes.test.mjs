import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv, call } from './helpers/env.mjs';
import worker from '../server/worker.js';

let t, carnet, autre;
before(async () => {
  t = await createTestEnv();
  carnet = (await call(worker, t.env, 'GET', '/api/moi', { user: 'a@x.fr' })).data.carnets[0];
  autre = (await call(worker, t.env, 'GET', '/api/moi', { user: 'z@x.fr' })).data.carnets[0];
});
after(() => t.dispose());
const api = (user, method, path, body) => call(worker, t.env, method, path, { user, body });
const recette = (title, extra = {}) => ({ title, category: 'Plat', seasons: [], meals: [], ingredients: [{ text: '200 g de farine', quantity: 200, unit: 'g', name: 'farine' }], steps: ['Mélanger.'], ...extra });

test('créer (en gardant l\'id fourni), lister triées par nom, modifier', async () => {
  const b = await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/recettes`, recette('Tarte', { id: 'tarte-1' }));
  assert.equal(b.status, 200);
  assert.equal(b.data.id, 'tarte-1');
  assert.equal(b.data.version, 1);
  await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/recettes`, recette('Crêpes'));
  const list = await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/recettes`);
  assert.deepEqual(list.data.map(r => r.title), ['Crêpes', 'Tarte']);
  assert.equal(list.data[1].ingredients[0].quantity, 200);
  assert.equal(list.data[1].updatedBy, 'a@x.fr');
  const up = await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/recettes/tarte-1`, { ...b.data, title: 'Tarte tatin', version: 1 });
  assert.equal(up.status, 200);
  assert.equal(up.data.version, 2);
  assert.equal(up.data.title, 'Tarte tatin');
});

test('modification sur une version périmée → 409 avec la recette à jour', async () => {
  const r = (await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/recettes`, recette('Gratin'))).data;
  await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/recettes/${r.id}`, { ...r, title: 'Gratin 2', version: 1 });
  const late = await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/recettes/${r.id}`, { ...r, title: 'Gratin 3', version: 1 });
  assert.equal(late.status, 409);
  assert.match(late.data.error, /modifiée entre-temps/);
  assert.equal(late.data.current.version, 2);
  assert.equal(late.data.current.title, 'Gratin 2');
});

test('un non-membre reçoit 404 sur toutes les routes des recettes et photos', async () => {
  const r = (await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/recettes`, recette('Soupe'))).data;
  const base = `/api/carnets/${carnet.id}`;
  for (const [m, p, body] of [['GET', `${base}/recettes`], ['POST', `${base}/recettes`, recette('X')],
    ['PUT', `${base}/recettes/${r.id}`, { ...r, version: 1 }], ['DELETE', `${base}/recettes/${r.id}`],
    ['GET', `${base}/photos/recettes/${r.id}`], ['PUT', `${base}/photos/recettes/${r.id}`, new Uint8Array([1])],
    ['DELETE', `${base}/photos/recettes/${r.id}`]]) {
    const res = await api('z@x.fr', m, p, body);
    assert.equal(res.status, 404, `${m} ${p}`);
    assert.deepEqual(res.data, { error: 'Carnet introuvable.' });
  }
});

test('une recette d\'un autre carnet est introuvable sous mon carnet', async () => {
  const sienne = (await api('z@x.fr', 'POST', `/api/carnets/${autre.id}/recettes`, recette('Secret'))).data;
  const r = await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/recettes/${sienne.id}`, { ...sienne, version: 1 });
  assert.equal(r.status, 404);
  assert.deepEqual(r.data, { error: 'Recette introuvable.' });
  const p = await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/photos/recettes/${sienne.id}`);
  assert.equal(p.status, 404);
});

test('photo : déposer, lire, supprimer ; supprimer la recette efface la photo', async () => {
  const r = (await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/recettes`, recette('Quiche'))).data;
  const img = new Uint8Array([255, 216, 255, 1, 2, 3]);
  const put = await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/photos/recettes/${r.id}`, img);
  assert.equal(put.status, 200);
  const list = await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/recettes`);
  assert.equal(list.data.find(x => x.id === r.id).image, true);
  const get = await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/photos/recettes/${r.id}`);
  assert.equal(get.status, 200);
  assert.equal(get.headers.get('content-type'), 'image/jpeg');
  assert.match(get.headers.get('cache-control'), /private/);  // revérifiée à chaque affichage
  assert.deepEqual([...get.data], [...img]);
  const del = await api('a@x.fr', 'DELETE', `/api/carnets/${carnet.id}/recettes/${r.id}`);
  assert.equal(del.status, 200);
  assert.equal(await t.env.PHOTOS.get(`carnets/${carnet.id}/recettes/${r.id}`), null);
});

test('retirer la photo remet image à false', async () => {
  const r = (await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/recettes`, recette('Pizza'))).data;
  await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/photos/recettes/${r.id}`, new Uint8Array([1, 2]));
  const del = await api('a@x.fr', 'DELETE', `/api/carnets/${carnet.id}/photos/recettes/${r.id}`);
  assert.equal(del.status, 200);
  const after = (await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/recettes`)).data.find(x => x.id === r.id);
  assert.equal(after.image, false);
  assert.equal((await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/photos/recettes/${r.id}`)).status, 404);
});

test('photo de plus de 2 Mo → 413', async () => {
  const r = (await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/recettes`, recette('Pain'))).data;
  const big = new Uint8Array(2 * 1024 * 1024 + 1);
  const res = await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/photos/recettes/${r.id}`, big);
  assert.equal(res.status, 413);
  assert.deepEqual(res.data, { error: 'Photo trop lourde (2 Mo au maximum).' });
});

test('recette sans nom → 400', async () => {
  const res = await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/recettes`, recette('   '));
  assert.equal(res.status, 400);
  assert.deepEqual(res.data, { error: 'Donne un nom à la recette.' });
});

test('photo : empreinte (ETag) et réponse 304 si elle n\'a pas changé', async () => {
  const r = (await api('a@x.fr', 'POST', `/api/carnets/${carnet.id}/recettes`, recette('Flan'))).data;
  await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/photos/recettes/${r.id}`, new Uint8Array([1, 2, 3]));
  const first = await api('a@x.fr', 'GET', `/api/carnets/${carnet.id}/photos/recettes/${r.id}`);
  const etag = first.headers.get('etag');
  assert.ok(etag);
  assert.equal(first.headers.get('cache-control'), 'private, no-cache');
  const same = await call(worker, t.env, 'GET', `/api/carnets/${carnet.id}/photos/recettes/${r.id}`, { user: 'a@x.fr', headers: { 'if-none-match': etag } });
  assert.equal(same.status, 304);
  await api('a@x.fr', 'PUT', `/api/carnets/${carnet.id}/photos/recettes/${r.id}`, new Uint8Array([7, 7]));
  const changed = await call(worker, t.env, 'GET', `/api/carnets/${carnet.id}/photos/recettes/${r.id}`, { user: 'a@x.fr', headers: { 'if-none-match': etag } });
  assert.equal(changed.status, 200);
  assert.deepEqual([...changed.data], [7, 7]);
});
