// Corrections issues de la relecture finale.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTestEnv, call } from './helpers/env.mjs';
import worker from '../server/worker.js';

let t;
before(async () => { t = await createTestEnv(); });
after(() => t.dispose());
const api = (user, method, path, body) => call(worker, t.env, method, path, { user, body });

test('les prévisualisations reçoivent aussi TEAM_DOMAIN et POLICY_AUD', () => {
  const text = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const config = JSON.parse(text);
  assert.deepEqual(Object.keys(config.previews.vars || {}).sort(), ['POLICY_AUD', 'TEAM_DOMAIN', 'VARIANTE']);
  assert.equal(config.previews.vars.TEAM_DOMAIN, config.vars.TEAM_DOMAIN);
  assert.equal(config.previews.vars.POLICY_AUD, config.vars.POLICY_AUD);
  // Seules les prévisualisations sont marquées « test » (nom et icône de l'application installée).
  assert.equal(config.previews.vars.VARIANTE, 'test');
  assert.equal(config.vars.VARIANTE, undefined);
});

test('valider deux fois en même temps la même recette n\'en crée qu\'une', async () => {
  const carnet = (await api('v@x.fr', 'GET', '/api/moi')).data.carnets[0];
  const [p] = (await api('v@x.fr', 'POST', `/api/carnets/${carnet.id}/attente`, [{ origin: 'lien', recipe: { title: 'Doublon', ingredients: [], steps: [], seasons: [], meals: [] } }])).data;
  const body = { recipe: { ...p.recipe } };
  const [one, two] = await Promise.all([
    api('v@x.fr', 'POST', `/api/carnets/${carnet.id}/attente/${p.id}/valider`, body),
    api('v@x.fr', 'POST', `/api/carnets/${carnet.id}/attente/${p.id}/valider`, body)
  ]);
  assert.deepEqual([one.status, two.status].sort(), [200, 404]);
  const recettes = (await api('v@x.fr', 'GET', `/api/carnets/${carnet.id}/recettes`)).data;
  assert.equal(recettes.filter(r => r.title === 'Doublon').length, 1);
});

test('après avoir quitté son seul carnet, on retrouve un « Mon carnet »', async () => {
  const a = (await api('seul-a@x.fr', 'GET', '/api/moi')).data.carnets[0];
  const inv = (await api('seul-a@x.fr', 'POST', `/api/carnets/${a.id}/invitations`, { email: 'seul-b@x.fr' })).data;
  const b = await api('seul-b@x.fr', 'GET', '/api/moi');
  await api('seul-b@x.fr', 'POST', `/api/invitations/${inv.id}/accepter`);
  await api('seul-b@x.fr', 'DELETE', `/api/carnets/${b.data.carnets[0].id}/membres/moi`);
  await api('seul-a@x.fr', 'DELETE', `/api/carnets/${a.id}/membres/moi`);
  const moi = await api('seul-a@x.fr', 'GET', '/api/moi');
  assert.equal(moi.data.carnets.length, 1);
  assert.equal(moi.data.carnets[0].name, 'Mon carnet');
  assert.notEqual(moi.data.carnets[0].id, a.id);
});
