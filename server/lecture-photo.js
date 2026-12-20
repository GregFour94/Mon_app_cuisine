// Lecture de recettes par l'IA (Claude).
// /api/lire-photo — appelée par le Worker (server/worker.js) :
//   GET  : indique si la lecture par l'IA est disponible (clé ANTHROPIC_API_KEY configurée).
//   POST { data, type } : envoie la photo (JPEG, PNG, WebP…) ou le PDF à Claude, qui en tire
//   une recette complète : nom, catégorie, saisons, repas, portions, temps, ingrédients, étapes.
// lireTexte() fait de même avec la description d'une publication (voir extraire.js).
import Anthropic from '@anthropic-ai/sdk';

// Modèles essayés dans l'ordre, du moins cher au plus capable : on ne passe au suivant
// que si la lecture est insuffisante (voir lireAvecCascade).
export const MODELES = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];
const NOMS = { 'claude-haiku-5-5': 'Haiku', 'claude-sonnet-5-5': 'Sonnet', 'claude-opus-5-5': 'Opus' };
export const nomModele = model => NOMS[model] || model;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_BYTES = 10 * 1024 * 1024;

const CATEGORIES = ['Entrée', 'Plat', 'Dessert', 'Boisson', 'Sauce', 'Accompagnement', 'Petit-déjeuner', 'Autre'];
const SEASONS = ['Printemps', 'Été', 'Automne', 'Hiver'];

// Forme exacte de la réponse attendue (sortie structurée).
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['lisible', 'message', 'titre', 'categorie', 'saisons', 'toute_annee', 'repas',
    'portions', 'preparation_min', 'cuisson_min', 'ingredients', 'etapes', 'notes'],
  properties: {
    lisible: { type: 'boolean', description: 'false si le document ne contient pas de recette lisible' },
    message: { type: 'string', description: 'Si lisible est false : pourquoi, en une phrase. Sinon chaîne vide.' },
    titre: { type: 'string' },
    categorie: { type: 'string', enum: CATEGORIES },
    saisons: { type: 'array', items: { type: 'string', enum: SEASONS } },
    toute_annee: { type: 'boolean' },
    repas: { type: 'array', items: { type: 'string', enum: ['midi', 'soir'] } },
    portions: { type: 'integer', description: '0 si inconnu' },
    preparation_min: { type: 'integer', description: '0 si inconnu' },
    cuisson_min: { type: 'integer', description: '0 si inconnu' },
    ingredients: { type: 'array', items: { type: 'string' } },
    etapes: { type: 'array', items: { type: 'string' } },
    notes: { type: 'string' }
  }
};

