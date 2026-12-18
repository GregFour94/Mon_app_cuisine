// Lecture de la fiche recette modèle (modele-recette.txt) par Cuisine.parseRecipeText,
// sans IA : le navigateur range chaque champ étiqueté.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const ctx = vm.createContext({ console, crypto: globalThis.crypto });
vm.runInContext(readFileSync(new URL('cuisine.js', root), 'utf8') + '\nglobalThis.Cuisine = Cuisine;', ctx);
const { parseRecipeText, newPendingItem } = ctx.Cuisine;
const plain = v => JSON.parse(JSON.stringify(v));

const fiche = `// Consigne : ces lignes sont ignorées à l'import.
Titre : Gratin dauphinois
Catégorie : plat
Saison : Automne, hiver
Repas : Midi et soir
Personnes : 4
Préparation : 20 min
Cuisson : 1 h 15
Source : Le carnet de Mamie

Ingrédients :
- 1 kg de pommes de terre
- 50 cl de crème

Étapes :
1. Éplucher les pommes de terre.
2. Cuire 1 h 15 à 180 °C.

Notes :
Se réchauffe très bien.
`;

test('la fiche remplie est entièrement lue', () => {
  const r = plain(parseRecipeText(fiche));
  assert.equal(r.title, 'Gratin dauphinois');
  assert.equal(r.category, 'Plat');
  assert.deepEqual(r.seasons, ['Automne', 'Hiver']);
  assert.deepEqual(r.meals, ['midi', 'soir']);
  assert.equal(r.allYear, false);
  assert.equal(r.servings, '4');
  assert.equal(r.prep, '20');
  assert.equal(r.cook, '75');
  assert.equal(r.source, 'Le carnet de Mamie');
  assert.deepEqual(r.ingredients, ['1 kg de pommes de terre', '50 cl de crème']);
  assert.deepEqual(r.steps, ['Éplucher les pommes de terre.', 'Cuire 1 h 15 à 180 °C.']);
  assert.equal(r.notes, 'Se réchauffe très bien.');
  assert.equal(r.fromTemplate, true);
});

test('« Toute l\'année » et un seul repas', () => {
  const r = plain(parseRecipeText('Titre : Salade\nSaison : Toute l\'année\nRepas : soir\nIngrédients :\n- 1 salade'));
  assert.equal(r.allYear, true);
  assert.deepEqual(r.seasons, []);
  assert.deepEqual(r.meals, ['soir']);
});

test('champs vides ou valeurs inconnues : rien d\'inventé', () => {
  const r = plain(parseRecipeText('Titre : Soupe\nCatégorie :\nSaison : bientôt\nRepas :\nPersonnes :\nSource :\nIngrédients :\n- 1 poireau'));
  assert.equal(r.title, 'Soupe');
  assert.equal(r.category, undefined);
  assert.deepEqual(r.seasons ?? [], []);
  assert.deepEqual(r.meals ?? [], []);
  assert.equal(r.source ?? '', '');
  assert.deepEqual(r.ingredients, ['1 poireau']);
});

test('saison et repas de la fiche gardés pour la validation', () => {
  const recipe = parseRecipeText(fiche);
  const p = plain(newPendingItem({ origin: 'fichier', fromTemplate: true, allYear: recipe.allYear, recipe }));
  assert.deepEqual(p.recipe.seasons, ['Automne', 'Hiver']);
  assert.deepEqual(p.recipe.meals, ['midi', 'soir']);
  assert.equal(p.recipe.category, 'Plat');
  assert.equal(p.recipe.source, 'Le carnet de Mamie');
});

test('un texte libre est lu comme avant', () => {
  const r = plain(parseRecipeText(readFileSync(new URL('tests/e2e/recette-test.txt', root), 'utf8')));
  assert.equal(r.title, 'Velouté de potiron');
  assert.equal(r.servings, '4');
  assert.deepEqual(r.ingredients, ['1 kg de potiron', '1 oignon']);
  assert.equal(r.fromTemplate, undefined);
});

test('le modèle téléchargeable se lit sans erreur et ne crée aucune recette fantôme', () => {
  const r = plain(parseRecipeText(readFileSync(new URL('modele-recette.txt', root), 'utf8')));
  assert.equal(r.fromTemplate, true);
  assert.equal(r.title, '');
  assert.deepEqual(r.ingredients, []);
  assert.deepEqual(r.steps, []);
});
