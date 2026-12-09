# Stockage D1/R2 et carnets partagés — plan de construction

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** déplacer toutes les données du site du navigateur vers Cloudflare D1 (données) et R2 (photos), organisées en carnets partagés entre proches identifiés par Cloudflare Access.

**Architecture :** le Worker existant (`server/worker.js`) devient une API `/api/…` qui vérifie l'identité (jeton Cloudflare Access), l'appartenance au carnet, puis lit/écrit D1 et R2. Les pages gardent leur HTML et leur style ; `cuisine.js` remplace son stockage local par des appels asynchrones à cette API sur le « carnet courant ».

**Tech Stack :** Cloudflare Workers (modules ES, sans bundler côté pages), D1 (SQLite), R2, Cloudflare Access, `jose` (vérification du jeton), `wrangler` 4.155.0 (local : `wrangler dev`, `getPlatformProxy`), tests serveur avec `node --test`, tests de bout en bout avec Playwright (installé globalement, Chromium dans `/opt/pw-browsers`).

**Spec :** `docs/superpowers/specs/2026-12-08-stockage-d1-r2-carnets-design.md`

## Global Constraints

- Interface et messages d'erreur en **français**, tutoiement, ton actuel du site.
- Pages en HTML/CSS/JS **sans framework ni étape de compilation** ; code commun dans `cuisine.js` (objet global `Cuisine`).
- Liaisons : D1 = `DB`, R2 = `PHOTOS`. Production : base `mon-app-cuisine`, espace `mon-app-cuisine-photos`. Prévisualisations (bloc `previews`) : `mon-app-cuisine-preview`, `mon-app-cuisine-photos-preview`.
- Variables : `TEAM_DOMAIN` (ex. `https://<équipe>.cloudflareaccess.com`), `POLICY_AUD` (une ou plusieurs audiences séparées par des virgules). Contournement de développement : `DEV_AUTH=1` (jamais en production), honoré **uniquement** si le nom d'hôte de la requête est `localhost` ou `127.0.0.1`.
- Toute route `/api/…`, y compris `/api/extraire`, `/api/image`, `/api/lire-photo`, exige une identité valide : sinon **401** `{ "error": "Connexion requise." }`.
- Carnet dont on n'est pas membre, ou inexistant : **404** `{ "error": "Carnet introuvable." }`.
- Conflit de version (recette, brouillon) : **409** `{ "error": "…modifiée entre-temps…", "current": <objet à jour> }`.
- Format d'une recette : celui de `Cuisine.cleanRecipe` actuel, stocké tel quel en JSON dans `recipes.data`.
- Clés R2 : `carnets/<carnetId>/recettes/<recipeId>` et `carnets/<carnetId>/attente/<pendingId>`, `Content-Type: image/jpeg`.
- Restent dans le `localStorage` : `mon-app-cuisine-mode-import` (mode préféré) et `mon-app-cuisine-carnet` (dernier carnet choisi).
- **Rien n'est poussé ni créé sur Cloudflare** pendant ce plan : tout se vérifie en local. Les identifiants réels des bases (`database_id`) sont mis à `"a-remplir"` jusqu'à l'accord du propriétaire (étapes 🔐 de la spec, §9).

## Review Focus

1. **Accès à un carnet d'autrui** par un identifiant deviné (recette, photo, brouillon, attente, transfert) → toujours 404 — testé à chaque tâche serveur (« non-membre »).
2. **Jeton Access absent, expiré ou d'une autre audience** → 401 ; l'en-tête de développement est ignoré hors `localhost` — Tâche 2.
3. **Deux membres modifient la même recette** → le second reçoit 409 et la page propose de recharger, sans écraser — Tâches 4 et 8.
4. **Transfert relancé** (double clic, deuxième appareil) → aucun doublon, mêmes identifiants — Tâche 7.
5. **Dernier membre quitte un carnet** → carnet, données et photos R2 supprimés ; un membre restant garde tout — Tâche 3.

---

## Fichiers

