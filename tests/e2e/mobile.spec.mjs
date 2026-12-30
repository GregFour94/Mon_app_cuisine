import assert from 'node:assert/strict';

const pages = ['index', 'recettes', 'importer', 'validation', 'menus', 'courses', 'catalogue', 'historique', 'carnets'];

export const tests = [
  ['toutes les pages tiennent sur un téléphone (390 px), sans défilement horizontal', async ({ pageAs, api }) => {
    const user = 'mobile@x.fr';
    const moi = await api(user, 'GET', '/api/moi');
    await api(user, 'POST', `/api/carnets/${moi.carnets[0].id}/recettes`, { title: 'Une recette au nom assez long pour tester', ingredients: [], steps: [] });
    const page = await pageAs(user, { width: 390, height: 844 });
    for (const name of pages) {
      await page.goto(`/${name}.html`);
      if (name !== 'index') await page.locator('#carnet-select').waitFor();
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${name}.html déborde de ${overflow} px`);
    }
    assert.deepEqual(page.errors, []);
  }]
];
