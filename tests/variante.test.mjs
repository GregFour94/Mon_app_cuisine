// Fiche de l'application : la version de test (prévisualisation) porte un autre nom et une icône orange.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../server/worker.js';

const file = readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8');
const ASSETS = { fetch: async () => new Response(file, { headers: { 'Content-Type': 'application/manifest+json' } }) };
const get = (env, host = 'mon-app-cuisine.gregfour.workers.dev') => worker.fetch(new Request(`https://${host}/app.webmanifest`), { ASSETS, ...env });

test('en production, la fiche de l\'application est servie telle quelle', async () => {
  const data = await (await get({})).json();
  assert.equal(data.short_name, 'Ma Cuisine');
  assert.equal(data.variante, undefined);
  assert.ok(data.icons.every(i => i.src.startsWith('/icons/') && !i.src.includes('/test/')));
});

test('en prévisualisation, l\'application s\'appelle « Cuisine TEST » avec l\'icône orange', async () => {
  const res = await get({ VARIANTE: 'test' });
  assert.match(res.headers.get('Content-Type'), /application\/manifest\+json/);
  const data = await res.json();
  assert.equal(data.short_name, 'Cuisine TEST');
  assert.equal(data.name, 'Mon App Cuisine (version de test)');
  assert.equal(data.variante, 'test');
  assert.equal(data.start_url, '/');
  assert.deepEqual(data.icons.map(i => i.src), ['/icons/test/icon-192.png', '/icons/test/icon-512.png', '/icons/test/icon-maskable-512.png']);
  for (const i of data.icons) readFileSync(new URL('..' + i.src, import.meta.url));
});

test('une adresse de prévisualisation est reconnue même sans le réglage VARIANTE', async () => {
  for (const host of ['claude-youthful-curie-v324tf-mon-app-cuisine.gregfour.workers.dev', 'ee81b7af-mon-app-cuisine.gregfour.workers.dev']) {
    assert.equal((await (await get({}, host)).json()).short_name, 'Cuisine TEST', host);
  }
  for (const host of ['mon-app-cuisine.gregfour.workers.dev', 'cuisine.exemple.fr', 'localhost']) {
    assert.equal((await (await get({}, host)).json()).short_name, 'Ma Cuisine', host);
  }
});