| Fichier | Rôle |
|---|---|
| `package.json` (modifié) | scripts `test`, `test:e2e`, `dev` ; dépendances `jose`, dev `wrangler@4.155.0` |
| `wrangler.jsonc` (modifié) | liaisons `DB`/`PHOTOS` production + `previews`, `migrations_dir` |
| `migrations/0001_carnets.sql` | schéma D1 |
| `server/http.js` | `json()`, `HttpError`, routeur à motifs |
| `server/auth.js` | identité depuis le jeton Access (ou contournement dev) |
| `server/carnets.js` | utilisateurs, carnets, membres, invitations |
| `server/recettes.js` | recettes + photos de recettes |
| `server/menus.js` | historique des menus + brouillon |
| `server/attente.js` | recettes à valider + photos + validation |
| `server/transfert.js` | transfert des données d'un navigateur |
| `server/worker.js` (modifié) | table des routes, protection de toutes les `/api/…` |
| `tests/helpers/env.mjs` | environnement local D1/R2 (`getPlatformProxy`) + requêtes de test |
| `tests/*.test.mjs` | tests serveur |
| `tests/e2e/*.spec.mjs` + `tests/e2e/run.mjs` | tests de bout en bout contre `wrangler dev` |
| `cuisine.js` (modifié) | couche de données asynchrone `Cuisine.store`, sélecteur de carnet |
| `carnets.html` (nouveau) | gérer ses carnets et invitations, transfert |
| pages `*.html` (modifiées) | passage aux appels asynchrones |
| `.gitignore`, `.assetsignore` (modifiés) | `.dev.vars`, `.wrangler`, `tests/`, `migrations/`, `docs/` exclus de la publication |

---

### Task 1 : Outillage local, schéma D1 et environnement de test

**Files :**
- Modify : `package.json`, `wrangler.jsonc`, `.gitignore`, `.assetsignore`
- Create : `migrations/0001_carnets.sql`, `tests/helpers/env.mjs`, `tests/schema.test.mjs`

**Interfaces :**
- Produces : `createTestEnv(): Promise<{ env, dispose }>` (env avec `DB`, `PHOTOS`, `DEV_AUTH: '1'`, migrations appliquées, base vide) ; `call(worker, env, method, path, { user, body }) → Promise<{ status, data }>` (requête vers `http://localhost`, en-tête `x-dev-user: <user>`).

- [ ] **Step 1 : Test du schéma** — `tests/schema.test.mjs` : `createTestEnv()` puis `SELECT name FROM sqlite_master WHERE type='table'` contient exactement `users, carnets, carnet_members, invitations, recipes, menus, menu_drafts, pending` (hors tables internes `d1_`/`_cf_`/`sqlite_`).
- [ ] **Step 2 : Lancer `npm test`** → échec (fichiers absents).
- [ ] **Step 3 : Écrire le schéma** `migrations/0001_carnets.sql` selon la spec §6.2. Contraintes : `users.email UNIQUE` (en minuscules) ; clé primaire `(carnet_id, user_id)` ; `UNIQUE(carnet_id, email)` sur `invitations` ; `UNIQUE(carnet_id, week_start)` sur `menus` ; `recipes.version INTEGER NOT NULL DEFAULT 1` ; `menu_drafts.version` idem ; `ON DELETE CASCADE` depuis `carnets` ; index sur `carnet_id` des tables de données. Dates en texte ISO.
- [ ] **Step 4 : Configuration.** `wrangler.jsonc` : `d1_databases: [{ binding: "DB", database_name: "mon-app-cuisine", database_id: "a-remplir", migrations_dir: "migrations" }]`, `r2_buckets: [{ binding: "PHOTOS", bucket_name: "mon-app-cuisine-photos" }]`, mêmes clés dans `previews` avec les noms `-preview`, `vars: { TEAM_DOMAIN: "", POLICY_AUD: "" }`. `package.json` : `"test": "node --test tests/"`, `"dev": "wrangler dev --var DEV_AUTH:1 --port 8787"`, dépendance `jose` (version exacte), devDependency `wrangler: "4.155.0"`. `.gitignore` + `.dev.vars`. `.assetsignore` + `tests`, `migrations`, `docs`.
- [ ] **Step 5 : `tests/helpers/env.mjs`** avec `getPlatformProxy({ configPath: 'wrangler.jsonc', persist: false })`, application du fichier de migration par `env.DB.exec`, et `call()`.
- [ ] **Step 6 : `npm test`** → PASS. `npx wrangler deploy --dry-run` → sans erreur.
- [ ] **Step 7 : Commit** « Outillage local, schéma D1 et environnement de test ».

### Task 2 : Identité (Access) et routeur

**Files :**
- Create : `server/http.js`, `server/auth.js`, `tests/auth.test.mjs`
- Modify : `server/worker.js`

