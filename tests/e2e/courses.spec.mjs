// Liste de courses des menus validés : quantités additionnées, rangement par commerce,
// articles cochés, mise à jour, semaines passées repliées, copie.
import assert from 'node:assert/strict';

const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function weekFrom(offset) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * offset);
  return iso(d);
}

export const tests = [
  ['liste de courses : semaines à venir cochées, quantités additionnées, par commerce, coches gardées, copie', async ({ pageAs, api }) => {
    const user = 'courses@x.fr';
    const id = (await api(user, 'GET', '/api/moi')).carnets[0].id;
    const add = (title, servings, ingredients) => api(user, 'POST', `/api/carnets/${id}/recettes`, { title, category: 'Plat', servings, ingredients, steps: [] });
    const gratin = await add('Gratin', '4', ['1 kg de pommes de terre', '50 cl de crème fraîche', '2 oignons', '200 g de lardons', '10 cl d\'eau', '1 c. à soupe d\'huile', 'sel et poivre']);
    const soupe = await add('Soupe', '2', ['300 g de pommes de terre, épluchées', '1 oignon émincé', 'persil']);
    const vieux = await add('Vieille tarte', '4', ['1 pâte brisée']);
    const menu = (weekStart, items) => api(user, 'POST', `/api/carnets/${id}/menus`, { weekStart, season: 'Hiver', items });
    await menu(weekFrom(0), [{ meal: 'soir', recipeId: gratin.id, title: 'Gratin', servings: 2 }]);
    await menu(weekFrom(1), [{ meal: 'midi', recipeId: soupe.id, title: 'Soupe', servings: 2 }]);
    await menu(weekFrom(-10), [{ meal: 'midi', recipeId: vieux.id, title: 'Vieille tarte', servings: 4 }]);

    const page = await pageAs(user);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/courses.html');
    await page.locator('#list li').first().waitFor();
    // Cette semaine et la suivante en haut, cochées ; l'ancienne repliée, pas cochée.
    assert.equal(await page.locator('#weeks input').count(), 2);
    assert.deepEqual(await page.locator('#weeks input').evaluateAll(b => b.map(x => x.checked)), [true, true]);
    assert.equal(await page.locator('#past-title').textContent(), 'Semaines passées (1)');
    assert.equal(await page.locator('#past').getAttribute('open'), null);

    const line = name => page.locator('#list li', { hasText: name });
    const qty = async name => (await line(name).locator('.qty').textContent()).trim();
    assert.equal(await qty('Pommes de terre'), '800 g');
    assert.match(await line('Pommes de terre').locator('.from').textContent(), /Gratin, Soupe/);
    assert.equal(await qty('Crème fraîche'), '250 ml');
    assert.equal(await qty('Oignon'), '2');
    assert.equal(await qty('Persil'), '');
    assert.equal(await line('Pâte brisée').count(), 0);
    // Rangés par commerce, dans l'ordre du parcours.
    assert.deepEqual(await page.locator('.shop-section').evaluateAll(s => s.map(x => x.dataset.shop)), ['Boucher / charcutier', 'Légumes', 'Herbes', 'Supermarché']);
    assert.equal(await page.locator('[data-shop="Légumes"] li').count(), 2);
    // L'eau et l'huile ne sont pas dans la liste.
    assert.equal(await page.locator('#skipped').textContent(), 'Pas dans la liste, tu en as toujours : eau, huile, sel et poivre.');

    // Cocher un article : il reste coché après rechargement.
    await line('Persil').locator('input').check();
    await page.locator('#count', { hasText: '4 à acheter' }).waitFor();
    await page.reload();
    await page.locator('#list li').first().waitFor();
    assert.equal(await line('Persil').locator('input').isChecked(), true);

    // Déplacer les lardons au supermarché : gardé après rechargement.
    await line('Lardons').locator('.move').click();
    await page.locator('#move-choices button', { hasText: 'Supermarché' }).click();
    await page.locator('[data-shop="Supermarché"] li', { hasText: 'Lardons' }).waitFor();
    assert.equal(await page.locator('[data-shop="Boucher / charcutier"]').count(), 0);
    await page.reload();
    await page.locator('[data-shop="Supermarché"] li', { hasText: 'Lardons' }).waitFor();

    // Copier : seulement ce qui reste à acheter, rangé par commerce.
    await page.click('#copy');
    await page.locator('#copy', { hasText: 'Copiée' }).waitFor();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(text, ['Légumes', '- 2 Oignons', '- 800 g Pommes de terre', '', 'Supermarché', '- 250 ml Crème fraîche', '- 100 g Lardons'].join('\n'));

    // Une recette modifiée ailleurs : « Mettre à jour la liste » reprend ses nouveaux ingrédients.
    await api(user, 'PUT', `/api/carnets/${id}/recettes/${gratin.id}`, { ...gratin, ingredients: ['1 kg de pommes de terre', '50 cl de crème fraîche', '2 oignons', '200 g de lardons', '100 g de gruyère'] });
    await page.click('#refresh');
    await line('Gruyère').waitFor();
    assert.equal(await qty('Gruyère'), '50 g');
    assert.equal(await line('Persil').locator('input').isChecked(), true);

    // Ajouter l'ancien menu ajoute ses ingrédients ; décocher les autres les retire.
    await page.click('#past-title');
    await page.locator('#past-weeks input').check();
    await line('Pâte brisée').waitFor();
    await page.locator('#weeks input').nth(0).uncheck();
    await page.locator('#weeks input').nth(1).uncheck();
    assert.equal(await page.locator('#list li').count(), 1);
    assert.equal(await qty('Pâte brisée'), '1');
    assert.deepEqual(page.errors, []);
  }],

  ['liste de courses : les semaines passées sont repliées, 8 par 8', async ({ pageAs, api }) => {
    const user = 'courses-passees@x.fr';
    const id = (await api(user, 'GET', '/api/moi')).carnets[0].id;
    const r = await api(user, 'POST', `/api/carnets/${id}/recettes`, { title: 'Soupe', servings: '2', ingredients: ['1 poireau'], steps: [] });
    for (let k = 1; k <= 10; k++) {
      await api(user, 'POST', `/api/carnets/${id}/menus`, { weekStart: weekFrom(-k), season: 'Hiver', items: [{ meal: 'midi', recipeId: r.id, title: 'Soupe', servings: 2 }] });
    }
    const page = await pageAs(user);
    await page.goto('/courses.html');
    // Pas de semaine à venir : la plus récente est cochée, et la partie repliée s'ouvre pour la montrer.
    await page.locator('#list li').first().waitFor();
    assert.equal(await page.locator('#weeks input').count(), 0);
    assert.equal(await page.locator('#past-title').textContent(), 'Semaines passées (10)');
    assert.equal(await page.locator('#past').getAttribute('open'), '');
    assert.equal(await page.locator('#past-weeks input').count(), 8);
    assert.equal(await page.locator('#past-weeks input').first().isChecked(), true);
    await page.click('#past-more');
    assert.equal(await page.locator('#past-weeks input').count(), 10);
    assert.equal(await page.locator('#past-more').isVisible(), false);
    assert.deepEqual(page.errors, []);
  }],

  ['liste de courses : sans menu validé, un lien vers les menus', async ({ pageAs }) => {
    const page = await pageAs('courses-vide@x.fr');
    await page.goto('/courses.html');
    await page.locator('#weeks .empty a[href="menus.html"]').waitFor();
    assert.equal(await page.locator('#list-section').isVisible(), false);
    assert.equal(await page.locator('#past').isVisible(), false);
    assert.deepEqual(page.errors, []);
  }]
];
