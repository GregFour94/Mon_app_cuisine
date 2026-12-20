// Choix du modèle Claude pour lire une recette : on commence par le moins cher (Haiku)
// et on ne passe au suivant (Sonnet, puis Opus) que si le résultat est insuffisant.
// Claude est simulé : aucun appel réel, aucun token dépensé.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { lireAvecCascade, MODELES } from '../server/lecture-photo.js';

const complete = { lisible: true, message: '', titre: 'Tarte', categorie: 'Dessert', saisons: ['Automne'], toute_annee: false,
  repas: ['midi', 'soir'], portions: 6, preparation_min: 20, cuisson_min: 30, ingredients: ['1 pâte'], etapes: ['Cuire.'], notes: '' };
const reply = obj => ({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(obj) }] });
const apiError = (Cls, status) => Object.assign(Object.create(Cls.prototype), { status, message: 'erreur simulée' });

// Faux client : answers[modèle] = réponse, ou erreur à lever.
function fakeClient(answers) {
  const calls = [];
  return {
    calls,
    beta: { messages: { create: async params => {
      calls.push(params);
      const a = answers[params.model];
      if (a instanceof Error || (a && a.status && !a.content)) throw a;
      return a;
    } } }
  };
}
const content = [{ type: 'text', text: 'recette' }];

test('l\'ordre des modèles va du moins cher au plus capable', () => {
  assert.deepEqual(MODELES, ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
});

test('Haiku suffit : un seul appel', async () => {
  const client = fakeClient({ 'claude-haiku-5-5': reply(complete) });
  const out = await lireAvecCascade(client, content);
  assert.equal(out.model, 'claude-haiku-5-5');
  assert.equal(out.recipe.title, 'Tarte');
  assert.deepEqual(client.calls.map(c => c.model), ['claude-haiku-5-5']);
});

test('recette incomplète avec Haiku : Sonnet prend le relais', async () => {
  const client = fakeClient({
    'claude-haiku-5-5': reply({ ...complete, ingredients: [] }),
    'claude-sonnet-5-5': reply({ ...complete, titre: 'Tarte lue par Sonnet' })
  });
  const out = await lireAvecCascade(client, content);
  assert.equal(out.model, 'claude-sonnet-5-5');
  assert.equal(out.recipe.title, 'Tarte lue par Sonnet');
  assert.deepEqual(client.calls.map(c => c.model), ['claude-haiku-5-5', 'claude-sonnet-5-5']);
});

test('illisible, refus, réponse coupée ou erreur de requête : on monte d\'un cran', async () => {
  const client = fakeClient({
    'claude-haiku-5-5': apiError(Anthropic.BadRequestError, 400),
    'claude-sonnet-5-5': { stop_reason: 'max_tokens', content: [] },
    'claude-opus-5-5': reply(complete)
  });
  const out = await lireAvecCascade(client, content);
  assert.equal(out.model, 'claude-opus-5-5');
  assert.equal(client.calls.length, 3);
});

test('aucun modèle ne trouve de recette : message du dernier', async () => {
  const client = fakeClient(Object.fromEntries(MODELES.map((m, i) => [m, reply({ ...complete, lisible: false, message: 'Pas de recette (' + i + ').' })])));
  await assert.rejects(lireAvecCascade(client, content), e => e.status === 422 && e.message === 'Pas de recette (2).');
  assert.equal(client.calls.length, 3);
});

test('tous incomplets : on garde la lecture du modèle le plus capable plutôt qu\'une erreur', async () => {
  const client = fakeClient(Object.fromEntries(MODELES.map(m => [m, reply({ ...complete, etapes: [], titre: m })])));
  const out = await lireAvecCascade(client, content);
  assert.equal(out.model, 'claude-opus-5-5');
  assert.equal(out.recipe.title, 'claude-opus-5-5');
  assert.deepEqual(out.recipe.ingredients, ['1 pâte']);
});

test('clé refusée ou trop de demandes : on s\'arrête tout de suite', async () => {
  for (const [Cls, status] of [[Anthropic.AuthenticationError, 401], [Anthropic.RateLimitError, 429]]) {
    const client = fakeClient({ 'claude-haiku-5-5': apiError(Cls, status) });
    await assert.rejects(lireAvecCascade(client, content), e => e.status === (status === 401 ? 502 : 429));
    assert.equal(client.calls.length, 1);
  }
});

test('réglages envoyés à chaque modèle', async () => {
  const client = fakeClient(Object.fromEntries(MODELES.map(m => [m, reply({ ...complete, ingredients: [] })])));
  await lireAvecCascade(client, content);
  const [haiku, sonnet, opus] = client.calls;
  // Haiku n'a pas de modèle de secours côté serveur : pas de « fallbacks ».
  assert.equal(haiku.fallbacks, undefined);
  assert.equal(haiku.betas, undefined);
  for (const c of [sonnet, opus]) {
    assert.equal(c.fallbacks, 'default');
    assert.deepEqual(c.betas, ['server-side-fallback-2026-07-01']);
  }
  for (const c of client.calls) {
    assert.equal(c.output_config.effort, 'medium');
    assert.equal(c.output_config.format.type, 'json_schema');
  }
});
