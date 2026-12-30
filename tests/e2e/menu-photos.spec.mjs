// Petite photo d'aperçu à côté des recettes proposées dans les menus.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const photo = readFileSync(fileURLToPath(new URL('./photo-test.jpg', import.meta.url)));

export const tests = [
  ['menu : petite photo à côté des recettes qui en ont une, case vide sinon', async ({ pageAs, api }) => {
    const user = 'menu-photos@x.fr';
    const moi = await api(user, 'GET', '/api/moi');
    const id = moi.carnets[0].id;
    const avec = await api(user, 'POST', `/api/carnets/${id}/recettes`, { title: 'Gratin en photo', category: 'Plat', seasons: [], meals: ['soir'], ingredients: [], steps: [] });
    await api(user, 'POST', `/api/carnets/${id}/recettes`, { title: 'Soupe sans photo', category: 'Plat', seasons: [], meals: ['midi'], ingredients: [], steps: [] });
    const page = await pageAs(user);
    const put = await page.request.put(`/api/carnets/${id}/photos/recettes/${avec.id}`, { data: photo, headers: { 'content-type': 'image/jpeg' } });
    assert.equal(put.status(), 200);

    await page.goto('/menus.html');
    await page.locator('.available', { hasText: 'recettes de ta base' }).waitFor();
    await page.fill('input[name=midi]', '1');
    await page.fill('input[name=soir]', '1');
    await page.click('.generate');
    await page.locator('.slot').nth(1).waitFor();

    const slot = title => page.locator('.slot', { hasText: title });
    const img = slot('Gratin en photo').locator('.thumb img');
    await img.waitFor();
    await page.waitForFunction(el => el.complete && el.naturalWidth > 0, await img.elementHandle());
    const box = await slot('Gratin en photo').locator('.thumb').boundingBox();
    assert.ok(box.width <= 48 && box.height <= 48, `aperçu trop grand : ${box.width}×${box.height}`);
    assert.equal(await slot('Soupe sans photo').locator('.thumb').count(), 1);
    assert.equal(await slot('Soupe sans photo').locator('.thumb img').count(), 0);

    // Cliquer sur la photo ouvre la recette.
    await slot('Gratin en photo').locator('.thumb').click();
    await page.locator('#view[open]', { hasText: 'Gratin en photo' }).waitFor();
    assert.deepEqual(page.errors, []);
  }]
];
