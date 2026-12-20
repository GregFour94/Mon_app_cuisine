import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const photo = path.join(here, 'photo-test.jpg');
const texte = path.join(here, 'recette-test.txt');

// Lecture par l'IA simulée : la photo devient une tarte complète (saison et repas compris).
async function fakeAi(page) {
  await page.route('**/api/lire-photo', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { ok: true } })
    : route.fulfill({ json: { modele: 'Haiku', recipe: { title: 'Tarte fine', category: 'Dessert', seasons: ['Automne'], allYear: false, meals: ['midi', 'soir'], servings: '6', prep: '20', cook: '30', ingredients: ['1 pâte feuilletée', '4 pommes'], steps: ['Étaler la pâte.', 'Cuire 30 min.'], notes: '' } } }));
}

export const tests = [
  ['importer une photo lue par l\'IA et un fichier texte, valider l\'une, rejeter l\'autre', async ({ pageAs, api }) => {
    const a = 'import-a@x.fr', b = 'import-b@x.fr';
    const carnet = await api(a, 'POST', '/api/carnets', { name: 'Cuisine' });
    const inv = await api(a, 'POST', `/api/carnets/${carnet.id}/invitations`, { email: b });
    await api(b, 'POST', `/api/invitations/${inv.id}/accepter`);
    const page = await pageAs(a);
    await fakeAi(page);
    page.on('dialog', d => d.accept());
    await page.goto('/catalogue.html');
    await page.locator('#carnet-select').waitFor();
    await Promise.all([page.waitForEvent('load'), page.locator('#carnet-select').selectOption(carnet.id)]);

    await page.goto('/importer.html');
    await page.click('[data-mode=fichier]');
    await page.locator('#file-reader .ok-dot').waitFor();
    await page.setInputFiles('#file-input', [photo, texte]);
    await page.waitForFunction(() => !document.querySelector('.found .reading') && document.querySelectorAll('.found li').length === 2);
    await Promise.all([page.waitForURL(/validation/), page.click('#file-send')]);

    await page.locator('.item').nth(1).waitFor();
    const pending = await api(b, 'GET', `/api/carnets/${carnet.id}/attente`);
    assert.deepEqual(pending.map(p => p.recipe.title).sort(), ['Tarte fine', 'Velouté de potiron']);
    const tarte = pending.find(p => p.recipe.title === 'Tarte fine');
    assert.match(tarte.note, /lue par l'IA \(Haiku\)/);
    assert.equal(tarte.hasImage, true);
    await page.waitForFunction(() => [...document.querySelectorAll('.item img.thumb')].some(i => i.complete && i.naturalWidth > 0));

    await page.locator('.item', { hasText: 'Tarte fine' }).click();
    await page.locator('.validate-bar .btn.primary:not([disabled])').click();
    await page.locator('#notice', { hasText: 'Tarte fine' }).waitFor();
    await page.locator('.item', { hasText: 'Velouté' }).click();
    await page.locator('.validate-bar .btn.danger').click();
    await page.locator('#empty:not([hidden])').waitFor();

    const recettes = await api(b, 'GET', `/api/carnets/${carnet.id}/recettes`);
    assert.deepEqual(recettes.map(r => [r.title, r.image, r.seasons.join('/')]), [['Tarte fine', true, 'Automne']]);
    assert.deepEqual(await api(b, 'GET', `/api/carnets/${carnet.id}/attente`), []);
    await page.goto('/catalogue.html');
    await page.locator('.card', { hasText: 'Tarte fine' }).waitFor();
    await page.waitForFunction(() => { const i = document.querySelector('.card-photo'); return i && i.complete && i.naturalWidth > 0; });
    assert.deepEqual(page.errors, []);
  }],

  ['la page À valider montre les recettes en attente des autres membres', async ({ pageAs, api }) => {
    const a = 'attente-a@x.fr', b = 'attente-b@x.fr';
    const carnet = await api(a, 'POST', '/api/carnets', { name: 'Partagé' });
    const inv = await api(a, 'POST', `/api/carnets/${carnet.id}/invitations`, { email: b });
    await api(b, 'POST', `/api/invitations/${inv.id}/accepter`);
    await api(a, 'POST', `/api/carnets/${carnet.id}/attente`, [{ origin: 'lien', recipe: { title: 'Pâtes au pesto', ingredients: [], steps: [], seasons: [], meals: [] } }]);
    const pb = await pageAs(b);
    await pb.goto('/catalogue.html');
    await pb.locator('#carnet-select').waitFor();
    await Promise.all([pb.waitForEvent('load'), pb.locator('#carnet-select').selectOption(carnet.id)]);
    await pb.goto('/validation.html');
    await pb.locator('.item', { hasText: 'Pâtes au pesto' }).waitFor();
    assert.deepEqual(pb.errors, []);
  }]
];
