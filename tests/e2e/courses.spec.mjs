// Liste de courses des menus validés : quantités additionnées, articles cochés, copie.
import assert from 'node:assert/strict';

const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function thisMonday() {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

export const tests = [
  ['liste de courses : menus de la semaine cochés, quantités additionnées, coches gardées, copie', async ({ pageAs, api }) => {
    const user = 'courses@x.fr';
    const id = (await api(user, 'GET', '/api/moi')).carnets[0].id;
    const add = (title, servings, ingredients) => api(user, 'POST', `/api/carnets/${id}/recettes`, { title, category: 'Plat', servings, ingredients, steps: [] });
    const gratin = await add('Gratin', '4', ['1 kg de pommes de terre', '50 cl de crème fraîche', '2 oignons']);
    const soupe = await add('Soupe', '2', ['300 g de pommes de terre, épluchées', '1 oignon émincé', 'sel']);
    const vieux = await add('Vieille tarte', '4', ['1 pâte brisée']);
    const monday = thisMonday();
    const next = new Date(monday); next.setDate(next.getDate() + 7);
    const old = new Date(monday); old.setDate(old.getDate() - 70);
    const menu = (weekStart, items) => api(user, 'POST', `/api/carnets/${id}/menus`, { weekStart, season: 'Hiver', items });
    await menu(iso(monday), [{ meal: 'soir', recipeId: gratin.id, title: 'Gratin', servings: 2 }]);
    await menu(iso(next), [{ meal: 'midi', recipeId: soupe.id, title: 'Soupe', servings: 2 }]);
    await menu(iso(old), [{ meal: 'midi', recipeId: vieux.id, title: 'Vieille tarte', servings: 4 }]);

    const page = await pageAs(user);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/courses.html');
    await page.locator('#list li').first().waitFor();
    // Cette semaine et la suivante sont cochées, pas l'ancienne.
    const boxes = page.locator('#weeks input');
    assert.equal(await boxes.count(), 3);
    assert.deepEqual(await Promise.all([0, 1, 2].map(i => boxes.nth(i).isChecked())), [true, true, false]);

    const line = name => page.locator('#list li', { hasText: name });
    const qty = async name => (await line(name).locator('.qty').textContent()).trim();
    // Gratin pour 4 compté pour 2 portions : 500 g + 300 g de la soupe.
    assert.equal(await qty('Pommes de terre'), '800 g');
    assert.match(await line('Pommes de terre').locator('.from').textContent(), /Gratin, Soupe/);
    assert.equal(await qty('Crème fraîche'), '250 ml');
    assert.equal(await qty('Oignon'), '2');
    assert.equal(await qty('Sel'), '');
    assert.equal(await line('Pâte brisée').count(), 0);
    assert.equal(await page.locator('#list li').count(), 4);

    // Cocher un article : il reste coché après rechargement.
    await line('Sel').locator('input').check();
    await page.locator('#count', { hasText: '3 à acheter' }).waitFor();
    await page.reload();
    await page.locator('#list li').first().waitFor();
    assert.equal(await line('Sel').locator('input').isChecked(), true);

    // Copier : seulement ce qui reste à acheter.
    await page.click('#copy');
    await page.locator('#copy', { hasText: 'Copiée' }).waitFor();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(text, ['- 250 ml Crème fraîche', '- 2 Oignons', '- 800 g Pommes de terre'].join('\n'));

    // Ajouter l'ancien menu ajoute ses ingrédients ; décocher les autres les retire.
    await boxes.nth(2).check();
    await line('Pâte brisée').waitFor();
    await boxes.nth(0).uncheck();
    await boxes.nth(1).uncheck();
    assert.equal(await page.locator('#list li').count(), 1);
    assert.equal(await qty('Pâte brisée'), '1');
    assert.deepEqual(page.errors, []);
  }],

  ['liste de courses : sans menu validé, un lien vers les menus', async ({ pageAs }) => {
    const page = await pageAs('courses-vide@x.fr');
    await page.goto('/courses.html');
    await page.locator('#weeks .empty a[href="menus.html"]').waitFor();
    assert.equal(await page.locator('#list-section').isVisible(), false);
    assert.deepEqual(page.errors, []);
  }]
];
