# Stockage sur Cloudflare D1 et R2, carnets partagés

Date : 2026-12-08 · Projet : Mon App Cuisine (`GregFour94/Mon_app_cuisine`)

## 1. Intention

Aujourd'hui, toutes les données du site (recettes, historique des menus, brouillon du menu de la semaine,
recettes en attente de validation) sont dans le `localStorage` du navigateur, et les photos dans son
IndexedDB (`cuisine.js`, objets `KEYS` et `images`). Conséquences : rien n'est partagé entre appareils
ni entre navigateurs, chaque adresse (site principal, prévisualisations) a ses propres données, et tout
peut disparaître si le navigateur efface ses données.

Le propriétaire du projet veut :
- retrouver les **mêmes données sur tous ses appareils**, sans risque de perte ;
- ouvrir le site à un **cercle de proches**, chacun avec **sa propre connexion** ;
- pouvoir tenir à deux (ou plus) un **carnet commun** pour préparer les menus ensemble ;
- préparer la future **application pour téléphone**, qui devra retrouver les mêmes données.

Le propriétaire apprend au fur et à mesure : chaque étape doit lui être expliquée simplement, et
**rien n'est déployé ni créé sur son compte Cloudflare sans son accord explicite** (voir §9).

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Les données vivent dans **Cloudflare D1** (base SQL) et les photos dans **Cloudflare R2**.
- Connexion par e-mail via **Cloudflare Access**, sur invitation (le propriétaire autorise les adresses).
- Données organisées en **carnets** ; une personne peut être membre de **plusieurs carnets** et passe
  de l'un à l'autre avec un **sélecteur**.
- Un membre peut **inviter** une autre personne (déjà autorisée sur le site) dans un carnet.
- **Transfert unique** des données déjà présentes dans un navigateur vers un carnet.
- Toutes les fonctions actuelles marchent comme avant, dans le carnet choisi : saisie, import
  (fichier, liens, compte, lecture par l'IA), validation, catalogue, menus, historique, export JSON.

**Non-objectifs (pour plus tard)**
- Fonctionnement hors connexion et synchronisation en arrière-plan.
- Mise à jour en direct quand un autre membre modifie quelque chose (il faut recharger la page).
- Inscription ouverte au public, mots de passe, « mot de passe oublié ».
- Droits différents selon les membres (propriétaire, lecture seule…).
- Application pour téléphone.

**Anti-objectifs (ce qui serait un échec même si « ça marche »)**
- Une personne peut lire ou modifier un carnet dont elle n'est pas membre (y compris ses photos).
- Une prévisualisation de branche écrit dans les vraies données.
- Des recettes existantes sont perdues au passage (le transfert doit être sûr et vérifiable).
- Quelque chose est créé, modifié ou déployé sur le compte Cloudflare sans accord du propriétaire.

## 3. Contraintes

- Hébergement : **Cloudflare Workers** (`wrangler.jsonc`, point d'entrée `server/worker.js`, pages statiques
  servies depuis la racine via `assets`). Construction par **Workers Builds** : `npx wrangler deploy` sur
  `main`, `npx wrangler preview` sur les branches (bloc `previews` obligatoire).
- Le site est en **HTML/CSS/JS sans framework ni étape de compilation** : pages `*.html`, code commun dans
  `cuisine.js` (objet global `Cuisine`). Côté serveur, modules ES dans `server/`, dépendance npm
  `@anthropic-ai/sdk`. Rester dans ce style (pas de framework, pas de bundler côté pages).
- Le Worker utilise déjà le secret `ANTHROPIC_API_KEY` (production et Previews ont des secrets séparés).
- Usage personnel : rester dans les **offres gratuites** de D1, R2 et Cloudflare Access (50 utilisateurs).
- Langue de l'interface et des messages : **français**, ton actuel du site (tutoiement).

## 4. Approches envisagées

| | Approche | Ce qu'elle apporte | Ce qu'elle coûte |
|---|---|---|---|
| **A (retenue)** | Le Worker devient le gardien des données : les pages appellent une API `/api/…`, le Worker vérifie l'identité et l'appartenance au carnet, lit/écrit D1 et R2. | Une seule vérité, simple à comprendre, exactement D1 + R2. | Connexion internet requise ; toutes les pages passent d'un accès synchrone aux données à un accès asynchrone. |
| B | Données d'abord dans le navigateur, synchronisées avec D1 en arrière-plan. | Marche hors connexion. | Conflits entre membres à résoudre, nettement plus complexe. |
| C | Un Durable Object par carnet au lieu de D1. | Mises à jour en direct entre membres. | Pas D1, technologie plus pointue, peu utile pour l'usage prévu. |

**Choix du propriétaire : A.** B pourra venir plus tard avec l'application téléphone, en s'appuyant sur A.

Pour l'accès, le propriétaire a choisi **plusieurs personnes avec leurs propres données** (pas un mot de
passe unique), **sur invitation via Cloudflare Access** (pas d'inscription ouverte), avec des **carnets
communs** et **plusieurs carnets par personne** (sélecteur).

## 5. Ce qui a été décidé

### 5.1 Identité et accès (deux niveaux)

1. **Accès au site — Cloudflare Access.** Le propriétaire active Access sur l'adresse `workers.dev` et sur
   les adresses de prévisualisation (Workers & Pages → mon-app-cuisine → Settings → Domains & Routes →
   *Enable Cloudflare Access*), puis inscrit les adresses e-mail autorisées. Connexion par code reçu par
   e-mail.
2. **Accès aux carnets — l'application.** Le Worker **vérifie le jeton** `Cf-Access-Jwt-Assertion` de chaque
   requête `/api/…` (signature avec les clés de `https://<équipe>.cloudflareaccess.com/cdn-cgi/access/certs`,
   émetteur, audience). L'e-mail du jeton identifie la personne. Sans jeton valide : 401, aucune donnée.
   - Variables du Worker (non secrètes) : `TEAM_DOMAIN` et `POLICY_AUD`. `POLICY_AUD` peut contenir
     **plusieurs audiences séparées par des virgules** (l'application Access de `workers.dev` et celle des
     prévisualisations en ont chacune une).
   - À la première requête d'un e-mail inconnu, le Worker crée l'utilisateur **et un premier carnet**
     « Mon carnet » dont il est le seul membre.

### 5.2 Carnets

- Un carnet a un **nom** et un ou plusieurs **membres**. Tous les membres ont **les mêmes droits** :
  lire, ajouter, modifier, supprimer, valider un menu, inviter, renommer le carnet.
- Une personne peut **créer** d'autres carnets, **en quitter** un, et **passer de l'un à l'autre** avec un
  sélecteur visible en haut de chaque page.
- **Invitation** : depuis le site, un membre saisit l'e-mail d'une personne. L'invitation apparaît pour
  cette personne à sa prochaine visite ; elle l'**accepte** ou la **refuse**. L'invité doit aussi être
  autorisé dans Cloudflare Access (sinon il ne peut pas se connecter) : la page d'invitation le rappelle.
- Tout ce qui existe aujourd'hui appartient désormais **à un carnet** : recettes et leurs photos,
  historique des menus, brouillon du menu de la semaine, recettes en attente de validation et leurs photos.
- Restent **propres à la personne et à l'appareil** (dans le navigateur, comme aujourd'hui) : le mode
  d'import préféré et le dernier carnet choisi.

