// Corrections issues de la relecture finale (pages).
import assert from 'node:assert/strict';

export const tests = [
  ['changer plusieurs fois de suite une recette du menu n\'affiche pas de faux conflit', async ({ pageAs, api }) => {
    const user = 'rapide@x.fr';
    const moi = await api(user, 'GET', '/api/moi');
    const id = moi.carnets[0].id;
    for (const title of ['Soupe', 'Gratin', 'Salade', 'Quiche', 'Risotto']) {
      await api(user, 'POST', `/api/carnets/${id}/recettes`, { title, category: 'Plat', seasons: [], meals: [], ingredients: [], steps: [] });
    }
    const page = await pageAs(user);
    // Réseau lent : chaque enregistrement du brouillon met 500 ms, ils se chevauchent donc.
    await page.route('**/brouillon', async route => {
      if (route.request().method() === 'PUT') await new Promise(r => setTimeout(r, 500));
      await route.continue();
    });
    await page.goto('/menus.html');
    await page.locator('.available', { hasText: 'recettes de ta base' }).waitFor();
    await page.fill('input[name=midi]', '1');
    await page.fill('input[name=soir]', '1');
    await page.click('button[type=submit]');
    await page.locator('.slot').first().waitFor();
    for (let i = 0; i < 3; i++) await page.locator('.slot .btn', { hasText: 'Changer' }).first().click();
    await page.waitForTimeout(2000);
    assert.equal(await page.locator('#page-notice', { hasText: 'entre-temps' }).count(), 0);
    const shown = await page.locator('.slot .name').allTextContents();
    const recipes = await api(user, 'GET', `/api/carnets/${id}/recettes`);
    const draft = await api(user, 'GET', `/api/carnets/${id}/brouillon`);
    const saved = draft.data.weeks[0].items.map(it => recipes.find(r => r.id === it.recipeId).title);
    assert.deepEqual(saved, shown);
    assert.deepEqual(page.errors, []);
  }],

  ['si une photo n\'a pas pu être transférée, le bandeau ne propose pas d\'effacer le navigateur', async ({ pageAs }) => {
    const page = await pageAs('photo-ko@x.fr');
    await page.goto('/carnets.html');
    await page.locator('#carnets .carnet').first().waitFor();
    await page.evaluate(async () => {
      localStorage.setItem('mon-app-cuisine-recettes', JSON.stringify([{ id: 'ko-1', title: 'Clafoutis', ingredients: [], steps: [], image: true }]));
      const canvas = document.createElement('canvas');
      canvas.width = 20; canvas.height = 20;
      const dataUrl = canvas.toDataURL('image/jpeg');
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('mon-app-cuisine', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('photos');
        req.onsuccess = () => {
          const tx = req.result.transaction('photos', 'readwrite');
          tx.objectStore('photos').put(dataUrl, 'ko-1');
          tx.oncomplete = () => { req.result.close(); resolve(); };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
    });
    await page.route('**/photos/recettes/**', route => route.request().method() === 'PUT'
      ? route.fulfill({ status: 500, json: { error: 'Panne simulée.' } }) : route.continue());
    await page.goto('/catalogue.html');
    const banner = page.locator('#legacy-banner');
    await banner.locator('.legacy-transfer').click();
    await banner.locator('.notice', { hasText: 'photo' }).waitFor();
    assert.equal(await banner.locator('.legacy-clear:visible').count(), 0);
    assert.match(await banner.textContent(), /relance/i);
  }]
];
