import assert from 'node:assert/strict';

const openCarnets = async page => {
  await page.goto('/carnets.html');
  await page.locator('#carnets .carnet').first().waitFor();
};

export const tests = [
  ['créer, renommer, inviter ; l\'invité accepte ou refuse', async ({ pageAs, api }) => {
    const a = 'gestion-a@x.fr', b = 'gestion-b@x.fr';
    const pa = await pageAs(a);
    await openCarnets(pa);
    await pa.fill('#new-name', 'Maison');
    await pa.click('#new-create');
    const maison = pa.locator('.carnet', { hasText: 'Maison' });
    await maison.waitFor();
    await maison.locator('.rename').click();
    await maison.locator('input.rename-input').fill('Maison Dupont');
    await maison.locator('.rename-save').click();
    await pa.locator('.carnet', { hasText: 'Maison Dupont' }).waitFor();
    const dupont = pa.locator('.carnet', { hasText: 'Maison Dupont' });
    await dupont.locator('input.invite-email').fill(b);
    await dupont.locator('.invite-send').click();
    await dupont.locator('.notice', { hasText: 'Cloudflare Access' }).waitFor();

    const other = await api(a, 'POST', '/api/carnets', { name: 'Autre' });
    await api(a, 'POST', `/api/carnets/${other.id}/invitations`, { email: b });

    const pb = await pageAs(b);
    await openCarnets(pb);
    const inv = pb.locator('.invitation', { hasText: 'Maison Dupont' });
    await inv.waitFor();
    await inv.locator('.accept').click();
    await pb.locator('#carnets .carnet', { hasText: 'Maison Dupont' }).waitFor();
    await pb.locator('.invitation', { hasText: 'Autre' }).locator('.refuse').click();
    await pb.waitForFunction(() => !document.querySelector('.invitation'));
    const options = await pb.locator('#carnet-select option').allTextContents();
    assert.ok(options.includes('Maison Dupont'));
    assert.ok(!options.includes('Autre'));
    assert.deepEqual([...pa.errors, ...pb.errors], []);
  }],

  ['quitter un carnet partagé ; quitter un carnet où l\'on est seul demande confirmation', async ({ pageAs, api }) => {
    const a = 'quitter-a@x.fr', b = 'quitter-b@x.fr';
    const duo = await api(a, 'POST', '/api/carnets', { name: 'Duo' });
    const inv = await api(a, 'POST', `/api/carnets/${duo.id}/invitations`, { email: b });
    await api(b, 'POST', `/api/invitations/${inv.id}/accepter`);
    const solo = await api(a, 'POST', '/api/carnets', { name: 'Solo' });
    const pa = await pageAs(a);
    await openCarnets(pa);
    await pa.locator('.carnet', { hasText: 'Duo' }).locator('.leave').click();
    await pa.locator('.carnet', { hasText: 'Duo' }).locator('.leave-confirm').click();
    await pa.waitForFunction(() => ![...document.querySelectorAll('#carnets .carnet h3')].some(h => h.textContent === 'Duo'));
    const moiB = await api(b, 'GET', '/api/moi');
    assert.ok(moiB.carnets.some(c => c.id === duo.id));
    const soloCard = pa.locator('.carnet', { hasText: 'Solo' });
    await soloCard.locator('.leave').click();
    await soloCard.locator('.leave-warning', { hasText: 'supprimé' }).waitFor();
    await soloCard.locator('.leave-confirm').click();
    await pa.waitForFunction(() => ![...document.querySelectorAll('#carnets .carnet h3')].some(h => h.textContent === 'Solo'));
    const moiA = await api(a, 'GET', '/api/moi');
    assert.ok(!moiA.carnets.some(c => c.id === solo.id));
    assert.deepEqual(pa.errors, []);
  }],

  ['transférer les données de ce navigateur, sans doublon, puis les effacer', async ({ pageAs, api }) => {
    const a = 'transfert-a@x.fr';
    const page = await pageAs(a);
    await page.goto('/carnets.html');
    await page.locator('#carnets .carnet').first().waitFor();
    // Données d'avant le passage au serveur : 2 recettes (dont 1 avec photo dans IndexedDB) et 1 menu.
    await page.evaluate(async () => {
      localStorage.setItem('mon-app-cuisine-recettes', JSON.stringify([
        { id: 'loc-1', title: 'Crêpes', ingredients: ['250 g de farine'], steps: [], image: true },
        { id: 'loc-2', title: 'Soupe', ingredients: [], steps: [] }
      ]));
      localStorage.setItem('mon-app-cuisine-historique', JSON.stringify([{ id: 'menu-1', weekStart: '2026-11-02', items: [] }]));
      const canvas = document.createElement('canvas');
      canvas.width = 40; canvas.height = 30;
      canvas.getContext('2d').fillRect(0, 0, 40, 30);
      const dataUrl = canvas.toDataURL('image/jpeg');
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('mon-app-cuisine', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('photos');
        req.onsuccess = () => {
          const tx = req.result.transaction('photos', 'readwrite');
          tx.objectStore('photos').put(dataUrl, 'loc-1');
          tx.oncomplete = () => { req.result.close(); resolve(); };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
    });
    await page.goto('/catalogue.html');
    const banner = page.locator('#legacy-banner');
    await banner.waitFor();
    assert.match(await banner.textContent(), /Transférer/);
    await banner.locator('.legacy-transfer').click();
    await banner.locator('.notice', { hasText: '2 recettes, 1 menu transférés' }).waitFor();
    await page.reload();
    await page.locator('.card', { hasText: 'Crêpes' }).waitFor();
    await page.waitForFunction(() => { const i = document.querySelector('.card-photo'); return i && i.complete && i.naturalWidth > 0; });
    const again = page.locator('#legacy-banner');
    await again.locator('.legacy-transfer').click();
    await again.locator('.notice', { hasText: '0 recette, 0 menu transférés' }).waitFor();
    const moi = await api(a, 'GET', '/api/moi');
    const recettes = await api(a, 'GET', `/api/carnets/${moi.carnets[0].id}/recettes`);
    assert.equal(recettes.length, 2);
    await again.locator('.legacy-clear').click();
    await page.waitForFunction(() => !document.getElementById('legacy-banner'));
    const left = await page.evaluate(() => localStorage.getItem('mon-app-cuisine-recettes'));
    assert.equal(left, null);
    await page.reload();
    await page.locator('.card', { hasText: 'Crêpes' }).waitFor();
    assert.equal(await page.locator('#legacy-banner').count(), 0);
    assert.deepEqual(page.errors, []);
  }]
];