### 5.3 Transfert des données d'un navigateur

Si le navigateur contient encore des données locales (clés `mon-app-cuisine-*` et photos IndexedDB),
une page ou un bandeau propose : « Transférer les recettes de ce navigateur dans le carnet … ».
Le transfert envoie recettes, historique, brouillon, recettes en attente et photos ; il affiche le
nombre d'éléments envoyés, **puis seulement** propose d'effacer les données locales. Il doit pouvoir
être relancé sans créer de doublons (les identifiants existants sont conservés).

### 5.4 Prévisualisations isolées

Les prévisualisations de branches utilisent **une autre base D1 et un autre espace R2** (bloc
`previews` de `wrangler.jsonc`, qui accepte `d1_databases` et `r2_buckets`), jamais les données réelles.

## 6. Conception proposée (choix de l'assistant, à valider)

### 6.1 Ressources Cloudflare

| Ressource | Production | Prévisualisations |
|---|---|---|
| Base D1 (liaison `DB`) | `mon-app-cuisine` | `mon-app-cuisine-preview` |
| Espace R2 (liaison `PHOTOS`) | `mon-app-cuisine-photos` | `mon-app-cuisine-photos-preview` |

Schéma SQL dans `migrations/` (migrations D1 versionnées, appliquées avec `wrangler d1 migrations apply`).

### 6.2 Tables D1

- `users(id, email UNIQUE, created_at)`
- `carnets(id, name, created_at, created_by)`
- `carnet_members(carnet_id, user_id, joined_at)` — clé (carnet_id, user_id)
- `invitations(id, carnet_id, email, invited_by, created_at)` — supprimée quand acceptée ou refusée ;
  une seule invitation par (carnet, e-mail)
- `recipes(id, carnet_id, title, data, version, created_at, updated_at, updated_by)` — `data` est la
  recette complète en JSON, au format actuel de `cleanRecipe` (ingrédients découpés, saisons, repas,
  source, auteur, `image` booléen…). `title` est recopié pour le tri.
- `menus(id, carnet_id, week_start, data, validated_at, validated_by)` — historique ; une seule ligne par
  (carnet, semaine), comme aujourd'hui (valider à nouveau remplace)
- `menu_drafts(carnet_id PRIMARY KEY, data, updated_at, updated_by)` — brouillon partagé par le carnet
- `pending(id, carnet_id, data, created_at, created_by)` — recettes à valider, format actuel

Chaque requête qui touche un carnet commence par vérifier `carnet_members` pour l'utilisateur
connecté ; un carnet dont on n'est pas membre répond **404** (on ne révèle pas son existence).