**Interfaces :**
- Produces : `json(data, status = 200): Response` ; `class HttpError(status, message, extra?)` ; `route(table, request) → { handler, params } | null` où `table` est `[[méthode, motif '/api/carnets/:id/recettes/:rid', handler]]` ; `identify(request, env, { jwks? } = {}) → Promise<{ email } | null>` (e-mail en minuscules) ; handlers `(ctx) => Response`, `ctx = { request, env, params, user }` (`user` rempli à la Tâche 3, `email` dès maintenant).

- [ ] **Step 1 : Tests** `tests/auth.test.mjs` :
  - `identify sans jeton → null` ; requête `GET /api/moi` sans jeton → 401 `{ error: 'Connexion requise.' }`.
  - jeton signé par une clé locale (`jose.generateKeyPair('RS256')`, `createLocalJWKSet` passé dans `{ jwks }`), `iss = env.TEAM_DOMAIN`, `aud` = 2e valeur de `POLICY_AUD = 'aud-a,aud-b'`, `email: 'Greg@Exemple.fr'` → `{ email: 'greg@exemple.fr' }`.
  - même jeton avec `aud: 'autre'` → null ; jeton expiré (`exp` passé) → null.
  - `DEV_AUTH: '1'` + `x-dev-user: a@b.fr` sur `http://localhost/...` → `{ email: 'a@b.fr' }` ; sur `https://mon-app.workers.dev/...` → null.
  - `POST /api/extraire` sans identité → 401.
- [ ] **Step 2 : `npm test`** → échec.
- [ ] **Step 3 : Implémenter** `identify` (clés publiques via `createRemoteJWKSet(new URL(TEAM_DOMAIN + '/cdn-cgi/access/certs'))`, mises en cache au niveau du module ; e-mail tiré de `payload.email`), `route` et `worker.js` : toute requête `/api/` passe par `identify` → 401 sinon ; table des routes (les trois routes existantes y entrent telles quelles) ; `HttpError` → `json({ error, ...extra }, status)` ; route inconnue → 404 `{ error: 'Adresse inconnue.' }`.
- [ ] **Step 4 : `npm test`** → PASS.
- [ ] **Step 5 : Commit** « Identité Cloudflare Access et routeur des API ».

### Task 3 : Utilisateurs, carnets et membres

**Files :**
- Create : `server/carnets.js`, `tests/carnets.test.mjs`
- Modify : `server/worker.js`

