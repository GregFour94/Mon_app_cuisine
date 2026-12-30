// Depuis un menu, ouvrir une recette proposée et la modifier, puis revenir aux menus.
import assert from 'node:assert/strict';

export const tests = [
  ['menu : « Modifier la recette » ouvre la modification puis revient aux menus, semaines intactes', async ({ pageAs, api }) => {
    const user = 'menu-modifier@x.fr';
    const id = (await api(user, 'GET', '/api/moi')).carnets[0].id;
    for (const title of ['Soupe', 'Gratin', 'Salade', 'Quiche']) {
      await api(user, 'POST', `/api/carnets/${id}/recettes`, { title, category: 'Plat', seasons: [], meals: [], ingredients: [], steps: [] });
    }
    const page = await pageAs(user);
    await page.goto('/menus.html');
    await page.locator('.available', { hasText: 'recettes de ta base' }).waitFor();
    await page.fill('input[name=midi]', '1');
    await page.fill('input[name=soir]', '1');
    await page.click('.generate');
    await page.locator('.slot').nth(1).waitFor();
    await page.click('#add-week');
    await page.locator('.week').nth(1).locator('.generate').click();
    await page.locator('.week').nth(1).locator('.slot').nth(1).waitFor();
    const before = await page.locator('.slot .name').allTextContents();

    // Annuler revient aux menus.
    await page.locator('.slot .name').first().click();
    await page.click('#edit');
    await page.waitForURL(/recettes(\.html)?\?id=.+&retour=menus/);
    await page.waitForFunction(t => document.querySelector('input[name=title]').value === t, before[0]);
    await page.click('#cancel');
    await page.waitForURL(/menus(\.html)?($|\?)/);
    await page.locator('.week').nth(1).locator('.slot').nth(1).waitFor();

    // Modifier puis enregistrer revient aussi aux menus.
    await page.locator('.slot .name').first().click();
    await page.click('#edit');
    await page.waitForFunction(t => document.querySelector('input[name=title]').value === t, before[0]);
    await page.fill('input[name=title]', before[0] + ' corrigée');
    await page.click('#submit');
    await page.waitForURL(/menus(\.html)?($|\?)/);
    await page.locator('.week').nth(1).locator('.slot').nth(1).waitFor();

    // Les deux semaines et leurs recettes sont toujours là ; le titre affiché est celui de la recette corrigée.
    assert.equal(await page.locator('.week').count(), 2);
    const after = await page.locator('.slot .name').allTextContents();
    assert.deepEqual(after, [before[0] + ' corrigée', ...before.slice(1)]);
    const recipes = await api(user, 'GET', `/api/carnets/${id}/recettes`);
    assert.ok(recipes.some(r => r.title === before[0] + ' corrigée'));
    assert.deepEqual(page.errors, []);
  }],

  ['depuis le catalogue, la modification revient toujours au catalogue', async ({ pageAs, api }) => {
    const user = 'catalogue-retour@x.fr';
    const id = (await api(user, 'GET', '/api/moi')).carnets[0].id;
    const r = await api(user, 'POST', `/api/carnets/${id}/recettes`, { title: 'Crumble', category: 'Dessert', ingredients: [], steps: [] });
    const page = await pageAs(user);
    // Une adresse de retour inconnue est ignorée.
    await page.goto('/recettes.html?id=' + r.id + '&retour=https://exemple.com');
    await page.waitForFunction(() => document.querySelector('input[name=title]').value === 'Crumble');
    assert.equal(await page.getAttribute('#cancel', 'href'), 'catalogue.html');
    await page.click('#submit');
    await page.waitForURL(/catalogue(\.html)?$/);
    assert.deepEqual(page.errors, []);
  }]
];