### 6.3 Photos dans R2

Clés : `carnets/<carnetId>/recettes/<recipeId>` et `carnets/<carnetId>/attente/<pendingId>`, images JPEG
déjà réduites par le navigateur (fonction `shrinkImage` actuelle). Les photos sont servies **par le
Worker** (`/api/carnets/:id/photos/...`) après vérification de l'appartenance — jamais par une adresse R2
publique. Supprimer une recette ou une recette en attente supprime sa photo.

### 6.4 API du Worker (toutes sous `/api/`, JSON, identité vérifiée)

- `GET /api/moi` → e-mail, carnets (id, nom, membres), invitations reçues
- `POST /api/carnets` (créer) · `PATCH /api/carnets/:id` (renommer) · `DELETE /api/carnets/:id/membres/moi` (quitter ; le carnet et ses données sont supprimés quand le dernier membre part, après confirmation dans la page)
- `POST /api/carnets/:id/invitations` · `POST /api/invitations/:id/accepter` · `POST /api/invitations/:id/refuser`
- `GET|POST /api/carnets/:id/recettes` · `PUT|DELETE /api/carnets/:id/recettes/:rid`
- `GET|POST /api/carnets/:id/menus` · `DELETE /api/carnets/:id/menus/:mid` · `GET|PUT /api/carnets/:id/brouillon`
- `GET|POST /api/carnets/:id/attente` · `PUT|DELETE /api/carnets/:id/attente/:pid` · `POST /api/carnets/:id/attente/:pid/valider` (crée la recette, déplace la photo, supprime l'attente)
- `GET|PUT|DELETE /api/carnets/:id/photos/recettes/:rid` et `/photos/attente/:pid`
- `POST /api/carnets/:id/transfert` (§5.3)

Les routes existantes `/api/extraire`, `/api/image`, `/api/lire-photo` restent, protégées elles aussi par
le jeton Access.

**Modifications simultanées** : chaque recette a un numéro de `version`. Une modification envoie la
version lue ; si un autre membre a modifié entre-temps, le Worker répond **409** et la page affiche
« Cette recette a été modifiée par … entre-temps » avec un bouton pour recharger. Même principe pour le
brouillon de menu.

### 6.5 Côté pages

- `cuisine.js` garde ses fonctions de calcul (découpage d'ingrédients, saisons, affichage…), mais ses
  fonctions de données (`getRecipes`, `saveRecipes`, `getHistory`, `getPending`, `images`…) sont remplacées
  par des appels **asynchrones** à l'API, sur le **carnet courant**. Chaque page attend ces réponses et
  affiche un état de chargement puis une erreur lisible si le serveur ne répond pas.
- Un **sélecteur de carnet** dans la barre de navigation de chaque page (nom du carnet courant, liste des
  autres, « Gérer mes carnets »), et une page **Carnets** : créer, renommer, inviter, voir les membres,
  accepter ou refuser une invitation, quitter.
- L'export / import JSON du catalogue porte sur le carnet courant.

## 7. Laissé au constructeur

- Découpage précis des fichiers serveur (un module par ressource conseillé : `server/auth.js`,
  `server/carnets.js`, `server/recettes.js`…), identifiants (UUID comme aujourd'hui), index SQL.
- Bibliothèque de vérification du jeton (`jose` recommandé par la documentation Cloudflare) et mise en
  cache des clés publiques.
- Mise en page du sélecteur et de la page Carnets, dans le style bleu actuel (`cuisine.css`).
- Tests : vérification locale avec `wrangler dev` (D1 et R2 simulés en local) et un jeton Access simulé
  en développement **uniquement** (jamais actif en production).

## 8. Questions ouvertes

Aucune à ce stade (voir les choix marqués « choix de l'assistant » en §6, à valider par le propriétaire).

## 9. Déroulé et accords à demander au propriétaire

Chaque étape marquée 🔐 attend un « oui » explicite avant d'être faite, avec une explication de ce qui va
se passer.

1. Écrire et tester le code **en local** (aucun effet sur Cloudflare), commits sur la branche
   `claude/stockage-d1-r2` **sans la pousser**.
2. 🔐 Créer sur le compte Cloudflare les deux bases D1 et les deux espaces R2 (par l'assistant via les
   outils Cloudflare, ou par le propriétaire avec les instructions), puis appliquer le schéma SQL.
3. 🔐 Activer Cloudflare Access sur `workers.dev` et les prévisualisations, autoriser les adresses
   e-mail ; renseigner `TEAM_DOMAIN` et `POLICY_AUD`.
4. 🔐 Pousser la branche : Cloudflare construit une **prévisualisation** (données de test isolées).
   Le propriétaire teste : connexion, carnets, invitation d'un proche, transfert, toutes les pages.
5. 🔐 Ouvrir la pull request ; le propriétaire la fusionne lui-même → déploiement du site principal.
6. Le propriétaire transfère les recettes de son navigateur dans son carnet sur le site principal.