**Interfaces :**
- Consumes : `identify`, `route`, `HttpError`, `json`.
- Produces : `ensureUser(env, email) → { id, email }` (crée l'utilisateur **et** un carnet « Mon carnet » dont il est membre, au premier appel seulement) ; `requireMember(env, userId, carnetId) → void` (lève 404) ; routes `GET /api/moi` → `{ email, carnets: [{ id, name, members: [email] }], invitations: [{ id, carnet: { id, name }, invitedBy }] }`, `POST /api/carnets {name}` → carnet, `PATCH /api/carnets/:id {name}`, `DELETE /api/carnets/:id/membres/moi` → `{ deleted: boolean }`. Le worker appelle `ensureUser` après `identify` et place `ctx.user`.

- [ ] **Step 1 : Tests** :
  - premier `GET /api/moi` de `a@x.fr` → un carnet « Mon carnet » ; deuxième appel → toujours un seul.
  - `POST /api/carnets {name:'Maison'}` → apparaît dans `/api/moi` ; nom vide → 400 `{ error: 'Donne un nom au carnet.' }` ; nom > 60 caractères refusé.
  - `PATCH` par un non-membre → 404 `Carnet introuvable.`.
  - quitter quand on est seul : `{ deleted: true }`, les lignes `recipes`/`menus`/`pending` du carnet ont disparu et `PHOTOS.list({ prefix: 'carnets/<id>/' })` est vide (photo déposée avant le test).
  - quitter à deux (membre ajouté en SQL dans le test) : `{ deleted: false }`, l'autre membre garde le carnet et ses recettes.
- [ ] **Step 2 : `npm test`** → échec.
- [ ] **Step 3 : Implémenter** `server/carnets.js` (suppression R2 par `list` + `delete` paginés sur le préfixe du carnet).
- [ ] **Step 4 : `npm test`** → PASS.
- [ ] **Step 5 : Commit** « Utilisateurs, carnets et membres ».

### Task 4 : Invitations

**Files :** Modify `server/carnets.js`, `server/worker.js` ; Create `tests/invitations.test.mjs`

**Interfaces :** routes `POST /api/carnets/:id/invitations {email}` → `{ id, email }`, `POST /api/invitations/:id/accepter` → carnet, `POST /api/invitations/:id/refuser` → `{ ok: true }`.

- [ ] **Step 1 : Tests** :
  - `a` invite `B@x.fr` dans « Maison » → `b@x.fr` voit l'invitation dans `/api/moi` (avec `invitedBy: 'a@x.fr'`) ; après `accepter`, « Maison » est dans ses carnets et l'invitation a disparu.
  - inviter deux fois la même adresse → une seule invitation (200, même `id`).
  - inviter un membre existant ou soi-même → 409 `{ error: 'Cette personne fait déjà partie du carnet.' }` ; e-mail invalide → 400.
  - `c@x.fr` tente d'accepter l'invitation de `b` → 404 `{ error: 'Invitation introuvable.' }`.
  - un non-membre ne peut pas inviter → 404.
- [ ] **Step 2–4 : échec → implémenter → PASS.**
- [ ] **Step 5 : Commit** « Invitations dans un carnet ».

### Task 5 : Recettes et leurs photos

**Files :** Create `server/recettes.js`, `tests/recettes.test.mjs` ; Modify `server/worker.js`

**Interfaces :**
- Produces : `GET /api/carnets/:id/recettes` → `[{ ...recette, version, updatedBy }]` triées par `title` ; `POST` (corps = recette ; `id` facultatif, conservé s'il est fourni) → recette avec `version: 1` ; `PUT /recettes/:rid` (corps avec `version` lue) → `version + 1`, ou 409 avec `current` ; `DELETE /recettes/:rid` → supprime aussi la photo ; `PUT /api/carnets/:id/photos/recettes/:rid` (corps binaire JPEG, ≤ 2 Mo, sinon 413) met `image: true` dans la recette ; `GET` → l'image (`Cache-Control: private, max-age=3600`) ou 404 ; `DELETE` → `image: false`.

- [ ] **Step 1 : Tests** : création/lecture/modification ; 409 sur version périmée avec `current.version` à jour ; un non-membre reçoit 404 sur toutes ces routes (lecture, écriture, photo) ; une recette d'un autre carnet demandée via son `rid` sous mon carnet → 404 ; suppression qui efface la photo R2 ; photo trop lourde → 413.
- [ ] **Step 2–4 : échec → implémenter → PASS.** `title` est tiré de `data.title`, le serveur ne recalcule rien d'autre du format.
- [ ] **Step 5 : Commit** « API des recettes et de leurs photos ».

### Task 6 : Menus, brouillon et recettes à valider

**Files :** Create `server/menus.js`, `server/attente.js`, `tests/menus.test.mjs`, `tests/attente.test.mjs` ; Modify `server/worker.js`

**Interfaces :**
- Menus : `GET /api/carnets/:id/menus` (triés par `weekStart` décroissant), `POST` (corps = menu au format actuel de l'historique ; remplace celui de la même semaine), `DELETE /menus/:mid`. Brouillon : `GET /brouillon` → `{ data, version }` ou `{ data: null, version: 0 }` ; `PUT {data, version}` → 409 si périmé ; `data: null` efface.
- Attente : `GET|POST /api/carnets/:id/attente` (POST accepte un tableau, renvoie les éléments créés), `PUT|DELETE /attente/:pid`, photos `GET|PUT|DELETE /photos/attente/:pid`, `POST /attente/:pid/valider {recipe}` → recette créée (photo déplacée vers `recettes/<nouvel id>`, `image: true` si elle existait), élément d'attente et sa photo supprimés.

- [ ] **Step 1 : Tests** : valider deux fois la même semaine → un seul menu ; brouillon partagé : `b` voit ce que `a` a enregistré ; 409 sur brouillon périmé ; `valider` crée la recette, déplace la photo, supprime l'attente ; non-membre → 404 partout.
- [ ] **Step 2–4 : échec → implémenter → PASS.**
- [ ] **Step 5 : Commit** « API des menus, du brouillon et des recettes à valider ».

### Task 7 : Transfert depuis un navigateur

**Files :** Create `server/transfert.js`, `tests/transfert.test.mjs` ; Modify `server/worker.js`

**Interfaces :** `POST /api/carnets/:id/transfert {recettes, historique, brouillon, attente}` → `{ recettes: n, menus: n, attente: n, brouillon: boolean }` (insertion avec `INSERT OR IGNORE` sur les identifiants fournis ; le brouillon n'est écrit que si le carnet n'en a pas). Les photos passent ensuite par les routes de photos existantes.

- [ ] **Step 1 : Tests** : transfert de 3 recettes, 2 menus, 1 attente → comptes exacts ; relancer le même transfert → aucun doublon, comptes `0` ; recette d'un format ancien (ingrédients en texte) acceptée telle quelle ; non-membre → 404 ; corps de plus de 5 Mo → 413.
- [ ] **Step 2–4 : échec → implémenter → PASS.**
- [ ] **Step 5 : Commit** « Transfert des données d'un navigateur vers un carnet ».

### Task 8 : Couche de données des pages (`cuisine.js`) et sélecteur de carnet

**Files :** Modify `cuisine.js`, `cuisine.css` ; Create `tests/e2e/run.mjs` (démarre `wrangler dev` sur un état local temporaire avec `--persist-to`, applique les migrations locales, lance les specs Playwright avec `extraHTTPHeaders: { 'x-dev-user': … }`), `tests/e2e/selecteur.spec.mjs`

**Interfaces :**
- Produces (toutes asynchrones, sur le carnet courant) : `Cuisine.store.ready() → { email, carnets, invitations, carnet }` (charge `/api/moi`, choisit le carnet mémorisé ou le premier) ; `Cuisine.store.carnet()` ; `Cuisine.store.setCarnet(id)` ; `listRecipes()`, `saveRecipe(recipe) → recipe` (POST si nouvelle, PUT sinon ; lève `Cuisine.ConflictError { current }` sur 409), `deleteRecipe(id)` ; `listMenus()`, `saveMenu(menu)`, `deleteMenu(id)`, `getDraft() → { data, version }`, `saveDraft(data, version)` ; `listPending()`, `addPending(items) → items`, `savePending(item)`, `deletePending(id)`, `validatePending(id, recipe) → recipe` ; `putPhoto(kind, id, dataUrl)`, `deletePhoto(kind, id)`, `photoUrl(kind, id) → string` avec `kind ∈ {'recettes','attente'}`. `Cuisine.fillImage(img, kind, id)` remplace l'ancienne signature.
- `Cuisine.mountCarnetSwitcher()` insère dans `nav.pages` un sélecteur (nom du carnet courant, autres carnets, lien « Gérer mes carnets » → `carnets.html`) ; changer de carnet mémorise le choix et recharge la page.
- Erreurs réseau ou 5xx : `Cuisine.store` lève `Error` avec un message français ; `Cuisine.showError(container, error)` l'affiche avec un bouton « Réessayer ».
- Supprimés : `getRecipes`, `saveRecipes`, `getHistory`, `saveHistory`, `getPending`, `savePending`, `getDraft`/`saveDraft` synchrones, l'objet `images` IndexedDB et `migrate()` (le transfert les remplace, Tâche 11). Les fonctions pures (`cleanRecipe`, `parseIngredient`, `parseRecipeText`, `recipeDetail`, saisons, repas…) ne changent pas.

- [ ] **Step 1 : Test e2e** `selecteur.spec.mjs` : sur `catalogue.html`, le sélecteur affiche « Mon carnet » ; après création d'un carnet « Maison » par l'API, il apparaît ; le choisir recharge la page avec « Maison » affiché et mémorisé au rechargement suivant.
- [ ] **Step 2 : `npm run test:e2e`** → échec.
- [ ] **Step 3 : Implémenter** la couche et le sélecteur (style : pastille dans la barre de navigation, cohérent avec `cuisine.css`).
- [ ] **Step 4 : `npm run test:e2e`** → PASS.
- [ ] **Step 5 : Commit** « Couche de données asynchrone et sélecteur de carnet ».

### Task 9 : Pages Enregistrer, Toutes mes recettes, Menus, Historique

**Files :** Modify `recettes.html`, `catalogue.html`, `menus.html`, `historique.html` ; Create `tests/e2e/pages.spec.mjs`

**Interfaces :** Consumes `Cuisine.store.*`, `Cuisine.fillImage`, `Cuisine.ConflictError`, `Cuisine.showError`.

- [ ] **Step 1 : Tests e2e** :
  - enregistrer une recette avec photo dans `recettes.html` → visible avec sa photo dans `catalogue.html` ; la modifier puis la supprimer.
  - deux utilisateurs membres de « Maison » (invitation acceptée via l'API) : `b` voit la recette de `a` ; `a` et `b` ouvrent la même recette, `b` enregistre, puis `a` enregistre → message « modifiée entre-temps » avec bouton « Recharger », rien n'est écrasé.
  - générer et valider un menu dans `menus.html` → présent dans `historique.html` ; le brouillon d'`a` est retrouvé par `b`.
  - export JSON du catalogue = recettes et historique du carnet courant ; import d'un export → recettes ajoutées au carnet courant.
- [ ] **Step 2 : échec.**
- [ ] **Step 3 : Adapter les quatre pages** : chargement asynchrone au démarrage (`await Cuisine.store.ready()`), état « Chargement… », erreurs via `Cuisine.showError`, conflits via `ConflictError`.
- [ ] **Step 4 : PASS.**
- [ ] **Step 5 : Commit** « Pages recettes, catalogue, menus et historique sur le carnet ».

### Task 10 : Pages Importer et À valider

**Files :** Modify `importer.html`, `validation.html`, `cuisine.js` (`fillPendingFromLink`, `fillPendingMany` passent par `Cuisine.store`) ; Create `tests/e2e/import.spec.mjs`

- [ ] **Step 1 : Tests e2e** (routes `/api/extraire` et `/api/lire-photo` interceptées par Playwright avec des réponses fixes) : importer un fichier texte et une photo → éléments visibles dans `validation.html` avec la photo ; valider → recette dans le catalogue avec la photo ; rejeter → élément et photo supprimés ; `b`, membre du même carnet, voit les recettes en attente d'`a`.
- [ ] **Step 2 : échec.**
- [ ] **Step 3 : Adapter** les deux pages ; la validation appelle `validatePending`.
- [ ] **Step 4 : PASS.**
- [ ] **Step 5 : Commit** « Import et validation sur le carnet ».

### Task 11 : Page Carnets, invitations et transfert

**Files :** Create `carnets.html` ; Modify `cuisine.js` (bandeau de transfert), navigation de toutes les pages (lien « Carnets ») ; Create `tests/e2e/carnets.spec.mjs`

**Interfaces :** Consumes les routes des Tâches 3, 4, 7 ; lit les anciennes données locales (clés `mon-app-cuisine-recettes|historique|menu-brouillon|a-valider` et base IndexedDB `mon-app-cuisine` / magasin `photos`, clés = id de recette ou `attente:<id>`).

- [ ] **Step 1 : Tests e2e** :
  - créer « Maison », le renommer, inviter `b@x.fr` ; `b` voit l'invitation sur `carnets.html`, l'accepte, voit « Maison » dans son sélecteur ; refuser une autre invitation la fait disparaître.
  - quitter un carnet partagé → il disparaît pour moi, reste pour l'autre ; quitter un carnet où l'on est seul demande une confirmation dans la page (pas de `confirm()`) puis le supprime.
  - données locales injectées dans le navigateur (2 recettes dont 1 avec photo IndexedDB, 1 menu) → le bandeau « Transférer les recettes de ce navigateur » apparaît ; le transfert vers « Mon carnet » affiche « 2 recettes, 1 menu transférés » ; la photo est visible dans le catalogue ; un deuxième transfert n'ajoute rien ; seulement ensuite, « Effacer les données de ce navigateur » vide les clés locales et IndexedDB.
  - rappel affiché lors d'une invitation : « Cette personne doit aussi être autorisée dans Cloudflare Access pour se connecter. »
- [ ] **Step 2 : échec.**
- [ ] **Step 3 : Implémenter** `carnets.html` (style des autres pages) et le bandeau (affiché sur toutes les pages tant que des données locales existent).
- [ ] **Step 4 : PASS.**
- [ ] **Step 5 : Commit** « Page Carnets, invitations et transfert ».

### Task 12 : Vérification complète et guide de mise en service

**Files :** Create `docs/mise-en-service-d1-r2.md`

- [ ] **Step 1 : Tout relancer** : `npm test` et `npm run test:e2e` → PASS ; `npx wrangler deploy --dry-run` et `npx wrangler versions upload --dry-run` → sans erreur ; vérification à 390 px de large de chaque page (pas de défilement horizontal).
- [ ] **Step 2 : Guide** pour le propriétaire, en français simple, des étapes 🔐 de la spec §9 : créer les deux bases et les deux espaces (tableau de bord ou commandes `wrangler d1 create`, `wrangler r2 bucket create`), reporter les `database_id` dans `wrangler.jsonc`, appliquer le schéma (`wrangler d1 migrations apply mon-app-cuisine --remote` et la base de prévisualisation), activer Cloudflare Access sur `workers.dev` et les prévisualisations, autoriser les adresses, renseigner `TEAM_DOMAIN` et `POLICY_AUD`, transférer ses recettes.
- [ ] **Step 3 : Commit** « Guide de mise en service D1, R2 et Cloudflare Access » — **sans pousser**.
