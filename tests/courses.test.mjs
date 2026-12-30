// Liste de courses : regroupement des ingrédients identiques et addition des quantités.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const ctx = vm.createContext({ console, crypto: globalThis.crypto });
vm.runInContext(readFileSync(new URL('cuisine.js', root), 'utf8') + '\nglobalThis.Cuisine = Cuisine;', ctx);
const { shoppingKey, shoppingList, cleanRecipe } = ctx.Cuisine;
const plain = v => JSON.parse(JSON.stringify(v));

test('même clé malgré majuscules, accents, pluriels et précisions', () => {
  const same = (...names) => names.forEach(n => assert.equal(shoppingKey(n), shoppingKey(names[0]), n));
  same('pomme de terre', 'Pommes de terre, épluchées', 'pommes de terre (à chair ferme)', 'pommes de terre en rondelles');
  same('oignon', 'Oignons émincés', 'oignon haché', "d'oignons");
  same('crème fraîche', 'Crème fraîche', 'creme fraiche');
  same('poireau', 'poireaux');
  same('beurre', 'beurre fondu', 'beurre mou', 'beurre pour le moule');
  // Des ingrédients vraiment différents restent séparés.
  assert.notEqual(shoppingKey('beurre'), shoppingKey('beurre de cacahuète'));
  assert.notEqual(shoppingKey('sucre'), shoppingKey('sucre glace'));
  assert.notEqual(shoppingKey('lait'), shoppingKey('lait de coco'));
});

const recipe = (id, title, servings, ingredients) => cleanRecipe({ id, title, servings, ingredients });

test('additionne les quantités, convertit les unités et tient compte des portions', () => {
  const recipes = [
    recipe('a', 'Gratin', '4', ['1 kg de pommes de terre', '50 cl de crème fraîche', '2 oignons', 'sel, poivre']),
    recipe('b', 'Soupe', '2', ['300 g de pomme de terre, épluchées', '1 oignon émincé', '20 cl de crème fraîche', '1 c. à soupe de moutarde']),
    recipe('c', 'Salade', '', ['1 oignon rouge', '2 c. à soupe de moutarde'])
  ];
  const menus = [
    { items: [{ recipeId: 'a', servings: 2 }, { recipeId: 'b', servings: 2 }] },
    { items: [{ recipeId: 'c', servings: 3 }, { recipeId: 'zz', title: 'Tarte effacée', servings: 2 }] }
  ];
  const { items, missing, unscaled } = plain(shoppingList(menus, recipes));
  const get = n => items.find(i => i.name.toLowerCase().startsWith(n));
  // Gratin pour 4 prévu pour 2 : moitié des quantités.
  assert.equal(get('pomme').amount, '800 g');
  assert.deepEqual(get('pomme').recipes, ['Gratin', 'Soupe']);
  assert.equal(get('crème').amount, '450 ml');
  assert.equal(get('oignon').amount, '2');
  assert.equal(get('oignon r').amount, '1');
  // Pas de nombre de personnes : quantités de la recette telles quelles.
  assert.equal(get('moutarde').amount, '3 c. à soupe');
  assert.deepEqual(missing, ['Tarte effacée']);
  assert.deepEqual(unscaled, ['Salade']);
  // Triée par ordre alphabétique.
  assert.deepEqual(items.map(i => i.key), items.map(i => i.key).slice().sort((a, b) => a.localeCompare(b, 'fr')));
});

test('quantités dans des unités qui ne s\'additionnent pas : affichées côte à côte', () => {
  const recipes = [
    recipe('a', 'A', '1', ['1 kg de farine', '2 c. à soupe de farine']),
    recipe('b', 'B', '1', ['600 g de farine'])
  ];
  const { items } = plain(shoppingList([{ items: [{ recipeId: 'a', servings: 1 }, { recipeId: 'b', servings: 1 }] }], recipes));
  assert.equal(items.length, 1);
  assert.equal(items[0].amount, '1,6 kg + 2 c. à soupe');
});

