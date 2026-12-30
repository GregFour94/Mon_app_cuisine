// Menus sur plusieurs semaines : un bloc par semaine, ajouté sous le précédent.
import assert from 'node:assert/strict';

async function setup(api, user, titles) {
  const moi = await api(user, 'GET', '/api/moi');
  const id = moi.carnets[0].id;
  for (const title of titles) {
    await api(user, 'POST', `/api/carnets/${id}/recettes`, { title, category: 'Plat', seasons: [], meals: [], ingredients: [], steps: [] });
  }
  return id;
}

const plusSept = iso => {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + 7);
  return d.toISOString().slice(0, 10);
};

export const tests = [
  ['plusieurs semaines : ajout, recettes différentes, rechargement, validation, retrait', async ({ pageAs, api }) => {
    const user = 'semaines@x.fr';
    const id = await setup(api, user, ['Soupe', 'Gratin', 'Salade', 'Quiche', 'Risotto', 'Curry']);
    const page = await pageAs(user);
    await page.goto('/menus.html');
    const week = n => page.locator('.week').nth(n);
    await week(0).locator('.available', { hasText: 'recettes de ta base' }).waitFor();
    assert.equal(await page.locator('.week').count(), 1);
    assert.equal(await week(0).locator('.remove-week').isVisible(), false);

    // Semaine 1 : 1 midi + 1 soir.
    await week(0).locator('input[name=midi]').fill('1');
    await week(0).locator('input[name=soir]').fill('1');
    await week(0).locator('.generate').click();
    await week(0).locator('.slot').nth(1).waitFor();

    // Semaine 2 : reprend les réglages, sept jours plus tard.
    await page.click('#add-week');
    await week(1).locator('.available', { hasText: 'recettes de ta base' }).waitFor();
    assert.equal(await week(1).locator('.week-name').textContent(), 'Semaine 2');
    const start1 = await week(0).locator('input[name=week]').inputValue();
    assert.equal(await week(1).locator('input[name=week]').inputValue(), plusSept(start1));
    assert.equal(await week(1).locator('input[name=midi]').inputValue(), '1');
    assert.equal(await week(1).locator('input[name=soir]').inputValue(), '1');
    assert.equal(await week(0).locator('.remove-week').isVisible(), true);
    await week(1).locator('.generate').click();
    await week(1).locator('.slot').nth(1).waitFor();

    // Assez de recettes : la semaine 2 ne reprend pas celles de la semaine 1.
    const names1 = await week(0).locator('.slot .name').allTextContents();
    const names2 = await week(1).locator('.slot .name').allTextContents();
    assert.deepEqual(names2.filter(n => names1.includes(n)), []);

    await page.waitForTimeout(500);
    let draft = await api(user, 'GET', `/api/carnets/${id}/brouillon`);
    assert.equal(draft.data.weeks.length, 2);

    // Après rechargement, les deux semaines sont toujours là.
    await page.reload();
    await week(1).locator('.slot').nth(1).waitFor();
    assert.equal(await page.locator('.week').count(), 2);
    assert.deepEqual(await week(1).locator('.slot .name').allTextContents(), names2);

    // Valider la semaine 1 : elle part dans l'historique, la semaine 2 reste en cours.
    await week(0).locator('.validate').click();
    await week(0).locator('.notice-box', { hasText: 'Menu validé' }).waitFor();
    assert.equal(await week(0).locator('.params-panel').isVisible(), false);
    const menus = await api(user, 'GET', `/api/carnets/${id}/menus`);
    assert.equal(menus.length, 1);
    assert.equal(menus[0].weekStart, start1);
    await page.waitForTimeout(500);
    draft = await api(user, 'GET', `/api/carnets/${id}/brouillon`);
    assert.equal(draft.data.weeks.length, 1);
    assert.equal(draft.data.weeks[0].weekStart, plusSept(start1));

    // Ajouter puis retirer une semaine 3.
    await page.click('#add-week');
    await week(2).locator('.available', { hasText: 'recettes de ta base' }).waitFor();
    assert.equal(await week(2).locator('input[name=week]').inputValue(), plusSept(plusSept(start1)));
    await week(2).locator('.remove-week').click();
    assert.equal(await page.locator('.week').count(), 2);
    await page.waitForTimeout(500);
    draft = await api(user, 'GET', `/api/carnets/${id}/brouillon`);
    assert.equal(draft.data.weeks.length, 1);
    assert.deepEqual(page.errors, []);
  }],

  ['un brouillon de l\'ancien format (une seule semaine) est repris', async ({ pageAs, api }) => {
    const user = 'ancien-brouillon@x.fr';
    const id = await setup(api, user, ['Soupe', 'Gratin']);
    const recipes = await api(user, 'GET', `/api/carnets/${id}/recettes`);
    await api(user, 'PUT', `/api/carnets/${id}/brouillon`, {
      version: 0,
      data: { weekStart: '2027-01-04', season: 'Hiver', categories: ['Plat'], meals: ['soir'], items: recipes.map(r => ({ meal: 'soir', recipeId: r.id, servings: 3 })) }
    });
    const page = await pageAs(user);
    await page.goto('/menus.html');
    await page.locator('.week .slot').nth(1).waitFor();
    assert.equal(await page.locator('.week').count(), 1);
    assert.equal(await page.locator('input[name=week]').inputValue(), '2027-01-04');
    assert.equal(await page.locator('input[name=soir]').inputValue(), '2');
    assert.equal(await page.locator('input[name=servSoir]').inputValue(), '3');
    assert.equal(await page.locator('input[name=useMidi]').isChecked(), false);
    assert.deepEqual(page.errors, []);
  }]
];
