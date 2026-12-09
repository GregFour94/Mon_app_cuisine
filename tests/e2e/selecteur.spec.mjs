import assert from 'node:assert/strict';

export const tests = [
  ['le sélecteur affiche le carnet courant, en change et s\'en souvient', async ({ pageAs, api }) => {
    const user = 'selecteur@x.fr';
    const page = await pageAs(user);
    await page.goto('/catalogue.html');
    const select = page.locator('#carnet-select');
    await select.waitFor();
    assert.equal(await select.locator('option:checked').textContent(), 'Mon carnet');
    const maison = await api(user, 'POST', '/api/carnets', { name: 'Maison' });
    await page.reload();
    await select.waitFor();
    await Promise.all([page.waitForEvent('load'), select.selectOption(maison.id)]);
    await page.locator('#carnet-select').waitFor();
    assert.equal(await page.locator('#carnet-select option:checked').textContent(), 'Maison');
    await page.reload();
    await page.locator('#carnet-select').waitFor();
    assert.equal(await page.locator('#carnet-select option:checked').textContent(), 'Maison');
  }]
];