test('« thym, laurier » donne deux articles ; une précision après la virgule est ignorée', () => {
  const recipes = [recipe('a', 'A', '2', ['muscade, cannelle', '1 oignon, finement émincé', '20 g de beurre, pour le moule', 'thym, laurier'])];
  const { items } = plain(shoppingList([{ items: [{ recipeId: 'a', servings: 2 }] }], recipes));
  assert.deepEqual(items.map(i => i.name), ['Beurre', 'Cannelle', 'Laurier', 'Muscade', 'Oignon', 'Thym']);
  assert.equal(items.find(i => i.name === 'Beurre').amount, '20 g');
});

test('ce qui s\'achète à la pièce est arrondi au-dessus ; les mesures restent exactes', () => {
  const recipes = [recipe('a', 'Quiche', '6', ['1 pâte brisée', '3 œufs', '2 gousses d\'ail', '1 c. à soupe de miel', '200 g de lardons'])];
  const { items } = plain(shoppingList([{ items: [{ recipeId: 'a', servings: 2 }] }], recipes));
  const get = n => items.find(i => i.name.startsWith(n)).amount;
  assert.equal(get('Pâte'), '1');
  assert.equal(get('Œufs'), '1');
  assert.equal(get('Ail'), '1 gousse');
  assert.equal(get('Miel'), '⅓ c. à soupe');
  assert.equal(get('Lardons'), '65 g');
});

test('rangement par commerce, y compris les pièges (pomme de terre, conserves, produits secs)', () => {
  const { shopOf } = ctx.Cuisine;
  const cases = {
    'Boucher / charcutier': ['lardons', 'blancs de poulet', 'viande hachée', 'côtes de porc', 'magret de canard', 'pâté de campagne'],
    Poissonnier: ['filet de saumon', 'thon', 'crevettes', 'noix de Saint-Jacques', 'fruits de mer', 'bar'],
    Légumes: ['pommes de terre', 'oignon rouge', 'gousses d\'ail', 'haricots verts', 'gingembre frais', 'chou-fleur', 'poivron'],
    Fruits: ['pommes', 'citron', 'zeste de citron', 'pêches', 'mangue'],
    Herbes: ['persil', 'basilic frais', 'bouquet garni', 'feuilles de laurier', 'origan séché', 'romarin', 'thym', 'herbes de Provence',
      'coriandre fraîche', 'ciboulette'],
    Épices: ['cumin', 'cumin en poudre', 'piment d\'Espelette', 'paprika fumé', 'poivre', 'noix de muscade', 'cannelle', 'curry',
      'gingembre en poudre', 'coriandre en poudre', 'clous de girofle', 'ras el hanout'],
    Supermarché: ['thon en boîte', 'bouillon de poulet', 'jus de citron', 'lait de coco', 'tomates séchées', 'raisins secs',
      'pois chiches', 'fond de veau', 'crème fraîche', 'farine', 'œufs', 'barre de chocolat', 'sauce au poivre',
      'bouillon aux herbes', 'sel', 'sucre vanillé']
  };
  for (const [shop, names] of Object.entries(cases)) names.forEach(n => assert.equal(shopOf(n), shop, n));
});

test('l\'eau, l\'huile, le sel et le poivre ne sont pas dans la liste (sauf produits particuliers)', () => {
  const recipes = [recipe('a', 'A', '2', ['50 cl d\'eau', '20 cl d\'eau tiède', '2 c. à soupe d\'huile d\'olive', 'huile de tournesol',
    '1 c. à soupe d\'eau de fleur d\'oranger', '200 g de farine', 'sel, poivre', 'gros sel', 'poivre du moulin', 'sel et poivre',
    'fleur de sel', '1 c. à café de poivre de Sichuan'])];
  const { items, skipped } = plain(shoppingList([{ items: [{ recipeId: 'a', servings: 2 }] }], recipes));
  assert.deepEqual(items.map(i => i.name), ['Eau de fleur d\'oranger', 'Farine', 'Fleur de sel', 'Poivre de Sichuan']);
  assert.deepEqual(skipped, ['Eau', 'Eau tiède', 'Gros sel', 'Huile d\'olive', 'Huile de tournesol', 'Poivre', 'Poivre du moulin', 'Sel', 'Sel et poivre']);
});
