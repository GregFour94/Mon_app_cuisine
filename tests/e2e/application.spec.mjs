// Application installable : fiche d'identité (manifest), icônes, service worker,
// et encart « Installer l'application » de l'accueil selon le téléphone.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

async function phone(pageAs, baseURL, userAgent) {
  const page = await pageAs('appli@x.fr');
  const context = await page.context().browser().newContext({
    baseURL, userAgent, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    extraHTTPHeaders: { 'x-dev-user': 'appli@x.fr' }
  });
  const p = await context.newPage();
  p.errors = [];
  p.on('pageerror', e => p.errors.push(e.message));
  return p;
}

export const tests = [
  ['application : fiche d\'identité, icônes et service worker sur toutes les pages', async ({ pageAs, baseURL }) => {
    const res = await fetch(baseURL + '/manifest.webmanifest');
    assert.equal(res.status, 200);
    const manifest = await res.json();
    assert.equal(manifest.name, 'Mon App Cuisine');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, '/');
    const sizes = manifest.icons.map(i => i.sizes + ' ' + i.purpose);
    assert.ok(sizes.includes('192x192 any') && sizes.includes('512x512 any') && sizes.includes('512x512 maskable'));
    for (const src of [...manifest.icons.map(i => i.src), '/icons/apple-touch-icon.png', '/icons/icon.svg', '/sw.js', '/app.js']) {
      assert.equal((await fetch(baseURL + src)).status, 200, src);
    }
    for (const url of manifest.shortcuts.map(s => s.url)) assert.equal((await fetch(baseURL + url)).status < 400, true, url);

    // Chaque page annonce l'application et enregistre le service worker.
    const page = await pageAs('appli@x.fr');
    const pages = readdirSync('.').filter(f => f.endsWith('.html'));
    assert.ok(pages.length >= 9);
    for (const f of pages) {
      await page.goto('/' + f);
      const head = await page.evaluate(() => ({
        manifest: document.querySelector('link[rel="manifest"]')?.getAttribute('crossorigin'),
        apple: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href'),
        theme: document.querySelector('meta[name="theme-color"]')?.content
      }));
      assert.deepEqual(head, { manifest: 'use-credentials', apple: 'icons/apple-touch-icon.png', theme: '#1f5bff' }, f);
    }
    await page.goto('/index.html');
    // Chrome lui-même juge le site installable (mêmes critères que sur Android).
    const cdp = await page.context().newCDPSession(page);
    const check = await cdp.send('Page.getInstallabilityErrors');
    assert.deepEqual(check.installabilityErrors, []);
    const scope = await page.evaluate(() => navigator.serviceWorker.ready.then(r => new URL(r.scope).pathname));
    assert.equal(scope, '/');
    assert.deepEqual(page.errors, []);
  }],

  ['application : encart d\'installation sur iPhone, Android et ordinateur', async ({ pageAs, baseURL }) => {
    // Ordinateur sans proposition du navigateur : pas d'encart.
    const desk = await pageAs('appli@x.fr');
    await desk.goto('/index.html');
    assert.equal(await desk.locator('#install').isVisible(), false);

    // iPhone : les deux gestes dans Safari.
    const ios = await phone(pageAs, baseURL, IPHONE);
    await ios.goto('/index.html');
    await ios.locator('#install [data-install="apple"]').waitFor();
    assert.match(await ios.locator('#install').textContent(), /Sur l'écran d'accueil/);
    assert.equal(await ios.locator('#install [data-install="android"]').isVisible(), false);

    // Android : le chemin par le menu, puis le bouton quand Chrome propose l'installation.
    const droid = await phone(pageAs, baseURL, ANDROID);
    await droid.goto('/index.html');
    await droid.locator('#install [data-install="android"]').waitFor();
    await droid.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = async () => { window.asked = true; };
      e.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(e);
    });
    await droid.locator('#install-button').click();
    assert.equal(await droid.evaluate(() => window.asked), true);
    await droid.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await droid.locator('#install [data-install="done"]').waitFor();

    // Déjà ouverte comme application : pas d'encart.
    await ios.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    await ios.reload();
    await ios.waitForLoadState('load');
    assert.equal(await ios.locator('#install').isVisible(), false);
    assert.deepEqual([...desk.errors, ...ios.errors, ...droid.errors], []);
  }],

  ['application : la version de test a son nom, son icône orange et un bandeau', async ({ pageAs, baseURL }) => {
    // En production (wrangler dev local) : pas de bandeau.
    const prod = await pageAs('appli@x.fr');
    await prod.goto('/courses.html');
    await prod.waitForLoadState('load');
    assert.equal(await prod.locator('.version-test').count(), 0);

    // Prévisualisation : la fiche servie par le Worker porte « variante: test » (voir tests/variante.test.mjs).
    const page = await phone(pageAs, baseURL, IPHONE);
    await page.context().route('**/manifest.webmanifest', async route => {
      const res = await route.fetch();
      const data = await res.json();
      await route.fulfill({ response: res, json: { ...data, short_name: 'Cuisine TEST', theme_color: '#e8590c', variante: 'test' } });
    });
    for (const f of ['index.html', 'courses.html']) {
      await page.goto('/' + f);
      await page.locator('.version-test', { hasText: 'Version de test' }).waitFor();
    }
    const head = await page.evaluate(() => ({
      title: document.querySelector('meta[name="apple-mobile-web-app-title"]').content,
      icon: document.querySelector('link[rel="apple-touch-icon"]').getAttribute('href'),
      tab: document.title
    }));
    assert.deepEqual(head, { title: 'Cuisine TEST', icon: 'icons/test/apple-touch-icon.png', tab: '[TEST] Liste de courses – Mon App Cuisine' });
    assert.equal((await fetch(baseURL + '/icons/test/apple-touch-icon.png')).status, 200);
    assert.deepEqual([...prod.errors, ...page.errors], []);
  }]
];
