// Partage depuis une autre application (« Partager › Ma Cuisine ») : lien, texte, photo,
// avec le service worker (cas normal) ou sans (application tout juste installée).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const PNG = readFileSync('icons/icon-192.png').toString('base64');
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

// Ce qu'envoie Android quand on choisit « Ma Cuisine » dans Partager (voir share_target du manifest).
async function share(page, { title, text, url, file }) {
  await page.evaluate(({ title, text, url, file, png }) => {
    const form = document.createElement('form');
    Object.assign(form, { method: 'post', enctype: 'multipart/form-data', action: '/partage' });
    for (const [name, value] of Object.entries({ title, text, url })) {
      if (value == null) continue;
      // Une zone de texte, pour garder les retours à la ligne comme Android.
      const field = document.createElement('textarea');
      Object.assign(field, { name, value });
      form.append(field);
    }
    if (file) {
      const input = Object.assign(document.createElement('input'), { type: 'file', name: 'fichiers' });
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], file, { type: 'image/png' }));
      input.files = dt.files;
      form.append(input);
    }
    document.body.append(form);
    form.submit();
  }, { title, text, url, file, png: PNG });
}

async function appPage(pageAs, baseURL, user, options = {}) {
  const first = await pageAs(user);
  const context = await first.context().browser().newContext({
    baseURL, userAgent: ANDROID, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    extraHTTPHeaders: { 'x-dev-user': user }, ...options
  });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('dialog', d => d.dismiss());
  await page.goto('/index.html');
  if (options.serviceWorkers !== 'block') await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 });
  return page;
}

const pending = async (api, user) => {
  const id = (await api(user, 'GET', '/api/moi')).carnets[0].id;
  return api(user, 'GET', `/api/carnets/${id}/attente`);
};

export const tests = [
  ['partage : la fiche de l\'application déclare recevoir liens, textes et photos', async ({ baseURL }) => {
    const manifest = await (await fetch(baseURL + '/app.webmanifest')).json();
    assert.equal(manifest.share_target.action, '/partage');
    assert.equal(manifest.share_target.method, 'POST');
    assert.equal(manifest.share_target.enctype, 'multipart/form-data');
    assert.deepEqual(Object.keys(manifest.share_target.params).sort(), ['files', 'text', 'title', 'url']);
    assert.ok(manifest.share_target.params.files[0].accept.includes('image/*'));
    assert.ok(manifest.shortcuts.some(s => s.url === '/importer.html?photo=1'));
  }],

  ['partage : un lien d\'un site, puis un texte Instagram, arrivent à la validation', async ({ pageAs, api, baseURL }) => {
    const user = 'partage-lien@x.fr';
    const page = await appPage(pageAs, baseURL, user);
    await share(page, { title: 'Tarte tatin', url: 'https://www.marmiton.org/recettes/recette_tarte-tatin_12345.aspx' });
    await page.waitForURL(/validation(\.html)?$/, { timeout: 60000 });
    await page.goto('/index.html');
    await share(page, { text: 'Regarde cette recette 😋 https://www.instagram.com/reel/C8abc123/?igsh=xyz' });
    await page.waitForURL(/validation(\.html)?$/, { timeout: 60000 });
    const sources = (await pending(api, user)).map(p => p.recipe.source).sort();
    assert.deepEqual(sources, ['https://www.instagram.com/reel/C8abc123/?igsh=xyz', 'https://www.marmiton.org/recettes/recette_tarte-tatin_12345.aspx']);
    assert.deepEqual(page.errors, []);
  }],

  ['partage : une photo, puis le texte d\'une recette, arrivent dans l\'import de fichiers', async ({ pageAs, api, baseURL }) => {
    const user = 'partage-photo@x.fr';
    const page = await appPage(pageAs, baseURL, user);
    await share(page, { file: 'tarte-aux-pommes.png' });
    await page.waitForURL(/importer(\.html)?$/);
    await page.locator('#share-notice', { hasText: '1 fichier reçu par le partage' }).waitFor();
    await page.locator('#file-list li', { hasText: 'tarte aux pommes' }).waitFor();
    assert.equal(await page.locator('#file-list li img.thumb').count(), 1);
    // Recharger ne reprend pas le partage une deuxième fois.
    await page.reload();
    await page.waitForLoadState('load');
    assert.equal(await page.locator('#file-list li').count(), 0);

    await share(page, { title: 'Crêpes', text: 'Ingrédients\n250 g de farine\n4 œufs\n50 cl de lait\nPréparation\nMélanger.\nCuire.' });
    await page.waitForURL(/importer(\.html)?$/);
    await page.locator('#share-notice', { hasText: 'Texte reçu' }).waitFor();
    await page.locator('#file-list li', { hasText: '3 ingrédients' }).waitFor();
    await page.click('#file-send');
    await page.waitForURL(/validation(\.html)?$/);
    assert.equal((await pending(api, user)).length, 1);
    assert.deepEqual(page.errors, []);
  }],

  ['partage : sans service worker, le lien passe quand même et une photo perdue est signalée', async ({ pageAs, api, baseURL }) => {
    const user = 'partage-sans-sw@x.fr';
    const page = await appPage(pageAs, baseURL, user, { serviceWorkers: 'block' });
    await share(page, { file: 'photo.png' });
    await page.locator('#share-notice', { hasText: 'n\'a pas pu être reçue' }).waitFor();
    await share(page, { url: 'https://www.marmiton.org/recettes/recette_quiche_1.aspx' });
    await page.waitForURL(/validation(\.html)?$/, { timeout: 60000 });
    assert.deepEqual((await pending(api, user)).map(p => p.recipe.source), ['https://www.marmiton.org/recettes/recette_quiche_1.aspx']);
    assert.deepEqual(page.errors, []);
  }],

  ['partage : bouton « Prendre en photo » sur téléphone, et raccourci « Photo d\'une recette »', async ({ pageAs, baseURL }) => {
    const desk = await pageAs('photo@x.fr');
    await desk.goto('/importer.html');
    await desk.waitForLoadState('load');
    assert.equal(await desk.locator('#camera').isVisible(), false);
    const page = await appPage(pageAs, baseURL, 'photo@x.fr');
    await page.goto('/importer.html?photo=1');
    await page.locator('#panel-fichier').waitFor();
    await page.locator('#camera', { hasText: 'Prendre en photo' }).waitFor();
    assert.equal(await page.locator('#camera-input').getAttribute('capture'), 'environment');
    // La photo prise est lue comme un fichier déposé.
    const chooser = page.waitForEvent('filechooser');
    await page.click('#camera');
    await (await chooser).setFiles({ name: 'fiche.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
    await page.locator('#file-list li', { hasText: 'fiche' }).waitFor();
    assert.deepEqual([...desk.errors, ...page.errors], []);
  }]
];
