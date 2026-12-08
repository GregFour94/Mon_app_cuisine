# Mise en service : carnets sur Cloudflare D1, R2 et Cloudflare Access

Ce guide décrit, dans l'ordre, ce qu'il faut faire sur le compte Cloudflare pour que le site
utilise la base de données (D1), l'espace photos (R2) et la connexion par e-mail (Access).
Chaque étape se fait **après accord du propriétaire du compte**. Tant qu'elles ne sont pas faites,
le site principal continue de tourner avec l'ancienne version : rien ne change pour lui.

> Important : la nouvelle version **exige une connexion** (Cloudflare Access) et une **base D1**.
> Ne fusionner la pull request qu'une fois les étapes 1 à 4 terminées et la prévisualisation testée.

## 1. Créer les deux bases de données D1

Tableau de bord Cloudflare → **Storage & Databases** → **D1 SQL Database** → **Create**.

| Nom à donner | Sert à |
|---|---|
| `mon-app-cuisine` | le site principal (tes vraies recettes) |
| `mon-app-cuisine-preview` | les prévisualisations des branches (données de test) |

Après chaque création, Cloudflare affiche un **Database ID** (une longue suite de lettres et de chiffres).
Note les deux identifiants : ils vont dans `wrangler.jsonc` à la place de `"a-remplir"`
(`d1_databases` pour la production, `previews.d1_databases` pour les prévisualisations).

En ligne de commande, c'est équivalent : `npx wrangler d1 create mon-app-cuisine`, puis
`npx wrangler d1 create mon-app-cuisine-preview`.

## 2. Créer les deux espaces photos R2

Tableau de bord → **R2 Object Storage** → **Create bucket**.

| Nom à donner | Sert à |
|---|---|
| `mon-app-cuisine-photos` | les photos du site principal |
| `mon-app-cuisine-photos-preview` | les photos des prévisualisations |

La première fois, Cloudflare demande d'**activer R2** (un moyen de paiement est demandé, mais
l'offre gratuite couvre largement un usage personnel : 10 Go et des millions d'opérations par mois).
Les espaces restent **privés** : ne pas activer d'accès public, les photos passent par le site, qui
vérifie à chaque fois que la personne est membre du carnet.

## 3. Créer les tables dans les deux bases

Le schéma est dans `migrations/0001_carnets.sql`. Pour l'appliquer, une fois les identifiants
reportés dans `wrangler.jsonc` :

```
npx wrangler d1 migrations apply mon-app-cuisine --remote
npx wrangler d1 migrations apply mon-app-cuisine-preview --remote
```

Sans ordinateur configuré, on peut aussi ouvrir chaque base dans le tableau de bord
(**Console**) et y coller le contenu du fichier.

## 4. Activer la connexion par e-mail (Cloudflare Access)

1. **Workers & Pages** → `mon-app-cuisine` → **Settings** → **Domains & Routes**.
2. Sur la ligne `workers.dev` : **Enable Cloudflare Access**. Faire de même sur **Preview URLs**.
3. **Manage Cloudflare Access** : dans la règle d'accès, indiquer les **adresses e-mail autorisées**
   (la tienne, puis celles des proches que tu inviteras). Chaque personne se connecte avec un code
   reçu par e-mail.
4. Relever deux informations dans **Zero Trust** → **Access** → **Applications** :
   - le **domaine de l'équipe**, de la forme `https://<équipe>.cloudflareaccess.com` ;
   - l'**Application Audience (AUD) Tag** de chacune des deux applications (workers.dev et
     prévisualisations).
5. Les reporter dans `wrangler.jsonc`, **à deux endroits** : le bloc `vars` du haut (site principal) et le
   bloc `previews.vars` (prévisualisations), qui n'hérite pas du premier :
   `"TEAM_DOMAIN": "https://<équipe>.cloudflareaccess.com"` et
   `"POLICY_AUD": "<aud workers.dev>,<aud prévisualisations>"` (séparés par une virgule).

Le site vérifie lui-même la signature de chaque connexion : une requête qui ne passe pas par
Cloudflare Access est refusée (« Connexion requise »).

## 5. La clé de l'IA

Rien à faire de nouveau : le secret `ANTHROPIC_API_KEY` reste nécessaire, sur le Worker et dans les
Previews, comme aujourd'hui.

## 6. Tester la prévisualisation

Pousser la branche : Cloudflare construit une prévisualisation qui utilise la base et l'espace
**-preview**. À vérifier :
- connexion par e-mail, puis « Mon carnet » apparaît dans le sélecteur en haut des pages ;
- enregistrer, importer, valider, générer un menu ;
- page **Carnets** : créer « Maison », inviter un proche (autorisé à l'étape 4), qu'il accepte ;
- le proche voit les mêmes recettes et le même menu de la semaine.

## 7. Mettre en service et transférer tes recettes

1. Fusionner la pull request : Cloudflare déploie le site principal.
2. Ouvrir le site principal **dans le navigateur où sont tes recettes actuelles**.
3. Un bandeau « Tes recettes enregistrées dans ce navigateur » propose de les **transférer** dans le
   carnet affiché. Le transfert peut être relancé sans créer de doublons.
4. Vérifier dans **Toutes mes recettes** que tout est là (photos comprises), **puis seulement**
   cliquer sur « Effacer les données de ce navigateur ».
5. Recommencer sur chaque autre navigateur ou appareil qui contenait des recettes.