const SYSTEM = `Tu lis des recettes de cuisine pour l'application « Mon App Cuisine », à partir de photos (livre, fiche, écran, carnet manuscrit), de documents, ou du texte de la description d'une publication de réseau social (Instagram, TikTok, Facebook…).

Recopie fidèlement ce qui est écrit, en français :
- titre : le nom de la recette.
- ingredients : un ingrédient par élément, avec sa quantité et son unité telles qu'écrites (ex. « 200 g de farine », « 3 œufs », « 1 c. à soupe d'huile d'olive »).
- etapes : une étape par élément, dans l'ordre, sans numéro au début.
- portions, preparation_min, cuisson_min : les valeurs indiquées (temps convertis en minutes), 0 si rien n'est indiqué.
- notes : les conseils, variantes ou remarques présents sur le document ; chaîne vide sinon.

Déduis aussi, car le document ne le dit généralement pas :
- categorie : la catégorie qui convient le mieux.
- saisons : les saisons où les ingrédients principaux sont de saison en France (ex. potiron → Automne et Hiver ; tomates fraîches, courgettes → Été). Si la recette convient toute l'année (ingrédients de garde ou disponibles toute l'année), mets toute_annee à true et saisons à [].
- repas : « midi », « soir » ou les deux. Plat complet ou rapide à emporter → plutôt midi ; plat mijoté, soupe ou repas convivial → plutôt soir ; mets les deux quand la recette convient aux deux. Pour un dessert, une boisson ou un petit-déjeuner, mets les deux.

Pour une description de publication, range chaque passage à sa place, même sans titres de section ou avec des titres décorés (« 🛒 INGRÉDIENTS 👇 », « Ce qu'il te faut », « La recette », « Étape 1 », listes à puces ou numérotées, tout sur une seule ligne) :
- une liste d'aliments avec des quantités → ingredients ; une phrase qui dit quoi faire (couper, cuire, mélanger, enfourner…) → etapes, même si elle est numérotée ou suit directement les ingrédients ;
- si les ingrédients sont regroupés (« Pour la pâte », « Pour la sauce »), garde le groupe entre parenthèses à la fin de chaque ingrédient (ex. « 200 g de farine (pâte) ») ;
- les conseils, variantes, idées d'accompagnement, durée de conservation → notes ;
- le titre est le nom du plat, sans émojis ni formule d'accroche (« La meilleure… de ta vie 😍 » → « Tarte à la butternut ») ;
- écarte tout ce qui n'est pas la recette : hashtags, mentions (@…), invitations à s'abonner, liker, commenter, enregistrer ou partager, « lien en bio », codes promo, partenariats, émojis décoratifs.

N'invente ni ingrédient ni étape. Si une partie est illisible, recopie ce qui est lisible et signale-le dans notes. Si le document ne contient pas de recette, mets lisible à false et explique pourquoi dans message.`;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
});

export function onRequestGet({ env }) {
  return json({ ok: Boolean(env && env.ANTHROPIC_API_KEY) });
}

// Remet la réponse de Claude dans le format des recettes de l'application.
export function toRecipe(r) {
  const n = v => (Number.isInteger(v) && v > 0 ? String(v) : '');
  return {
    title: String(r.titre || '').trim(),
    category: CATEGORIES.includes(r.categorie) ? r.categorie : 'Autre',
    seasons: r.toute_annee ? [] : SEASONS.filter(s => (r.saisons || []).includes(s)),
    allYear: Boolean(r.toute_annee) || !(r.saisons || []).length,
    meals: ['midi', 'soir'].filter(m => (r.repas || []).includes(m)),
    servings: n(r.portions),
    prep: n(r.preparation_min),
    cook: n(r.cuisson_min),
    ingredients: (r.ingredients || []).map(i => String(i).trim()).filter(Boolean),
    steps: (r.etapes || []).map(s => String(s).trim()).filter(Boolean),
    notes: String(r.notes || '').trim()
  };
}

// Erreur de lecture avec le code HTTP à renvoyer et un message lisible.
class LectureError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Demande la lecture à un modèle. Renvoie { recipe } ou { error } (LectureError) ;
// lève directement les erreurs qui ne dépendent pas du modèle (clé, quota, réseau).
async function lireAvec(client, model, content) {
  let response;
  try {
    response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      // Sonnet et Opus peuvent passer la main à un autre modèle s'ils refusent ; Haiku n'a pas ce secours.
      ...(model === 'claude-haiku-5-5' ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content }]
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new LectureError(502, 'La clé ANTHROPIC_API_KEY est refusée : vérifie-la dans Cloudflare.');
    if (e instanceof Anthropic.RateLimitError) throw new LectureError(429, 'Trop de lectures en même temps : réessaie dans une minute.');
    if (e instanceof Anthropic.APIConnectionError) throw new LectureError(502, 'Impossible de joindre le service d\'IA : réessaie.');
    if (e instanceof Anthropic.BadRequestError) return { error: new LectureError(400, 'L\'IA n\'a pas pu ouvrir ce contenu : ' + e.message) };
    if (e instanceof Anthropic.APIError) return { error: new LectureError(502, 'Le service d\'IA a répondu avec une erreur (' + e.status + ').') };
    throw e;
  }
  if (response.stop_reason === 'refusal') return { error: new LectureError(422, 'L\'IA a refusé de lire ce contenu.') };
  if (response.stop_reason === 'max_tokens') return { error: new LectureError(422, 'La recette est trop longue pour être lue en une fois.') };
  const text = response.content.filter(b => b.type === 'text').map(b => b.text).join('');
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { return { error: new LectureError(502, 'La réponse de l\'IA est incomplète : réessaie.') }; }
  if (!parsed.lisible) return { error: new LectureError(422, parsed.message || 'Aucune recette trouvée dans ce contenu.') };
  return { recipe: toRecipe(parsed) };
}

