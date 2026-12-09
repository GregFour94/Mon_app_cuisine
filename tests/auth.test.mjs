import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet } from 'jose';
import { createTestEnv, call } from './helpers/env.mjs';
import { identify } from '../server/auth.js';
import worker from '../server/worker.js';

const TEAM = 'https://equipe.cloudflareaccess.com';
let t, keys, jwks;

before(async () => {
  t = await createTestEnv({ TEAM_DOMAIN: TEAM, POLICY_AUD: 'aud-a,aud-b' });
  keys = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256' };
  jwks = createLocalJWKSet({ keys: [jwk] });
});
after(() => t.dispose());

const token = (claims, exp = '1h') => new SignJWT(claims)
  .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
  .setIssuer(claims.iss ?? TEAM).setAudience(claims.aud ?? 'aud-b')
  .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
  .setExpirationTime(exp).sign(keys.privateKey);

const req = (url, headers = {}) => new Request(url, { headers });

test('sans jeton, aucune identité', async () => {
  assert.equal(await identify(req('https://mon-app.workers.dev/api/moi'), t.env, { jwks }), null);
});

test('GET /api/moi sans jeton → 401', async () => {
  const env = { ...t.env, DEV_AUTH: '' };
  const r = await call(worker, env, 'GET', '/api/moi');
  assert.equal(r.status, 401);
  assert.deepEqual(r.data, { error: 'Connexion requise.' });
});

test('jeton valide (2e audience) → e-mail en minuscules', async () => {
  const jwt = await token({ email: 'Greg@Exemple.fr', aud: 'aud-b' });
  const who = await identify(req('https://mon-app.workers.dev/api/moi', { 'cf-access-jwt-assertion': jwt }), t.env, { jwks });
  assert.deepEqual(who, { email: 'greg@exemple.fr' });
});

test('jeton d\'une autre audience → refusé', async () => {
  const jwt = await token({ email: 'a@b.fr', aud: 'autre' });
  assert.equal(await identify(req('https://x.workers.dev/', { 'cf-access-jwt-assertion': jwt }), t.env, { jwks }), null);
});

test('jeton expiré → refusé', async () => {
  const jwt = await token({ email: 'a@b.fr' }, Math.floor(Date.now() / 1000) - 60);
  assert.equal(await identify(req('https://x.workers.dev/', { 'cf-access-jwt-assertion': jwt }), t.env, { jwks }), null);
});

test('jeton d\'un autre émetteur → refusé', async () => {
  const jwt = await token({ email: 'a@b.fr', iss: 'https://pirate.cloudflareaccess.com' });
  assert.equal(await identify(req('https://x.workers.dev/', { 'cf-access-jwt-assertion': jwt }), t.env, { jwks }), null);
});

test('contournement de développement : seulement sur localhost', async () => {
  const h = { 'x-dev-user': 'A@B.fr' };
  assert.deepEqual(await identify(req('http://localhost:8787/api/moi', h), t.env), { email: 'a@b.fr' });
  assert.deepEqual(await identify(req('http://127.0.0.1/api/moi', h), t.env), { email: 'a@b.fr' });
  assert.equal(await identify(req('https://mon-app.workers.dev/api/moi', h), t.env, { jwks }), null);
  assert.equal(await identify(req('http://localhost/api/moi', h), { ...t.env, DEV_AUTH: '' }, { jwks }), null);
});

test('POST /api/extraire sans identité → 401', async () => {
  const r = await call(worker, { ...t.env, DEV_AUTH: '' }, 'POST', '/api/extraire', { body: { url: 'https://www.marmiton.org/x' } });
  assert.equal(r.status, 401);
});

test('adresse /api inconnue → 404 en français', async () => {
  const r = await call(worker, t.env, 'GET', '/api/nimporte', { user: 'a@b.fr' });
  assert.equal(r.status, 404);
  assert.deepEqual(r.data, { error: 'Adresse inconnue.' });
});
