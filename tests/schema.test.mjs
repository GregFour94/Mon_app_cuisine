import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers/env.mjs';

test('le schéma D1 contient exactement les tables prévues', async () => {
  const { env, dispose } = await createTestEnv();
  try {
    const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
    const tables = results.map(r => r.name)
      .filter(n => !/^(d1_|_cf_|sqlite_)/.test(n))
      .sort();
    assert.deepEqual(tables, ['carnet_members', 'carnets', 'invitations', 'menu_drafts', 'menus', 'pending', 'recipes', 'users']);
  } finally {
    await dispose();
  }
});
