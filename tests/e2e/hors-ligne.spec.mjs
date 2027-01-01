// Application sans réseau : pages, recettes, menus et liste de courses restent lisibles grâce aux
// copies gardées par le service worker ; les modifications demandent le réseau.
import assert from 'node:assert/strict';

const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function thisMonday() {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return iso(d);
}

const swReady = page => page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 });

export const tests = [
  ['hors ligne : liste de courses, recettes et pages restent lisibles, les modifications attendent le réseau', async ({ pageAs, api }) => {
    const user = 'hors-ligne@x.fr';
    const id = (await api(user, 'GET', '/api/moi')).carnets[0].id;
    const soupe = await api(user, 'POST', `/api/carnets/${id}/recettes`, { title: 'Soupe de poireaux', category: 'Plat', servings: '2', ingredients: ['3 poireaux', '1 oignon'], steps: ['Cuire.'] });
    await api(user, 'POST', `/api/carnets/${id}/menus`, { weekStart: thisMonday(), season: 'Hiver', items: [{ meal: 'soir', recipeId: soupe.id, title: soupe.title, servings: 2 }] });

    // Première visite en ligne : le service worker s'installe et garde les pages.
    const page = await pageAs(user);
    await page.goto('/index.html');
    await swReady(page);
    // Une page ouverte dans l'application garde en arrière-plan recettes et menus, sans ouvrir la liste de courses.
    await page.goto('/historique.html');
    await page.waitForFunction(async () => (await (await caches.open('donnees')).keys()).some(k => /\/recettes$/.test(k.url)) &&
      (await (await caches.open('donnees')).keys()).some(k => /\/menus$/.test(k.url)), null, { timeout: 15000 });

    // Plus de réseau.
    await page.context().setOffline(true);
    await page.goto('/courses.html');
    await page.locator('#list li .what > span', { hasText: /^Poireaux$/ }).waitFor();
    await page.locator('.hors-ligne', { hasText: 'Hors connexion · données du' }).waitFor();
    // Cocher reste possible sans réseau.
    await page.locator('#list li', { has: page.locator('.what > span', { hasText: /^Oignon$/ }) }).locator('input').check();
    await page.locator('#count', { hasText: '1 à acheter' }).waitFor();

    await page.goto('/catalogue.html');
    await page.getByText('Soupe de poireaux').first().waitFor();

    // Modifier une recette sans réseau : un message clair, rien n'est perdu sans prévenir.
    await page.goto('/recettes.html?id=' + soupe.id);
    await page.locator('#form [name="title"]').fill('Soupe de poireaux maison');
    await page.click('#submit');
    await page.locator('#notice', { hasText: 'Pas de réseau : rien n\'a été enregistré' }).waitFor();

    // Une adresse jamais ouverte : une page « Pas de réseau » plutôt qu'une erreur du navigateur.
    const res = await page.goto('/page-inconnue');
    assert.equal(res.status(), 503);
    await page.getByRole('heading', { name: 'Pas de réseau' }).waitFor();

    // Le réseau revient : le bandeau propose de recharger.
    await page.goto('/courses.html');
    await page.locator('.hors-ligne').waitFor();
    await page.context().setOffline(false);
    await page.locator('.hors-ligne', { hasText: 'Le réseau est revenu' }).waitFor();
    await page.locator('.hors-ligne button', { hasText: 'Recharger' }).click();
    await page.locator('#list li .what > span', { hasText: /^Poireaux$/ }).waitFor();
    assert.equal(await page.locator('.hors-ligne').count(), 0);
    assert.deepEqual(page.errors, []);
  }],

  ['hors ligne : une autre personne connectée sur le même appareil ne voit pas les données de la précédente', async ({ pageAs, api }) => {
    const first = 'appareil-1@x.fr';
    const id = (await api(first, 'GET', '/api/moi')).carnets[0].id;
    await api(first, 'POST', `/api/carnets/${id}/recettes`, { title: 'Recette secrète', category: 'Plat', servings: '2', ingredients: [], steps: [] });
    const page = await pageAs(first);
    await page.goto('/index.html');
    await swReady(page);
    await page.goto('/catalogue.html');
    await page.getByText('Recette secrète').first().waitFor();
    const kept = () => page.evaluate(async () => (await (await caches.open('donnees')).keys()).map(k => new URL(k.url).pathname));
    assert.ok((await kept()).includes(`/api/carnets/${id}/recettes`));

    // Quelqu'un d'autre se connecte sur ce navigateur : les copies de la première personne sont effacées.
    await page.context().setExtraHTTPHeaders({ 'x-dev-user': 'appareil-2@x.fr' });
    await page.goto('/catalogue.html');
    await page.waitForFunction(id => caches.open('donnees').then(c => c.keys()).then(keys => !keys.some(k => k.url.includes(id))), id);
    await page.context().setOffline(true);
    await page.goto('/catalogue.html');
    await page.waitForLoadState('load');
    assert.equal(await page.getByText('Recette secrète').count(), 0);
    await page.context().setOffline(false);
    assert.deepEqual(page.errors, []);
  }]
];
