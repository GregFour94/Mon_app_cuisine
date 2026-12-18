import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const fiche = path.join(here, 'fiche-remplie.txt');

export const tests = [
  ['télécharger la fiche modèle puis importer une fiche remplie, prête à valider sans IA', async ({ pageAs, api }) => {
    const a = 'fiche-a@x.fr';
    const page = await pageAs(a);
    let aiCalls = 0;
    await page.route('**/api/lire-photo', route => { aiCalls++; route.fulfill({ json: { ok: true } }); });
    await page.goto('/importer.html');
    await page.click('[data-mode=fichier]');

    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#template-link')]);
    assert.equal(download.suggestedFilename(), 'modele-recette.txt');
    const modele = await (await download.createReadStream()).toArray();
    assert.match(Buffer.concat(modele).toString('utf8'), /^Saison :/m);

    await page.setInputFiles('#file-input', [fiche]);
    await page.locator('.found li', { hasText: 'Gratin dauphinois' }).waitFor();
    assert.match(await page.locator('.found li').textContent(), /Automne, Hiver · soir/);
    await Promise.all([page.waitForURL(/validation/), page.click('#file-send')]);
    await page.locator('.item', { hasText: 'Gratin dauphinois' }).waitFor();

    const me = await api(a, 'GET', '/api/moi');
    const carnetId = me.carnets[0].id;
    const [p] = await api(a, 'GET', `/api/carnets/${carnetId}/attente`);
    assert.deepEqual([p.recipe.category, p.recipe.seasons, p.recipe.meals, p.recipe.servings, p.recipe.prep, p.recipe.cook, p.recipe.source, p.recipe.sourceAuthor],
      ['Plat', ['Automne', 'Hiver'], ['soir'], '4', '20', '60', 'https://www.exemple.fr/gratin', 'Mamie']);
    assert.equal(p.recipe.ingredients.length, 2);
    assert.equal(p.recipe.steps.length, 2);
    // Une fois validée, la recette garde son lien, cliquable dans sa fiche détaillée.
    await page.locator('.item', { hasText: 'Gratin dauphinois' }).click();
    await page.locator('.validate-bar .btn.primary:not([disabled])').click();
    await page.locator('#notice', { hasText: 'Gratin dauphinois' }).waitFor();
    const [recette] = await api(a, 'GET', `/api/carnets/${carnetId}/recettes`);
    assert.equal(recette.source, 'https://www.exemple.fr/gratin');
    await page.goto('/catalogue.html');
    await page.locator('.card', { hasText: 'Gratin dauphinois' }).click();
    assert.equal(await page.locator('#detail a.source-link').getAttribute('href'), 'https://www.exemple.fr/gratin');
    assert.equal(aiCalls <= 1, true); // seulement la vérification de disponibilité, aucune lecture
    assert.deepEqual(page.errors, []);
  }]
];

const photoMemeNom = path.join(here, 'fiche-remplie.jpg');
const fiche2 = path.join(here, 'Tarte Fine.txt');
const photo2 = path.join(here, 'tarte fine.JPG');

tests.push(['une photo déposée avec la fiche (même nom) lui est jointe, sans lecture par l\'IA', async ({ pageAs, api }) => {
  const a = 'fiche-photo@x.fr';
  const page = await pageAs(a);
  let aiReads = 0;
  await page.route('**/api/lire-photo', route => {
    if (route.request().method() !== 'GET') aiReads++;
    route.fulfill({ json: route.request().method() === 'GET' ? { ok: true } : { error: 'ne devrait pas être appelée' } });
  });
  await page.goto('/importer.html');
  await page.click('[data-mode=fichier]');
  await page.locator('#file-reader .ok-dot').waitFor();

  // Ensemble, dans le même dépôt.
  await page.setInputFiles('#file-input', [photoMemeNom, fiche]);
  // Séparément : la fiche d'abord, sa photo ensuite (majuscules différentes).
  await page.setInputFiles('#file-input', [fiche2]);
  await page.setInputFiles('#file-input', [photo2]);
  await page.waitForFunction(() => document.querySelectorAll('.found li').length === 2 && document.querySelectorAll('.found li img.thumb').length === 2);
  assert.equal(aiReads, 0);
  await Promise.all([page.waitForURL(/validation/), page.click('#file-send')]);
  await page.locator('.item', { hasText: 'Tarte fine' }).waitFor();

  const me = await api(a, 'GET', '/api/moi');
  const pending = await api(a, 'GET', `/api/carnets/${me.carnets[0].id}/attente`);
  assert.deepEqual(pending.map(p => [p.recipe.title, p.hasImage]).sort(), [['Gratin dauphinois', true], ['Tarte fine', true]]);
  assert.equal(aiReads, 0);
  assert.deepEqual(page.errors, []);
}]);
