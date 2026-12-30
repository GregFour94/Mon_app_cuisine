import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

const photo = path.join(path.dirname(fileURLToPath(import.meta.url)), 'photo-test.jpg');

// Crée un carnet « Maison » partagé entre a et b ; renvoie son id.
async function sharedCarnet(api, a, b, name) {
  const carnet = await api(a, 'POST', '/api/carnets', { name });
  const inv = await api(a, 'POST', `/api/carnets/${carnet.id}/invitations`, { email: b });
  await api(b, 'POST', `/api/invitations/${inv.id}/accepter`);
  return carnet.id;
}
async function useCarnet(page, id) {
  await page.goto('/catalogue.html');
  await page.locator('#carnet-select').waitFor();
  await Promise.all([page.waitForEvent('load'), page.locator('#carnet-select').selectOption(id)]);
}

export const tests = [
  ['enregistrer une recette avec photo, la voir, la modifier, la supprimer', async ({ pageAs }) => {
    const page = await pageAs('pages-a@x.fr');
    await page.goto('/recettes.html');
    await page.locator('#carnet-select').waitFor();
    await page.fill('input[name=title]', 'Tarte aux pommes');
    await page.fill('textarea[name=ingredients]', '6 pommes\n200 g de farine');
    await page.setInputFiles('#photo-input', photo);
    await page.locator('#photo-preview:not([hidden])').waitFor();
    await page.click('#submit');
    await page.locator('#notice .notice.ok').waitFor();
    await page.goto('/catalogue.html');
    const card = page.locator('.card', { hasText: 'Tarte aux pommes' });
    await card.waitFor();
    await page.waitForFunction(() => { const i = document.querySelector('.card-photo'); return i && i.complete && i.naturalWidth > 0; });
    await card.click();
    await page.locator('#detail .ingredients li', { hasText: 'farine' }).waitFor();
    await page.click('#edit');
    await page.waitForURL(/recettes/);
    await page.locator('input[name=title]').waitFor();
    await page.waitForFunction(() => document.querySelector('input[name=title]').value === 'Tarte aux pommes');
    await page.fill('input[name=title]', 'Tarte normande');
    await page.click('#submit');
    await page.waitForURL(/catalogue/);
    await page.locator('.card', { hasText: 'Tarte normande' }).waitFor();
    page.once('dialog', d => d.accept());
    await page.locator('.card', { hasText: 'Tarte normande' }).click();
    page.removeAllListeners('dialog');
    page.on('dialog', d => d.accept());
    await page.click('#delete');
    await page.locator('.empty', { hasText: 'Ce carnet est vide' }).waitFor();
    assert.deepEqual(page.errors, []);
  }],

  ['deux membres : recette partagée, modification simultanée signalée sans rien écraser', async ({ pageAs, api }) => {
    const a = 'conflit-a@x.fr', b = 'conflit-b@x.fr';
    const id = await sharedCarnet(api, a, b, 'Maison');
    const recipe = await api(a, 'POST', `/api/carnets/${id}/recettes`, { title: 'Gratin', ingredients: [], steps: [] });
    const pa = await pageAs(a), pb = await pageAs(b);
    await useCarnet(pa, id);
    await useCarnet(pb, id);
    await pb.locator('.card', { hasText: 'Gratin' }).waitFor();
    for (const p of [pa, pb]) {
      await p.goto('/recettes.html?id=' + recipe.id);
      await p.waitForFunction(() => document.querySelector('input[name=title]').value === 'Gratin');
    }
    await pb.fill('input[name=title]', 'Gratin de B');
    await pb.click('#submit');
    await pb.waitForURL(/catalogue/);
    await pa.fill('input[name=title]', 'Gratin de A');
    await pa.click('#submit');
    await pa.locator('#notice', { hasText: 'modifiée entre-temps' }).waitFor();
    await pa.locator('#notice button', { hasText: 'Recharger' }).waitFor();
    const list = await api(a, 'GET', `/api/carnets/${id}/recettes`);
    assert.equal(list.find(r => r.id === recipe.id).title, 'Gratin de B');
    assert.deepEqual([...pa.errors, ...pb.errors], []);
  }],

  ['menu généré et validé → historique ; le brouillon est partagé', async ({ pageAs, api }) => {
    const a = 'menu-a@x.fr', b = 'menu-b@x.fr';
    const id = await sharedCarnet(api, a, b, 'Famille');
    for (const title of ['Soupe', 'Gratin', 'Salade']) {
      await api(a, 'POST', `/api/carnets/${id}/recettes`, { title, category: 'Plat', seasons: [], meals: [], ingredients: [], steps: [] });
    }
    const pa = await pageAs(a);
    await useCarnet(pa, id);
    await pa.goto('/menus.html');
    await pa.locator('.available', { hasText: 'recettes de ta base' }).waitFor();
    await pa.fill('input[name=midi]', '1');
    await pa.fill('input[name=soir]', '1');
    await pa.click('button[type=submit]');
    await pa.locator('.slot').first().waitFor();
    await pa.waitForTimeout(500);
    const draft = await api(b, 'GET', `/api/carnets/${id}/brouillon`);
    assert.equal(draft.data.weeks[0].items.length, 2);
    const pb = await pageAs(b);
    await useCarnet(pb, id);
    await pb.goto('/menus.html');
    await pb.locator('.slot').first().waitFor();
    assert.equal(await pb.locator('.slot').count(), 2);
    await pa.click('.validate');
    await pa.locator('.notice-box', { hasText: 'Menu validé' }).waitFor();
    await pa.goto('/historique.html');
    await pa.locator('#menus .panel').first().waitFor();
    assert.equal(await pa.locator('#menus .panel').count(), 1);
    assert.deepEqual([...pa.errors, ...pb.errors], []);
  }],

  ['export puis import du catalogue sur le carnet courant', async ({ pageAs, api }) => {
    const a = 'export-a@x.fr';
    const moi = await api(a, 'GET', '/api/moi');
    const first = moi.carnets[0].id;
    await api(a, 'POST', `/api/carnets/${first}/recettes`, { title: 'Crêpes', ingredients: [], steps: [] });
    const page = await pageAs(a);
    await page.goto('/catalogue.html');
    await page.locator('.card', { hasText: 'Crêpes' }).waitFor();
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'export-')), 'export.json');
    await download.saveAs(file);
    const data = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(data.recettes.map(r => r.title), ['Crêpes']);
    const other = await api(a, 'POST', '/api/carnets', { name: 'Copie' });
    await useCarnet(page, other.id);
    await page.setInputFiles('#import-file', file);
    await page.locator('#notice', { hasText: '1 recette' }).waitFor();
    await page.locator('.card', { hasText: 'Crêpes' }).waitFor();
    await page.setInputFiles('#import-file', file);
    await page.locator('#notice', { hasText: '0 recette' }).waitFor();
    assert.equal(await page.locator('.card').count(), 1);
    assert.deepEqual(page.errors, []);
  }]
];