// Une lecture suffit quand elle a un nom, des ingrédients et des étapes.
const suffisante = r => Boolean(r.title && r.ingredients.length && r.steps.length);

// Essaie les modèles dans l'ordre et s'arrête au premier qui lit la recette correctement.
// Renvoie { recipe, model, essais } ; si aucun ne la lit en entier, la lecture du dernier qui a
// répondu ; si aucun ne trouve de recette, lève l'erreur du dernier.
export async function lireAvecCascade(client, content) {
  let partielle = null;
  let erreur = null;
  const essais = [];
  for (const model of MODELES) {
    essais.push(model);
    const out = await lireAvec(client, model, content);
    if (out.recipe && suffisante(out.recipe)) return { recipe: out.recipe, model, essais };
    if (out.recipe) partielle = { recipe: out.recipe, model };
    else erreur = out.error;
    console.log('Lecture insuffisante avec ' + model + (out.error ? ' : ' + out.error.message : '') + ' ; modèle suivant.');
  }
  if (partielle) return { ...partielle, essais };
  throw erreur;
}

// Envoie le contenu (image, PDF ou texte) à Claude et renvoie { recipe, model, essais }.
async function lireRecette(env, content) {
  if (!env || !env.ANTHROPIC_API_KEY) {
    throw new LectureError(503, 'La lecture par l\'IA n\'est pas configurée : ajoute la clé ANTHROPIC_API_KEY dans Cloudflare.');
  }
  return lireAvecCascade(new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }), content);
}

export const lectureDisponible = env => Boolean(env && env.ANTHROPIC_API_KEY);

// Range le texte d'une publication (légende, description) en recette.
// contexte : { site, auteur, titre } pour aider l'IA ; lève une LectureError en cas d'échec.
export function lireTexte(env, texte, contexte = {}) {
  const entete = [
    'Voici la description d\'une publication' + (contexte.site ? ' ' + contexte.site : '') + (contexte.auteur ? ' de ' + contexte.auteur : '') + '.',
    contexte.titre ? 'Titre de la page : ' + contexte.titre : '',
    'Range cette recette et remplis tous les champs.'
  ].filter(Boolean).join('\n');
  return lireRecette(env, [{ type: 'text', text: entete + '\n\n<description>\n' + String(texte).slice(0, 20000) + '\n</description>' }]);
}

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'Requête invalide.' }, 400); }
  const type = String(body && body.type || '');
  const data = String(body && body.data || '').replace(/^data:[^,]*,/, '');
  const isPdf = type === 'application/pdf';
  if (!lectureDisponible(env)) return json({ error: 'La lecture par l\'IA n\'est pas configurée : ajoute la clé ANTHROPIC_API_KEY dans Cloudflare.' }, 503);
  if (!isPdf && !IMAGE_TYPES.includes(type)) return json({ error: 'Format non pris en charge : envoie une photo (JPEG, PNG, WebP) ou un PDF.' }, 415);
  if (!data || data.length * 0.75 > MAX_BYTES) return json({ error: 'Fichier vide ou trop lourd (10 Mo au maximum).' }, 413);
  const source = { type: 'base64', media_type: type, data };
  try {
    const { recipe, model, essais } = await lireRecette(env, [
      isPdf ? { type: 'document', source } : { type: 'image', source },
      { type: 'text', text: 'Lis cette recette et remplis tous les champs.' }
    ]);
    return json({ recipe, modele: nomModele(model), essais: essais.map(nomModele) });
  } catch (e) {
    if (e instanceof LectureError) return json({ error: e.message }, e.status);
    throw e;
  }
}
