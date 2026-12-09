import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv, call } from './helpers/env.mjs';
import worker from '../server/worker.js';

let t, maison;
before(async () => {
  t = await createTestEnv();
  maison = (await call(worker, t.env, 'POST', '/api/carnets', { user: 'a@x.fr', body: { name: 'Maison' } })).data;
});
after(() => t.dispose());
const api = (user, method, path, body) => call(worker, t.env, method, path, { user, body });

test('inviter, voir l\'invitation, l\'accepter', async () => {
  const inv = await api('a@x.fr', 'POST', `/api/carnets/${maison.id}/invitations`, { email: ' B@x.fr ' });
  assert.equal(inv.status, 200);
  assert.equal(inv.data.email, 'b@x.fr');
  const b = await api('b@x.fr', 'GET', '/api/moi');
  assert.deepEqual(b.data.invitations, [{ id: inv.data.id, carnet: { id: maison.id, name: 'Maison' }, invitedBy: 'a@x.fr' }]);
  const ok = await api('b@x.fr', 'POST', `/api/invitations/${inv.data.id}/accepter`);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.id, maison.id);
  const after = await api('b@x.fr', 'GET', '/api/moi');
  assert.ok(after.data.carnets.some(c => c.id === maison.id));
  assert.deepEqual(after.data.invitations, []);
});

test('inviter deux fois la même adresse → une seule invitation', async () => {
  const one = await api('a@x.fr', 'POST', `/api/carnets/${maison.id}/invitations`, { email: 'c@x.fr' });
  const two = await api('a@x.fr', 'POST', `/api/carnets/${maison.id}/invitations`, { email: 'C@X.FR' });
  assert.equal(two.status, 200);
  assert.equal(two.data.id, one.data.id);
  const c = await api('c@x.fr', 'GET', '/api/moi');
  assert.equal(c.data.invitations.length, 1);
});

test('inviter un membre ou soi-même → 409 ; adresse invalide → 400', async () => {
  const self = await api('a@x.fr', 'POST', `/api/carnets/${maison.id}/invitations`, { email: 'a@x.fr' });
  assert.equal(self.status, 409);
  assert.deepEqual(self.data, { error: 'Cette personne fait déjà partie du carnet.' });
  const member = await api('a@x.fr', 'POST', `/api/carnets/${maison.id}/invitations`, { email: 'b@x.fr' });
  assert.equal(member.status, 409);
  const bad = await api('a@x.fr', 'POST', `/api/carnets/${maison.id}/invitations`, { email: 'pas-une-adresse' });
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.data, { error: 'Adresse e-mail invalide.' });
});

test('accepter l\'invitation d\'une autre personne → 404', async () => {
  const inv = await api('a@x.fr', 'POST', `/api/carnets/${maison.id}/invitations`, { email: 'd@x.fr' });
  const r = await api('e@x.fr', 'POST', `/api/invitations/${inv.data.id}/accepter`);
  assert.equal(r.status, 404);
  assert.deepEqual(r.data, { error: 'Invitation introuvable.' });
});

test('refuser une invitation la fait disparaître', async () => {
  const inv = await api('a@x.fr', 'POST', `/api/carnets/${maison.id}/invitations`, { email: 'f@x.fr' });
  const r = await api('f@x.fr', 'POST', `/api/invitations/${inv.data.id}/refuser`);
  assert.deepEqual(r.data, { ok: true });
  const f = await api('f@x.fr', 'GET', '/api/moi');
  assert.deepEqual(f.data.invitations, []);
  assert.ok(!f.data.carnets.some(c => c.id === maison.id));
});

test('un non-membre ne peut pas inviter', async () => {
  const r = await api('z@x.fr', 'POST', `/api/carnets/${maison.id}/invitations`, { email: 'y@x.fr' });
  assert.equal(r.status, 404);
  assert.deepEqual(r.data, { error: 'Carnet introuvable.' });
});
