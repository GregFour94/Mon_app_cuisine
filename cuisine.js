// Données et utilitaires communs aux pages cuisine.
// Les données sont gardées par le serveur (Cloudflare D1 et R2), dans le carnet choisi
// (voir Cuisine.store). Le navigateur ne garde que le mode d'import préféré et le dernier carnet choisi.
const Cuisine = (() => {
  const KEYS = {
    importMode: 'mon-app-cuisine-mode-import',
    carnet: 'mon-app-cuisine-carnet',
    // Anciennes données gardées dans le navigateur avant le passage au serveur (voir Cuisine.legacy).
    recipes: 'mon-app-cuisine-recettes',
    history: 'mon-app-cuisine-historique',
    draft: 'mon-app-cuisine-menu-brouillon',
    pending: 'mon-app-cuisine-a-valider'
  };
  const CATEGORIES = ['Entrée', 'Plat', 'Dessert', 'Boisson', 'Sauce', 'Accompagnement', 'Petit-déjeuner', 'Autre'];
  const SEASONS = ['Printemps', 'Été', 'Automne', 'Hiver'];
  const MEALS = { midi: 'Midi', soir: 'Soir' };

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function newId() {
    return crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  function lines(text) {
    return String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
  }

  function normalize(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/œ/g, 'oe').replace(/æ/g, 'ae');
  }

  // ---- Ingrédients découpés : { text, quantity, unit, name } ----
  // text garde la ligne telle qu'elle a été écrite ; quantity est un nombre (ou null),
  // unit une unité normalisée (ou '') et name le reste (« farine », « huile d'olive »).
  const NUMBER_WORDS = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, demi: 0.5, 'demie': 0.5 };
  const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };
  // [unité affichée, expression qui la reconnaît]
  const UNITS = [
    ['kg', /^(kg|kilos?|kilogrammes?)\b/i],
    ['mg', /^mg\b/i],
    ['g', /^(g|gr|grammes?)\b\.?/i],
    ['cl', /^cl\b/i],
    ['ml', /^ml\b/i],
    ['dl', /^dl\b/i],
    ['l', /^(l|litres?)\b/i],
    ['c. à soupe', /^(c\.?\s*à\s*s(oupe)?\.?|c\.?\s*a\s*s(oupe)?\.?|càs|cas|cs|cuil(l[eè]re)?s?\.?\s*à\s*soupe|cuillères?\s+à\s+soupe)(?=\s|$|\b)/i],
    ['c. à café', /^(c\.?\s*à\s*c(afé)?\.?|c\.?\s*a\s*c(afe)?\.?|càc|cac|cc|cuil(l[eè]re)?s?\.?\s*à\s*café|cuillères?\s+à\s+café)(?=\s|$|\b)/i],
    ['pincée', /^pincées?\b/i], ['sachet', /^sachets?\b/i], ['tranche', /^tranches?\b/i],
    ['gousse', /^gousses?\b/i], ['boîte', /^bo[iî]tes?\b/i], ['pot', /^pots?\b/i],
    ['verre', /^verres?\b/i], ['bol', /^bols?\b/i], ['botte', /^bottes?\b/i],
    ['brin', /^brins?\b/i], ['feuille', /^feuilles?\b/i], ['tasse', /^tasses?\b/i],
    ['poignée', /^poignées?\b/i], ['branche', /^branches?\b/i], ['bouquet', /^bouquets?\b/i],
    ['cube', /^cubes?\b/i], ['paquet', /^paquets?\b/i], ['rouleau', /^rouleaux?\b/i],
    ['barquette', /^barquettes?\b/i], ['filet', /^filets?\b/i], ['noix', /^noix\b/i],
    ['morceau', /^morceaux?\b/i], ['cuillère', /^cuill[eè]res?\b/i]
  ];

  function parseIngredient(line) {
    const text = String(line || '').replace(/^[-•*·–]\s*/, '').trim();
    let rest = text;
    let quantity = null;
    const num = rest.match(/^(\d+(?:[.,]\d+)?)(?:\s*([½¼¾⅓⅔⅛])|\s+(\d+)\/(\d+)|\/(\d+))?(?:\s*(?:-|à)\s*\d+(?:[.,]\d+)?)?\s*/);
    if (num) {
      quantity = parseFloat(num[1].replace(',', '.'));
      if (num[2]) quantity += FRACTIONS[num[2]];
      if (num[3]) quantity += Number(num[3]) / Number(num[4]);
      if (num[5]) quantity = quantity / Number(num[5]);
      rest = rest.slice(num[0].length);
    } else if (FRACTIONS[rest[0]]) {
      quantity = FRACTIONS[rest[0]];
      rest = rest.slice(1).trim();
    } else {
      const word = rest.match(/^(une?\s+demie?|[a-zéè]+)\s+/i);
      const key = word && normalize(word[1]).replace(/\s+/g, ' ');
      if (word && (key === 'un demi' || key === 'une demie' || key === 'une demi')) { quantity = 0.5; rest = rest.slice(word[0].length); }
      else if (word && NUMBER_WORDS[key] !== undefined) { quantity = NUMBER_WORDS[key]; rest = rest.slice(word[0].length); }
    }
    let unit = '';
    if (quantity !== null) {
      for (const [label, re] of UNITS) {
        const m = rest.match(re);
        if (m) { unit = label; rest = rest.slice(m[0].length).trim(); break; }
      }
    }
    const name = rest.replace(/^(de\s+|d['’]\s*)/i, '').trim();
    return { text, quantity, unit, name: name || text };
  }

  function cleanIngredient(i) {
    if (i && typeof i === 'object') {
      const parsed = parseIngredient(i.text || [i.quantity, i.unit, i.name].filter(x => x !== null && x !== undefined && x !== '').join(' '));
      return {
        text: parsed.text,
        quantity: typeof i.quantity === 'number' && isFinite(i.quantity) ? i.quantity : parsed.quantity,
        unit: typeof i.unit === 'string' ? i.unit : parsed.unit,
        name: i.name ? String(i.name) : parsed.name
      };
    }
    return parseIngredient(i);
  }

  const ingredientTexts = recipe => recipe.ingredients.map(i => i.text);

  // Quantité lisible : 0,5 → ½ ; 1,25 → 1 ¼ ; 333,3 g → 335 g.
  function formatQuantity(q, unit) {
    if (q === null || q === undefined) return '';
    if (['g', 'ml', 'mg'].includes(unit) && q >= 20) return String(Math.round(q / 5) * 5);
    const whole = Math.floor(q);
    const frac = q - whole;
    const known = [[0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾']].find(([v]) => Math.abs(frac - v) < 0.04);
    if (!['kg', 'l', 'cl', 'dl'].includes(unit) && q < 20 && known) return (whole ? whole + ' ' : '') + known[1];
    if (frac < 0.04 || frac > 0.96) return String(Math.round(q));
    return String(Math.round(q * 10) / 10).replace('.', ',');
  }

  // Quantité affichée d'un ingrédient (avec son unité) pour factor fois la recette.
  // Renvoie '' quand l'ingrédient n'a pas de quantité (« sel, poivre »).
  function ingredientAmount(ing, factor = 1) {
    if (ing.quantity === null) return '';
    let q = ing.quantity * factor;
    let unit = ing.unit;
    // 1000 g → 1 kg, 100 cl → 1 l, 1000 ml → 1 l
    const up = { g: [1000, 'kg'], ml: [1000, 'l'], cl: [100, 'l'] }[unit];
    if (up && q >= up[0]) { q /= up[0]; unit = up[1]; }
    if (unit && !/^(k?g|mg|c?l|ml|dl|c\. à .+|noix)$/.test(unit) && q > 1 && !/[sx]$/.test(unit)) unit += unit.endsWith('eau') ? 'x' : 's';
    return formatQuantity(q, unit) + (unit ? ' ' + unit : '');
  }

  // Remet une recette (saisie, ancienne version ou import) dans un format propre.
  function cleanRecipe(r) {
    return {
      id: r.id ? String(r.id) : newId(),
      title: String(r.title || '').trim(),
      category: CATEGORIES.includes(r.category) ? r.category : 'Autre',
      seasons: Array.isArray(r.seasons) ? r.seasons.filter(s => SEASONS.includes(s)) : [],
      meals: Array.isArray(r.meals) ? Object.keys(MEALS).filter(m => r.meals.includes(m)) : [],
      servings: r.servings ? String(r.servings) : '',
      prep: r.prep ? String(r.prep) : '',
      cook: r.cook ? String(r.cook) : '',
      ingredients: (Array.isArray(r.ingredients) ? r.ingredients : lines(r.ingredients))
        .map(cleanIngredient).filter(i => i.text),
      steps: Array.isArray(r.steps) ? r.steps.map(String) : lines(r.steps),
      source: r.source ? String(r.source) : '',
      sourcePlatform: r.sourcePlatform ? String(r.sourcePlatform) : '',
      sourceAuthor: r.sourceAuthor ? String(r.sourceAuthor) : '',
      importedAt: r.importedAt || undefined,
      image: Boolean(r.image),
      notes: r.notes ? String(r.notes) : '',
      createdAt: r.createdAt || new Date().toISOString(),
      updatedAt: r.updatedAt || undefined
    };
  }

  // Saison météorologique : printemps = mars-mai, été = juin-août, etc.
  function seasonOf(date) {
    const m = date.getMonth();
    if (m >= 2 && m <= 4) return 'Printemps';
    if (m >= 5 && m <= 7) return 'Été';
    if (m >= 8 && m <= 10) return 'Automne';
    return 'Hiver';
  }

  function fitsSeason(recipe, season) {
    return !recipe.seasons.length || recipe.seasons.includes(season);
  }

  function seasonsLabel(recipe) {
    return recipe.seasons.length && recipe.seasons.length < SEASONS.length ? recipe.seasons.join(', ') : 'Toute l\'année';
  }

  // Repas : aucune case cochée = la recette convient au midi comme au soir.
  function fitsMeal(recipe, meal) {
    return !recipe.meals || !recipe.meals.length || recipe.meals.includes(meal);
  }

  function mealsLabel(recipe) {
    return recipe.meals && recipe.meals.length === 1 ? MEALS[recipe.meals[0]] : 'Midi et soir';
  }

  function totalTime(recipe) {
    return (Number(recipe.prep) || 0) + (Number(recipe.cook) || 0);
  }

  // Lundi de la semaine à venir (toujours strictement après la date donnée).
  function nextMonday(from = new Date()) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    const diff = (8 - d.getDay()) % 7 || 7;
    d.setDate(d.getDate() + diff);
    return d;
  }

  function isoDate(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function parseIsoDate(s) {
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }

  function formatDate(d, opts = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) {
    return d.toLocaleDateString('fr-FR', opts);
  }

  function plural(n, word) {
    return n + ' ' + word + (n > 1 ? 's' : '');
  }

  // ---- Liste de courses ----
  // Clé de regroupement d'un nom d'ingrédient : sans majuscules, accents ni pluriels, et sans les
  // précisions (après une virgule, entre parenthèses, « en dés », « émincé »…). Deux noms qui donnent
  // la même clé sont additionnés : « Pommes de terre, épluchées » et « pomme de terre ».
  const PREPARATION = /^(emince|hache|rape|coupe|epluche|pele|cisele|concasse|fondu|ramolli|mou|tiede|egoutte|lave|finement|grossierement|frais|fraiche)(e|s|es)?$/;
  function shoppingKey(name) {
    let s = normalize(name).replace(/[’`]/g, "'").replace(/\([^)]*\)/g, ' ').split(/[,;:]/)[0];
    s = s.replace(/\s(en|pour|a temperature|a la temperature)\s.*$/, '');
    s = s.replace(/[^a-z0-9' -]/g, ' ').replace(/\s+/g, ' ').trim();
    const LEADING = /^(de |du |des |d'|la |le |les |l')\s*/;
    while (LEADING.test(s)) s = s.replace(LEADING, '');
    const words = s.split(' ').filter(Boolean);
    return words
      .filter((w, i) => i === 0 || !PREPARATION.test(w))
      .map(w => (w.length > 3 && /[sx]$/.test(w) ? w.slice(0, -1) : w))
      .join(' ');
  }

  // Nom affiché : le nom tel qu'écrit, sans les précisions, avec une majuscule.
  function shoppingName(name) {
    const s = String(name || '').replace(/\([^)]*\)/g, ' ').split(/[,;:]/)[0]
      .replace(/\s(pour|à température|à la température)\s.*$/i, '').replace(/\s+/g, ' ').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // « sel, poivre » : deux ingrédients. Mais « oignon, émincé » ou « beurre, pour le moule » :
  // un seul, la suite n'est qu'une précision (participe, « pour… », « en… »).
  function shoppingParts(name) {
    const parts = String(name || '').split(',').map(p => p.trim()).filter(Boolean);
    const out = parts.slice(0, 1);
    for (const p of parts.slice(1)) {
      const first = p.split(/\s+/)[0];
      const detail = /(é|ée|és|ées)$/i.test(first) || PREPARATION.test(normalize(first))
        || /^(pour|en|à|a|au|aux|bien|selon|environ|facultatif|facultative|si|ou)$/i.test(first) || /\d/.test(p);
      if (detail) break;
      out.push(p);
    }
    return out;
  }

  // Unités converties pour pouvoir être additionnées : masses en g, volumes en ml.
  const UNIT_BASE = { kg: ['g', 1000], g: ['g', 1], mg: ['g', 0.001], l: ['ml', 1000], dl: ['ml', 100], cl: ['ml', 10], ml: ['ml', 1] };
  // Unités de mesure : on garde la quantité exacte. Tout le reste s'achète à la pièce
  // (oignon, gousse, cube, sachet…) : arrondi au-dessus (½ poulet → 1).
  const MEASURED = /^(g|ml|c\. à .+|cuillère|pincée|verre|tasse|bol|noix)$/;

  // Commerces de la liste de courses, dans l'ordre du parcours. Tout ce qui n'est pas reconnu
  // va au supermarché. Les mots sont comparés sans accents ni pluriels, mot entier.
  const SHOPS = ['Boucher / charcutier', 'Poissonnier', 'Légumes', 'Fruits', 'Herbes', 'Épices', 'Supermarché'];
  // Mots séparés par des virgules ; une expression (« pomme de terre ») compte comme un seul mot.
  const SHOP_WORDS = [
    ['Poissonnier', 'poisson, saumon, cabillaud, thon, colin, lieu, merlu, sole, dorade, daurade, bar, loup, maquereau, sardine, ' +
      'truite, haddock, eglefin, morue, lotte, raie, turbot, fletan, merlan, rouget, anchois, crevette, gamba, moule, huitre, ' +
      'coque, palourde, saint jacques, calamar, encornet, seiche, poulpe, crabe, homard, langoustine, langouste, bulot, ' +
      'bigorneau, tourteau, fruit de mer'],
    ['Boucher / charcutier', 'viande, boeuf, veau, porc, agneau, mouton, poulet, poule, dinde, canard, lapin, pintade, caille, ' +
      'chapon, oie, magret, steak, bavette, entrecote, faux filet, filet mignon, cote, cotelette, escalope, roti, gigot, epaule, ' +
      'jarret, joue, paleron, macreuse, onglet, hampe, tournedos, lardon, jambon, bacon, pancetta, chorizo, saucisse, saucisson, ' +
      'merguez, chipolata, boudin, andouille, andouillette, rillette, terrine, pate de campagne, foie, rognon, poitrine, echine, ' +
      'travers, cuisse, aiguillette, coppa, bresaola, speck, lard, gesier, chair a saucisse'],
    ['Légumes', 'legume, pomme de terre, patate, carotte, poireau, oignon, echalote, ail, celeri, courgette, aubergine, poivron, ' +
      'tomate, concombre, salade, laitue, mache, roquette, epinard, chou, brocoli, haricot vert, haricot, petits pois, navet, ' +
      'radis, betterave, panais, topinambour, fenouil, artichaut, asperge, endive, blette, cresson, champignon, cepe, girolle, ' +
      'potiron, potimarron, citrouille, courge, butternut, avocat, gingembre, oseille'],
    ['Fruits', 'fruit, pomme, poire, banane, orange, citron, lime, clementine, mandarine, pamplemousse, fraise, framboise, ' +
      'myrtille, mure, cassis, groseille, cerise, abricot, peche, nectarine, prune, mirabelle, quetsche, raisin, figue, kiwi, ' +
      'ananas, mangue, melon, pasteque, grenade, litchi, kaki, rhubarbe, coing'],
    ['Herbes', 'herbe, fines herbes, herbes de provence, bouquet garni, persil, basilic, laurier, origan, romarin, thym, ' +
      'ciboulette, coriandre, menthe, aneth, cerfeuil, estragon, sauge, marjolaine, sarriette, citronnelle, verveine, liveche'],
    ['Épices', 'epice, quatre epices, cumin, piment, paprika, poivre, baie rose, muscade, cannelle, curcuma, curry, safran, ' +
      'cardamome, clou de girofle, girofle, anis, anis etoile, badiane, vanille, gingembre en poudre, gingembre moulu, ' +
      'coriandre en poudre, coriandre moulue, graines de coriandre, ras el hanout, garam masala, colombo, tandoori, cayenne, ' +
      'espelette, fenugrec, sumac, zaatar, carvi, fenouil en grains, graines de fenouil, cinq epices, mélange d epices']
  ];
  // Au supermarché, même si le mot évoque un produit frais : ce qui est préparé ou en bouteille
  // (« sauce au poivre », « bouillon aux herbes »)…
  const SUPER_WORDS = 'jus, confiture, sirop, coulis, concentre, lait de coco, huile, vinaigre, bouillon, fond, graisse, sauce, ' +
    'extrait, arome, compote, puree, surimi, sucre vanille, tomate pelee, pois chiche, lentille, haricot blanc, haricot rouge, flageolet';
  // … et ce qui est en conserve, sec ou surgelé — sauf les herbes et les épices (« origan séché », « cumin en poudre »).
  const FORM_WORDS = 'boite, conserve, bocal, surgele, surgelee, seche, sechee, sec, poudre, moulu, moulue, grain, graine';
  // Mots sans accents ni pluriels (« Pommes de Terre » → pomme de terre).
  const shopWords = text => normalize(text).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
    .map(w => (w.length > 3 && /[sx]$/.test(w) ? w.slice(0, -1) : w));
  const toTerms = words => words.split(',').map(t => ' ' + shopWords(t).join(' ') + ' ');
  const SHOP_TERMS = SHOP_WORDS.map(([shop, words]) => [shop, toTerms(words)]);
  const SUPER_TERMS = toTerms(SUPER_WORDS);
  const FORM_TERMS = toTerms(FORM_WORDS);

  // Commerce d'un ingrédient. Dans chaque cas, l'expression la plus longue l'emporte :
  // « pomme de terre » (légumes) plutôt que « pomme » (fruits), « coriandre en poudre » (épices) plutôt que « coriandre ».
  function shopOf(name) {
    const text = ' ' + shopWords(name).join(' ') + ' ';
    const longest = terms => terms.filter(t => text.includes(t)).sort((a, b) => b.length - a.length)[0] || '';
    if (longest(SUPER_TERMS)) return 'Supermarché';
    const best = shops => shops.map(([shop, terms]) => [shop, longest(terms)]).filter(x => x[1])
      .sort((a, b) => b[1].length - a[1].length)[0];
    const spice = best(SHOP_TERMS.filter(([shop]) => shop === 'Herbes' || shop === 'Épices'));
    if (spice) return spice[0];
    if (longest(FORM_TERMS)) return 'Supermarché';
    const fresh = best(SHOP_TERMS.filter(([shop]) => shop !== 'Herbes' && shop !== 'Épices'));
    return fresh ? fresh[0] : 'Supermarché';
  }

  // Ce qu'on a toujours à la maison : l'eau (mais pas « eau de fleur d'oranger »), l'huile, le sel
  // (« gros sel » aussi, mais pas « fleur de sel ») et le poivre (mais pas « poivre de Sichuan »).
  const SPECIAL_PEPPER = ['sichuan', 'timut', 'long', 'cubebe', 'rose'];
  function alwaysAtHome(name) {
    const w = shopWords(name);
    return w[0] === 'huile' || (w[0] === 'eau' && !w.includes('de')) || w[0] === 'sel' || (w[0] === 'gro' && w[1] === 'sel')
      || (w[0] === 'poivre' && !w.some(x => SPECIAL_PEPPER.includes(x)));
  }

  // Liste de courses de plusieurs menus validés. Chaque recette du menu compte pour ses portions :
  // une recette pour 4 prévue pour 2 portions compte pour moitié. Renvoie
  // { items: [{ key, name, amount, shop, recipes }], missing: [titres supprimés], unscaled: [titres sans nombre de personnes],
  // skipped: [eau, huile… non affichés] }.
  function shoppingList(menus, recipes) {
    const byId = new Map(recipes.map(r => [r.id, r]));
    const groups = new Map();
    const missing = new Set();
    const unscaled = new Set();
    const skipped = new Set();
    menus.forEach(menu => (menu.items || []).forEach(it => {
      const r = byId.get(it.recipeId);
      if (!r) { missing.add(it.title || 'Recette supprimée'); return; }
      const base = parseFloat(String(r.servings || '').replace(',', '.')) || 0;
      if (!base) unscaled.add(r.title);
      const factor = base && it.servings ? it.servings / base : 1;
      (r.ingredients || []).forEach(ing => shoppingParts(ing.name || ing.text).forEach((part, n) => {
        const key = shoppingKey(part);
        if (!key) return;
        if (alwaysAtHome(part)) { skipped.add(shoppingName(part)); return; }
        let g = groups.get(key);
        if (!g) { g = { key, names: new Map(), shops: new Map(), amounts: new Map(), recipes: new Set() }; groups.set(key, g); }
        const shown = shoppingName(part);
        g.names.set(shown, (g.names.get(shown) || 0) + 1);
        g.shops.set(shopOf(part), (g.shops.get(shopOf(part)) || 0) + 1);
        g.recipes.add(r.title);
        // La quantité ne vaut que pour le premier ingrédient de la ligne.
        if (n > 0 || ing.quantity === null || ing.quantity === undefined) return;
        const [unit, mult] = UNIT_BASE[ing.unit] || [ing.unit || '', 1];
        g.amounts.set(unit, (g.amounts.get(unit) || 0) + ing.quantity * factor * mult);
      }));
    }));
    const items = [...groups.values()].map(g => {
      // Le nom le plus souvent écrit, et à égalité le plus court.
      const name = [...g.names.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
      const amount = [...g.amounts.entries()]
        .map(([unit, q]) => ingredientAmount({ quantity: MEASURED.test(unit) ? q : Math.ceil(q - 1e-9), unit }))
        .join(' + ');
      // Le commerce le plus souvent trouvé pour ce nom (« thon » frais ou « thon en boîte »).
      const shop = [...g.shops.entries()].sort((a, b) => b[1] - a[1] || SHOPS.indexOf(a[0]) - SHOPS.indexOf(b[0]))[0][0];
      return { key: g.key, name, amount, shop, recipes: [...g.recipes].sort((a, b) => a.localeCompare(b, 'fr')) };
    }).sort((a, b) => a.key.localeCompare(b.key, 'fr'));
    return { items, missing: [...missing], unscaled: [...unscaled], skipped: [...skipped].sort((a, b) => a.localeCompare(b, 'fr')) };
  }

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    node.append(...children);
    return node;
  }

  // Contenu de la fiche détaillée d'une recette (pour les fenêtres de consultation).
  function recipeDetail(r) {
    const parts = [];
    if (r.image) {
      const img = el('img', { className: 'detail-photo', alt: 'Photo de ' + r.title });
      fillImage(img, 'recettes', r.id);
      parts.push(img);
    }
    parts.push(
      el('h2', { textContent: r.title }),
      el('div', { className: 'meta', textContent: [r.category, seasonsLabel(r), mealsLabel(r), r.servings ? r.servings + ' personnes' : '',
        r.prep ? 'préparation ' + r.prep + ' min' : '', r.cook ? 'cuisson ' + r.cook + ' min' : ''].filter(Boolean).join(' · ') })
    );
    if (r.ingredients.length) {
      const base = Number(r.servings) || 0;
      const list = el('ul', { className: 'ingredients' });
      const renderList = people => list.replaceChildren(...r.ingredients.map(i => {
        const amount = ingredientAmount(i, base && people ? people / base : 1);
        const link = i.unit ? (/^[aeiouyhéèêâîôûœ]/i.test(i.name) ? " d'" : ' de ') : ' ';
        return el('li', {}, amount ? [el('b', { textContent: amount }), link + i.name] : [i.text]);
      }));
      const head = [el('h3', { textContent: 'Ingrédients' })];
      if (base && r.ingredients.some(i => i.quantity !== null)) {
        let people = base;
        const count = el('b', { textContent: people });
        const step = d => () => { people = Math.max(1, people + d); count.textContent = people; renderList(people); };
        head.push(el('div', { className: 'portions' }, [
          'Pour ',
          el('button', { type: 'button', className: 'btn small', textContent: '−', ariaLabel: 'Une personne de moins', onclick: step(-1) }),
          count,
          el('button', { type: 'button', className: 'btn small', textContent: '+', ariaLabel: 'Une personne de plus', onclick: step(1) }),
          ' personnes'
        ]));
      }
      renderList(base);
      parts.push(...head, list);
    }
    if (r.steps.length) {
      parts.push(el('h3', { textContent: 'Étapes' }), el('ol', {}, r.steps.map(s => el('li', { textContent: s }))));
    }
    if (r.source || r.sourceAuthor || r.sourcePlatform) {
      const info = [r.sourcePlatform, r.sourceAuthor, r.importedAt ? 'importée le ' + formatDate(new Date(r.importedAt), { day: 'numeric', month: 'long', year: 'numeric' }) : '']
        .filter(Boolean).join(' · ');
      parts.push(el('h3', { textContent: 'Source' }));
      if (info) parts.push(el('p', { className: 'meta', textContent: info }));
      if (r.source) parts.push(/^https?:\/\//i.test(r.source)
        ? el('a', { href: r.source, target: '_blank', rel: 'noopener', className: 'source-link', textContent: r.source })
        : el('p', { textContent: r.source }));
    }
    if (r.notes) {
      parts.push(el('h3', { textContent: 'Notes' }), el('p', { className: 'notes', textContent: r.notes }));
    }
    return parts;
  }

  // ---- Recettes importées en attente de validation ----
  // Chaque élément : { id, origin: 'fichier' | 'lien' | 'compte', platform, fileName, hasImage,
  //   collection, importedAt, allYear, recipe } ; recipe suit le format de cleanRecipe.
  // Prépare un élément à partir de ce que la page d'import a trouvé (image = photo en data URL).
  function newPendingItem(it) {
    return {
      origin: it.origin, platform: it.platform || '', fileName: it.fileName || '',
      hasImage: false, collection: it.collection || '', note: it.note || '',
      importedAt: new Date().toISOString(), allYear: Boolean((it.aiFilled || it.fromTemplate) && it.allYear), aiFilled: Boolean(it.aiFilled),
      // La saison et le repas ne sont repris que s'ils viennent de la lecture par l'IA ou d'une
      // fiche modèle remplie ; sinon ils restent à choisir à la validation.
      recipe: { ...cleanRecipe({ category: 'Plat', ...it.recipe }),
        ...(it.aiFilled || it.fromTemplate ? {} : { seasons: [], meals: [] }) }
    };
  }

  // Récupère le contenu de plusieurs recettes en attente (3 liens à la fois) et les enregistre.
  // onProgress(faites, total) est appelé après chaque lien ; renvoie le nombre de réussites.
  async function fillPendingMany(ids, onProgress) {
    const byId = new Map((await store.listPending()).map(p => [p.id, p]));
    const queue = ids.slice();
    let done = 0;
    let ok = 0;
    const worker = async () => {
      while (queue.length) {
        const p = byId.get(queue.shift());
        if (p && p.recipe.source) {
          try {
            await fillPendingFromLink(p);
            ok++;
          } catch (e) {
            p.note = 'Récupération automatique impossible : ' + e.message + ' Complète la recette à la main.';
          }
          await store.savePending(p).catch(() => null);
        }
        done++;
        if (onProgress) onProgress(done, ids.length);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return ok;
  }

  // Une recette importée est prête quand le nom, la saison et le repas ont été choisis.
  function pendingMissing(p) {
    const missing = [];
    if (!p.recipe.title.trim()) missing.push('nom');
    if (!p.allYear && !p.recipe.seasons.length) missing.push('saison');
    if (!p.recipe.meals.length) missing.push('repas');
    return missing;
  }

  const getImportMode = () => read(KEYS.importMode, '');
  const saveImportMode = mode => write(KEYS.importMode, mode);

  const PLATFORMS = {
    instagram: { label: 'Instagram', hosts: ['instagram.com'], post: /instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/[\w-]+/i },
    tiktok: { label: 'TikTok', hosts: ['tiktok.com', 'tiktokv.com'], post: /tiktok(?:v)?\.com\/.*(?:video|share)\/\w+|vm\.tiktok\.com\/\w+/i },
    pinterest: { label: 'Pinterest', hosts: ['pinterest.', 'pin.it'], post: /pinterest\.[a-z.]+\/pin\/[\w-]+|pin\.it\/\w+/i },
    facebook: { label: 'Facebook', hosts: ['facebook.com', 'fb.watch'], post: /facebook\.com\/.+|fb\.watch\/\w+/i },
    youtube: { label: 'YouTube', hosts: ['youtube.com', 'youtu.be'], post: /youtube\.com\/(?:watch|shorts)|youtu\.be\/\w+/i }
  };

  function platformOf(url) {
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
    const key = Object.keys(PLATFORMS).find(k => PLATFORMS[k].hosts.some(h => host.includes(h)));
    return key || 'site';
  }

  function platformLabel(key, url) {
    if (PLATFORMS[key]) return PLATFORMS[key].label;
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return 'Site web'; }
  }

  // Devine un nom de recette à partir de l'adresse d'un site (ex. .../recette_tarte-tatin_12345.aspx).
  function titleFromUrl(url) {
    let path = '';
    try { path = decodeURIComponent(new URL(url).pathname); } catch (e) { return ''; }
    const parts = path.split('/').filter(Boolean)
      .map(p => p.replace(/\.(html?|aspx|php)$/i, '').replace(/^recettes?[_-]/i, '').replace(/^\d+[_-]/, '').replace(/[_-]\d+$/, ''))
      .filter(p => /[a-z]/i.test(p) && !/^\d+$/.test(p) && !/^(recettes?|recipes?|fr|en|www)$/i.test(p));
    const slug = parts.sort((a, b) => b.length - a.length)[0] || '';
    const words = slug.replace(/[-_+]+/g, ' ').trim();
    return words.length > 3 ? words.charAt(0).toUpperCase() + words.slice(1) : '';
  }

  // Durée en minutes à partir d'un texte comme « 1 h 30 », « 45 min » ou « 1h ».
  function minutesIn(text) {
    const m = String(text).match(/(\d+)\s*h(?:eures?)?\s*(\d+)?|(\d+)\s*min/i);
    if (!m) return '';
    return m[3] ? m[3] : String(Number(m[1]) * 60 + (Number(m[2]) || 0));
  }

  // ---- Découpage d'une recette écrite en texte libre (fichier .txt, description de publication) ----
  // Chaque ligne est rangée en ingrédient, étape ou note, d'après les titres de section quand il y en a
  // (même décorés : « 🛒 INGRÉDIENTS 👇 ») et sinon d'après sa forme. Le texte parasite des
  // réseaux sociaux (hashtags, mentions, « abonne-toi », « lien en bio »…) est écarté.

  // Verbes qui commencent une étape (infinitif, impératif ou présent).
  const STEP_VERBS = new RegExp('^(?:' + [
    'ajout', 'arros', 'assaisonn', 'badigeonn', 'beurr', 'cisel', 'coup', 'couvr', 'decoup', 'depos', 'dispos',
    'egoutt', 'emiett', 'eminc', 'epluch', 'etal', 'enfourn', 'enrob', 'epaiss', 'fouett', 'grill', 'hach',
    'incorpor', 'laiss', 'lav', 'melang', 'mix', 'napp', 'parsem', 'passe', 'pass', 'plac', 'poel', 'poivr',
    'prechauff', 'prepar', 'rajout', 'reserv', 'remu', 'retir', 'rissol', 'saupoudr', 'tranch', 'vers',
    'zest', 'chauff', 'fond', 'press', 'roul', 'form', 'decor', 'garn', 'remplis', 'repart', 'arrang', 'sal',
    'dor', 'blanch', 'farc', 'rot', 'petr', 'serv', 'cuis', 'fai', 'met', 'bat', 'port', 'travaill', 'tamis',
    'mesur', 'pes', 'rinc', 'trempe', 'egrain', 'gratt', 'presse', 'assembl', 'decoup', 'filtr', 'refroid'
  ].join('|') + ')(?:er|ez|e|es|ir|issez|is|it|re|ons|ent|s|ant)?\\b|^(?:faire|faites|fais|mettre|mettez|mets|cuire|cuisez|battre|battez|bats|servir|servez|sers|puis|ensuite|enfin|une fois|pendant|quand|lorsque|des que|au bout de|a la sortie|dans (?:un|une|le|la|les) )\\b');

  const decor = str => String(str || '')
    .replace(/[\u{1F1E6}-\u{1F1FF}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}]/gu, ' ')
    .replace(/[ \t]+/g, ' ').trim();
  const keycapNumber = /^\s*(\d{1,2})️?⃣/;
  const bullet = /^([-–—•·▪▫◦●○*✓✔→➡>]+|\d{1,2}\s*[.)/:\-–]\s+(?=\D)|[ée]tape\s*\d+\s*[:.)\-–]?)\s*/i;
  const quantityStart = /^(\d+([.,/]\d+)?|[½¼¾⅓⅔⅛]|une?\s|deux\s|trois\s|quatre\s|cinq\s|six\s|dix\s|douze\s|quelques\s|une poign|une pinc|un filet|un peu|du\s|de la\s|des\s|sel\b|poivre\b)/i;
  const NOISE = /(abonne|follow|lien en bio|link in bio|code promo|commente|identifie|tague?\s+(un|une|tes|ton|ta|quelqu)|n'?oublie pas|enregistre(?:-la| la| cette| ce)? ?(recette|post|video|reel)?\s*$|partage(?:-la| la| cette)? ?(recette|video|post|reel)|dis[- ]moi|en commentaire|like|sponsoris|partenariat|collab|#\w)/;

  function parseRecipeText(text) {
    let raw = String(text || '').replace(/\r/g, '');
    // Description écrite sur une seule ligne : on recrée les retours à la ligne.
    if ((raw.match(/\n/g) || []).length < 3 && raw.length > 150) {
      raw = raw
        .replace(/\s+(?=(?:[\p{Extended_Pictographic}️‍]+\s*)?(?:ingr[ée]dients?|pr[ée]paration|[ée]tapes?|la recette|instructions?|astuces?|conseils?)\s*[:：(])/giu, '\n')
        .replace(/\s+[•▪◦●·]\s*/g, '\n')
        .replace(/\s+[-–]\s+/g, '\n- ')
        .replace(/\s+(?=\d{1,2}\s*[.)]\s+\p{Lu})/gu, '\n')
        .replace(/\s*(?=\d️?⃣)/g, '\n');
    }
    const recipe = { title: '', ingredients: [], steps: [], notes: '' };
    const notes = [];
    let section = '';
    let group = '';
    // Fiche modèle (modele-recette.txt) : reconnue à sa ligne « Titre : ». Ses champs étiquetés
    // (catégorie, saison, repas, personnes, temps, source) sont repris tels quels.
    const template = /^\s*titre\s*[:：]/im.test(raw);
    if (template) Object.assign(recipe, { seasons: [], meals: [], allYear: false, fromTemplate: true });

    // Lien (adresse web) et source (livre, site, personne) de la fiche, rangés à la fin :
    // le lien va dans « source » (cliquable), la source écrite devient alors l'auteur.
    let link = '';
    let sourceText = '';
    const asLink = value => /^https?:\/\/\S+$/i.test(value) ? value
      : /^(www\.)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(value) ? 'https://' + value : '';

    // Range une ligne « Champ : valeur » de la fiche ; renvoie false si ce n'est pas un champ connu.
    const templateField = line => {
      const m = line.match(/^([^:：]{3,20}?)\s*[:：]\s*(.*)$/);
      if (!m) return false;
      const field = normalize(m[1]).trim();
      const value = m[2].trim();
      const v = normalize(value);
      if (/^(titre|nom)$/.test(field)) { if (value) recipe.title = value.slice(0, 120); return true; }
      if (/^categorie$/.test(field)) {
        const found = CATEGORIES.find(c => normalize(c).replace(/-/g, ' ') === v.replace(/-/g, ' '));
        if (found) recipe.category = found;
        return true;
      }
      if (/^saisons?$/.test(field)) {
        if (/toute/.test(v) && /annee/.test(v)) { recipe.allYear = true; recipe.seasons = []; return true; }
        recipe.seasons = SEASONS.filter(s => v.split(/\s*(?:[,;/+]|\set\s)\s*/).includes(normalize(s)));
        return true;
      }
      if (/^repas$/.test(field)) { recipe.meals = Object.keys(MEALS).filter(k => v.includes(k)); return true; }
      if (/^(personnes|portions|parts)$/.test(field)) { const d = value.match(/\d+/); if (d) recipe.servings = d[0]; return true; }
      if (/^(temps de )?preparation$/.test(field)) { if (value) recipe.prep = minutesIn(value); return true; }
      if (/^(temps de )?cuisson$/.test(field)) { if (value) recipe.cook = minutesIn(value); return true; }
      if (/^source$/.test(field)) { if (asLink(value)) link = link || asLink(value); else if (value) sourceText = value; return true; }
      if (/^(lien|url|adresse)$/.test(field)) { if (asLink(value)) link = asLink(value); return true; }
      return false;
    };

    const headingOf = h => {
      const bare = normalize(h).replace(/[:：!.]+$/, '').replace(/\s*\(.*\)\s*$/, '').trim();
      if (/^(les |mes )?(ingredients?|liste des courses|courses|il (vous|te|nous) faut|ce qu'?il (vous|te|nous) faut|ce dont (vous|tu) (avez|as) besoin)\b/.test(bare)) return 'ingredients';
      if (/^(la |les )?(preparation|etapes?|instructions?|methode|deroule|realisation|recette|comment (faire|on (le |la |les )?fait|je (la |le |les )?(fais|prepare|realise))|procede|marche a suivre|c'?est parti|a vos fourneaux)\b/.test(bare) && !/\d+\s*(min|h\b|heure)/.test(bare)) return 'steps';
      if (/^(mes |nos )?(astuces?|conseils?|tips?|notes?|remarques?|variantes?|bon a savoir|conservation|a savoir|suggestions?|pour accompagner|accompagnement)\b/.test(bare)) return 'notes';
      return '';
    };

    String(raw).split('\n').forEach(original => {
      if (template) {
        const t = original.trim();
        // Consignes (« // ») et lignes laissées vides de la fiche (« - », « 1. »).
        if (t.startsWith('//') || /^(\d{1,2}\s*[.)]|[-–•*])$/.test(t)) return;
        if (templateField(t)) return;
      }
      const keycap = original.match(keycapNumber);
      let line = decor(original.replace(keycapNumber, ''))
        .replace(/(\s+[#@][\p{L}\p{N}_.]+)+\s*$/u, '').trim();
      if (!line || /^([#@][\p{L}\p{N}_.]+\s*)+$/u.test(line)) return;
      const n = normalize(line);

      // Durées : « Préparation : 20 min » n'est pas un titre de section.
      if (/^(temps de )?pr[ée]paration\s*:?\s*\d/i.test(n)) { recipe.prep = minutesIn(line); return; }
      if (/^(temps de )?cuisson\s*:?\s*\d/i.test(n)) { recipe.cook = minutesIn(line); return; }
      if (/^temps total\s*:?\s*\d/i.test(n)) return;
      // Titres de section (le reste de la ligne, s'il y en a, appartient à la section).
      const head = line.match(/^([^:：]{2,45})[:：]\s*(.*)$/) || [null, line, ''];
      const kind = headingOf(head[1]) || (line.length < 45 ? headingOf(line) : '');
      if (kind) {
        section = kind;
        group = '';
        const time = minutesIn(line);
        if (kind === 'steps' && time && /pr[ée]paration/i.test(head[1])) recipe.prep = recipe.prep || time;
        const serv = line.match(/(\d+)\s*(pers|personnes|parts|portions)/i);
        if (serv && !recipe.servings) recipe.servings = serv[1];
        if (head[2] && head[1] !== line) {
          head[2].split(/\s*[,;]\s+(?=\d|[½¼¾]|une?\s)|\s*[•·]\s*/).forEach(part => place(part, false));
        }
        return;
      }
      if (/^bon app[ée]tit/i.test(n) || (NOISE.test(n) && !quantityStart.test(line))) return;
      // Autre titre (court, terminé par « : » ou une flèche) : la section en cours s'arrête là,
      // la suite sera rangée d'après sa forme.
      if (section && line.length <= 40 && !quantityStart.test(line) && !/^pour\s/i.test(line) && /([:：]|[⬇👇↓]️?)\s*$/u.test(original.trim())) {
        section = '';
        group = '';
        return;
      }

      // Informations générales : portions, temps.
      const serv = line.match(/^(?:pour|portions?\s*:?|quantit[ée]s? pour)\s*(\d+)\s*(pers|personnes|parts|portions|gourmands)?/i);
      if (serv && line.length < 60) { recipe.servings = recipe.servings || serv[1]; return; }

      if (!recipe.title && !section && !template) {
        const beforeEmoji = original.split(/[\p{Extended_Pictographic}]/u)[0].trim();
        recipe.title = (beforeEmoji.length >= 4 ? decor(beforeEmoji) : line).replace(/[:：!,.\-–]+$/, '').trim().slice(0, 120);
        return;
      }
      place(line, Boolean(keycap));
    });

    // Range une ligne de contenu selon sa forme et la section en cours.
    function place(line, numbered) {
      const text = line.replace(bullet, '').trim();
      if (!text) return;
      const n = normalize(text);
      const isNumbered = numbered || /^(\d{1,2}\s*[.)/:\-–]\s+\D|[ée]tape\s*\d+)/i.test(line);
      const looksStep = isNumbered || STEP_VERBS.test(n) || text.length > 90 || /[.!]$/.test(text) && text.split(' ').length > 6;
      const looksIngredient = !isNumbered && (quantityStart.test(text) || (text.length <= 60 && !STEP_VERBS.test(n) && !/[.!?]$/.test(text)));
      // Sous-titre d'un groupe d'ingrédients : « Pour la pâte : ».
      const groupMatch = text.match(/^pour (?:la |le |les |l'|l’)?(.{2,30}?)\s*[:：]?$/i);
      if (groupMatch && !quantityStart.test(text.replace(/^pour\s+/i, '')) && (section === 'ingredients' || /[:：]$/.test(text))) {
        section = 'ingredients';
        group = groupMatch[1].trim();
        return;
      }
      if (section === 'notes') { notes.push(text); return; }
      if (section === 'ingredients' && !(looksStep && !quantityStart.test(text))) {
        recipe.ingredients.push(group ? text + ' (' + group + ')' : text);
        return;
      }
      if (section === 'steps' || looksStep) { section = section === 'notes' ? 'notes' : 'steps'; recipe.steps.push(text); return; }
      if (looksIngredient) { recipe.ingredients.push(group ? text + ' (' + group + ')' : text); return; }
      notes.push(text);
    }

    recipe.notes = notes.join('\n');
    if (link) recipe.source = link;
    if (sourceText) recipe[link ? 'sourceAuthor' : 'source'] = sourceText;
    return recipe;
  }

  // Lit l'export de données d'un réseau social (JSON ou HTML) et en sort les liens de publications,
  // regroupés par collection quand le fichier les indique (cas d'Instagram).
  function parseSocialExport(text, platform) {
    const conf = PLATFORMS[platform];
    const found = [];
    const seen = new Set();
    const add = (url, collection, author) => {
      const u = url.replace(/[?#].*$/, '');
      if (conf && !conf.post.test(u)) return;
      if (!conf && !/^https?:\/\//.test(u)) return;
      if (seen.has(u)) return;
      seen.add(u);
      found.push({ url: u, collection: collection || '', author: author || '' });
    };
    let data = null;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    if (data) {
      let current = '';
      const walk = node => {
        if (Array.isArray(node)) { node.forEach(walk); return; }
        if (!node || typeof node !== 'object') {
          if (typeof node === 'string' && /^https?:\/\//.test(node)) add(node, current);
          return;
        }
        const name = node.string_map_data && node.string_map_data.Name;
        if (name && name.value && !name.href) current = name.value;
        if (name && name.href && name.value) add(name.href, current, name.value);
        Object.values(node).forEach(walk);
      };
      walk(data);
    } else {
      (String(text).match(/https?:\/\/[^\s"'<>]+/g) || []).forEach(u => add(u, ''));
    }
    return found;
  }

  // ---- Anciennes photos gardées dans le navigateur (IndexedDB), lues seulement pour le transfert ----
  // Clé = id de la recette (ou « attente:<id> » pour une recette importée pas encore validée).
  const legacyPhotos = (() => {
    let opening = null;
    const open = () => opening || (opening = new Promise((resolve, reject) => {
      const req = indexedDB.open('mon-app-cuisine', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('photos');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
    const run = (mode, action) => open().then(db => new Promise((resolve, reject) => {
      const tx = db.transaction('photos', mode);
      const req = action(tx.objectStore('photos'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    }));
    return {
      get: key => run('readonly', st => st.get(key)).catch(() => null),
      put: (key, dataUrl) => run('readwrite', st => st.put(dataUrl, key)).then(() => true).catch(() => false),
      remove: key => run('readwrite', st => st.delete(key)).catch(() => null),
      async move(from, to) {
        const data = await this.get(from);
        if (!data) return false;
        await this.put(to, data);
        await this.remove(from);
        return true;
      }
    };
  })();

  // Affiche dans l'élément <img> la photo d'une recette (kind 'recettes') ou d'une recette à valider
  // (kind 'attente') du carnet courant ; l'élément est masqué s'il n'y en a pas.
  function fillImage(img, kind, id) {
    img.addEventListener('error', () => { img.hidden = true; }, { once: true });
    img.src = store.photoUrl(kind, id);
    return img;
  }

  // Réduit une photo pour qu'elle tienne dans le stockage du navigateur.
  function shrinkImage(file, max = 900) {
    return new Promise(resolve => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.75));
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(''); };
      img.src = url;
    });
  }

  // ---- Conversion automatique d'un lien par le serveur (Cloudflare Workers, voir server/worker.js) ----
  let serverCheck = null;
  // true si le site tourne avec son serveur (/api/extraire répond), false sinon
  // (fichier ouvert en local, GitHub Pages…).
  function serverAvailable() {
    if (!serverCheck) {
      serverCheck = location.protocol.startsWith('http')
        ? fetch('api/extraire', { headers: { Accept: 'application/json' } })
          .then(r => r.ok ? r.json() : null).then(d => Boolean(d && d.ok)).catch(() => false)
        : Promise.resolve(false);
    }
    return serverCheck;
  }

  // Catégorie d'un site (« Plat principal », « Desserts »…) ramenée aux nôtres, ou '' si inconnue.
  function categoryFrom(label) {
    const l = normalize(label);
    if (!l) return '';
    const map = [['entree', 'Entrée'], ['apero', 'Entrée'], ['plat', 'Plat'], ['dessert', 'Dessert'], ['gateau', 'Dessert'],
      ['boisson', 'Boisson'], ['cocktail', 'Boisson'], ['sauce', 'Sauce'], ['accompagnement', 'Accompagnement'],
      ['petit-dej', 'Petit-déjeuner'], ['petit dej', 'Petit-déjeuner'], ['brunch', 'Petit-déjeuner']];
    const hit = map.find(([k]) => l.includes(k));
    return hit ? hit[1] : '';
  }

  // Demande au serveur le contenu de la recette derrière un lien, et sa photo.
  // Renvoie { recipe, image, author, siteName, found } ou lève une erreur lisible.
  async function extractFromLink(url) {
    const res = await fetch('api/extraire', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Le serveur n\'a pas pu lire ce lien.');
    const recipe = {
      title: data.title || '',
      ingredients: data.ingredients || [],
      steps: data.steps || [],
      servings: data.servings || '',
      prep: data.prep || '',
      cook: data.cook || '',
      category: CATEGORIES.includes(data.category) ? data.category : categoryFrom(data.category),
      notes: data.ai ? data.notes || '' : ''
    };
    // Rangée par l'IA (publication de réseau social) : saison et repas sont proposés aussi.
    const season = data.ai ? { seasons: data.seasons || [], meals: data.meals || [], allYear: Boolean(data.allYear) } : null;
    // Sinon, la recette est souvent dans la légende : le navigateur la découpe lui-même.
    if (!data.ai && data.text && !recipe.ingredients.length && !recipe.steps.length) {
      const parsed = parseRecipeText(data.text);
      Object.assign(recipe, { title: recipe.title || parsed.title, ingredients: parsed.ingredients, steps: parsed.steps, servings: recipe.servings || parsed.servings || '',
        prep: recipe.prep || parsed.prep || '', cook: recipe.cook || parsed.cook || '', notes: parsed.notes });
      if (!parsed.ingredients.length && !parsed.steps.length) recipe.notes = data.text;
    }
    let image = '';
    if (data.image) {
      try {
        const img = await fetch('api/image?url=' + encodeURIComponent(data.image));
        if (img.ok) image = await shrinkImage(await img.blob());
      } catch (e) { image = ''; }
    }
    return { recipe, image, season, ai: Boolean(data.ai), aiModel: data.aiModel || '', aiError: data.aiError || '', author: data.author || '', siteName: data.siteName || '', found: data.found || '' };
  }

  // Remplit une recette en attente avec ce que le serveur a trouvé, sans écraser ce qui est déjà saisi.
  async function fillPendingFromLink(p) {
    const got = await extractFromLink(p.recipe.source);
    const r = p.recipe;
    const cleaned = cleanRecipe({ ...got.recipe, category: r.category });
    if (got.recipe.category && !p.categoryChosen) r.category = got.recipe.category;
    if (!r.title.trim() && cleaned.title) r.title = cleaned.title;
    ['ingredients', 'steps'].forEach(k => { if (!r[k].length) r[k] = cleaned[k]; });
    ['servings', 'prep', 'cook'].forEach(k => { if (!r[k]) r[k] = cleaned[k]; });
    if (!r.notes && cleaned.notes) r.notes = cleaned.notes;
    // Saison et repas proposés par l'IA, seulement s'ils n'ont pas encore été choisis.
    if (got.season && !r.seasons.length && !p.allYear) {
      r.seasons = SEASONS.filter(x => got.season.seasons.includes(x));
      p.allYear = got.season.allYear || !r.seasons.length;
    }
    if (got.season && !r.meals.length) r.meals = Object.keys(MEALS).filter(m => got.season.meals.includes(m));
    if (!r.sourceAuthor && got.author) r.sourceAuthor = got.author;
    if (got.siteName) p.siteName = got.siteName;
    if (got.image && !p.hasImage) {
      try {
        await store.putPhoto('attente', p.id, got.image);
        p.hasImage = true;
      } catch (e) { /* la recette reste utilisable sans photo */ }
    }
    p.note = got.ai
      ? 'Description de la publication rangée par l\'IA' + (got.aiModel ? ' (' + got.aiModel + ')' : '') + ' (ingrédients, étapes, notes, saison et repas) : vérifie-la avant de valider.'
      : got.found === 'recette'
        ? 'Recette récupérée automatiquement' + (got.siteName ? ' depuis ' + got.siteName : '') + ' : vérifie-la avant de valider.'
        : got.found === 'texte'
          ? 'Texte de la publication découpé automatiquement' + (got.aiError ? ' (IA indisponible : ' + got.aiError + ')' : '') + ' : vérifie que les ingrédients et les étapes sont bien rangés.'
          : 'Le lien a été lu mais aucune recette n\'y a été trouvée : complète-la à la main.';
    p.fetched = true;
    return got.found;
  }

  // ---- Lecture d'une photo ou d'un PDF de recette par l'IA (Claude, côté serveur) ----
  let photoReaderCheck = null;
  // true si le serveur répond et que la clé d'IA est configurée.
  function photoReaderAvailable() {
    if (!photoReaderCheck) {
      photoReaderCheck = location.protocol.startsWith('http')
        ? fetch('api/lire-photo', { headers: { Accept: 'application/json' } })
          .then(r => r.ok ? r.json() : null).then(d => Boolean(d && d.ok)).catch(() => false)
        : Promise.resolve(false);
    }
    return photoReaderCheck;
  }

  const readAsDataUrl = file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

  // Envoie la photo (agrandie jusqu'à 1600 px pour que le texte reste lisible) ou le PDF au serveur.
  // Renvoie { recipe, allYear, model } au format de l'application (model : nom du modèle Claude
  // qui l'a lue), ou lève une erreur lisible.
  async function readRecipeFile(file) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    const data = isPdf ? await readAsDataUrl(file) : await shrinkImage(file, 1600);
    if (!data) throw new Error('Cette photo n\'a pas pu être ouverte par le navigateur (format HEIC ?). Essaie en JPEG.');
    const res = await fetch('api/lire-photo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: isPdf ? 'application/pdf' : 'image/jpeg', data })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.recipe) throw new Error(out.error || 'La lecture par l\'IA a échoué.');
    const { allYear, ...recipe } = out.recipe;
    return { recipe, allYear, model: out.modele || '' };
  }

  // ---- Données du carnet courant, gardées par le serveur (Cloudflare D1 pour les données, R2 pour les photos) ----

  // Une autre personne du carnet a modifié l'élément entre-temps : current est la version à jour.
  class ConflictError extends Error {
    constructor(message, current) {
      super(message);
      this.name = 'ConflictError';
      this.current = current;
    }
  }

  async function api(method, path, body, { raw = false } = {}) {
    const init = { method, headers: {} };
    if (body instanceof Blob) {
      init.body = body;
      init.headers['Content-Type'] = 'image/jpeg';
    } else if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers['Content-Type'] = 'application/json';
    }
    let res;
    try {
      res = await fetch('/api/' + path, init);
    } catch (e) {
      if (method !== 'GET' && navigator.onLine === false) {
        throw new Error('Pas de réseau : rien n\'a été enregistré. Réessaie quand le réseau sera revenu.');
      }
      throw new Error('Impossible de joindre le serveur : vérifie ta connexion internet, puis réessaie.');
    }
    // Réponse gardée sur l'appareil, servie sans réseau par l'application (voir sw.js) : la page l'affiche.
    const savedAt = res.headers.get('X-Hors-Ligne');
    if (savedAt !== null) window.dispatchEvent(new CustomEvent('cuisine:hors-ligne', { detail: savedAt }));
    const data = await res.json().catch(() => null);
    if (res.status === 401) throw new Error('Ta connexion a expiré : recharge la page pour te reconnecter.');
    if (res.status === 409) throw new ConflictError((data && data.error) || 'Modifié entre-temps par un autre membre.', data && data.current);
    if (!res.ok) throw new Error((data && data.error) || 'Le serveur a rencontré un problème (' + res.status + '). Réessaie dans un instant.');
    return raw ? res : data;
  }

  const dataUrlToBlob = async dataUrl => (await fetch(dataUrl)).blob();

  const store = (() => {
    let me = null;
    let loading = null;
    let carnetId = null;
    const path = rest => 'carnets/' + encodeURIComponent(carnetId) + '/' + rest;
    const withMeta = r => ({ ...cleanRecipe(r), version: r.version, updatedBy: r.updatedBy || '' });

    return {
      // Charge la personne connectée et ses carnets, choisit le carnet courant et affiche le sélecteur.
      async ready() {
        if (!loading) {
          loading = (async () => {
            me = await api('GET', 'moi');
            const saved = read(KEYS.carnet, null);
            carnetId = (me.carnets.find(c => c.id === saved) || me.carnets[0] || {}).id || null;
            mountCarnetSwitcher();
            keepForOffline();
            return { ...me, carnet: this.carnet() };
          })();
          loading.catch(() => { loading = null; });
        }
        return loading;
      },
      // Relit la personne et ses carnets (après une création, une invitation acceptée…) et met le sélecteur à jour.
      async refresh() {
        me = await api('GET', 'moi');
        if (!me.carnets.some(c => c.id === carnetId)) this.setCarnet((me.carnets[0] || {}).id || null);
        const old = document.querySelector('.carnet-switch');
        if (old) old.remove();
        mountCarnetSwitcher();
        return me;
      },
      me: () => me,
      carnet: () => (me ? me.carnets.find(c => c.id === carnetId) || null : null),
      setCarnet(id) {
        carnetId = id;
        write(KEYS.carnet, id);
      },

      listRecipes: async () => (await api('GET', path('recettes'))).map(withMeta),
      // Nouvelle recette (sans version) : création ; sinon modification de la version lue.
      async saveRecipe(recipe) {
        const saved = recipe.version
          ? await api('PUT', path('recettes/' + encodeURIComponent(recipe.id)), recipe)
          : await api('POST', path('recettes'), recipe);
        return withMeta(saved);
      },
      deleteRecipe: id => api('DELETE', path('recettes/' + encodeURIComponent(id))),

      listMenus: () => api('GET', path('menus')),
      saveMenu: menu => api('POST', path('menus'), menu),
      deleteMenu: id => api('DELETE', path('menus/' + encodeURIComponent(id))),
      getDraft: () => api('GET', path('brouillon')),
      saveDraft: (data, version) => api('PUT', path('brouillon'), { data, version }),

      listPending: () => api('GET', path('attente')),
      // items : ce que la page d'import a trouvé (voir newPendingItem), avec éventuellement image (data URL).
      async addPending(items) {
        const added = await api('POST', path('attente'), items.map(newPendingItem));
        await Promise.all(added.map(async (p, i) => {
          if (!items[i].image) return;
          try {
            await this.putPhoto('attente', p.id, items[i].image);
            p.hasImage = true;
          } catch (e) { /* la recette reste utilisable sans photo */ }
        }));
        return added;
      },
      savePending: item => api('PUT', path('attente/' + encodeURIComponent(item.id)), item),
      deletePending: id => api('DELETE', path('attente/' + encodeURIComponent(id))),
      validatePending: async (id, recipe) => withMeta(await api('POST', path('attente/' + encodeURIComponent(id) + '/valider'), { recipe })),

      // kind : 'recettes' ou 'attente'. photo : data URL (JPEG réduit par shrinkImage) ou Blob.
      async putPhoto(kind, id, photo) {
        const blob = typeof photo === 'string' ? await dataUrlToBlob(photo) : photo;
        return api('PUT', path('photos/' + kind + '/' + encodeURIComponent(id)), blob);
      },
      deletePhoto: (kind, id) => api('DELETE', path('photos/' + kind + '/' + encodeURIComponent(id))),
      photoUrl: (kind, id) => '/api/' + path('photos/' + kind + '/' + encodeURIComponent(id)),

      transfer: payload => api('POST', path('transfert'), payload),

      // Gestion des carnets et des invitations (page Carnets).
      createCarnet: name => api('POST', 'carnets', { name }),
      renameCarnet: (id, name) => api('PATCH', 'carnets/' + encodeURIComponent(id), { name }),
      leaveCarnet: id => api('DELETE', 'carnets/' + encodeURIComponent(id) + '/membres/moi'),
      invite: (id, email) => api('POST', 'carnets/' + encodeURIComponent(id) + '/invitations', { email }),
      acceptInvitation: id => api('POST', 'invitations/' + encodeURIComponent(id) + '/accepter'),
      refuseInvitation: id => api('POST', 'invitations/' + encodeURIComponent(id) + '/refuser')
    };
  })();

  // Garde de temps en temps (toutes les 6 heures au plus) les recettes et les menus du carnet sur
  // l'appareil, en arrière-plan : la liste de courses et les recettes restent lisibles sans réseau,
  // même sans avoir ouvert ces pages. Seulement dans l'application, quand le service worker est actif.
  function keepForOffline() {
    const carnet = store.carnet();
    if (!carnet || !navigator.onLine || !('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
    const key = 'mon-app-cuisine-copie-' + carnet.id;
    const last = Number(read(key, 0)) || 0;
    if (Date.now() - last < 6 * 3600 * 1000) return;
    write(key, Date.now());
    const base = '/api/carnets/' + encodeURIComponent(carnet.id) + '/';
    setTimeout(() => ['recettes', 'menus'].forEach(p => fetch(base + p).catch(() => null)), 3000);
  }

  // Sélecteur du carnet courant, dans la barre de navigation des pages.
  // Changer de carnet mémorise le choix et recharge la page.
  function mountCarnetSwitcher() {
    const nav = document.querySelector('nav.pages .container');
    const me = store.me();
    if (!nav || !me || document.getElementById('carnet-select')) return;
    const current = store.carnet();
    const select = el('select', { id: 'carnet-select', ariaLabel: 'Carnet affiché' }, [
      ...me.carnets.map(c => el('option', { value: c.id, textContent: c.name, selected: current && c.id === current.id })),
      el('option', { value: '__gerer', textContent: 'Gérer mes carnets…' })
    ]);
    select.addEventListener('change', () => {
      if (select.value === '__gerer') { location.href = 'carnets.html'; return; }
      store.setCarnet(select.value);
      location.reload();
    });
    const badge = me.invitations.length
      ? el('a', { className: 'carnet-invites', href: 'carnets.html', textContent: plural(me.invitations.length, 'invitation') })
      : null;
    const box = el('div', { className: 'carnet-switch' }, [
      el('span', { className: 'carnet-icon', ariaHidden: 'true', textContent: '📒' }), select, ...(badge ? [badge] : [])
    ]);
    const logo = nav.querySelector('.logo');
    if (logo) logo.after(box); else nav.prepend(box);
  }

  // Affiche une erreur lisible dans container, avec un bouton pour réessayer (retry) si fourni.
  function showError(container, error, retry) {
    const children = [el('span', { textContent: error && error.message ? error.message : String(error) })];
    if (retry) children.push(' ', el('button', { type: 'button', className: 'btn small', textContent: 'Réessayer', onclick: retry }));
    container.replaceChildren(el('p', { className: 'notice warn', role: 'alert' }, children));
    container.hidden = false;
  }

  // ---- Données gardées dans ce navigateur avant le passage au serveur (pour le transfert) ----
  const legacy = {
    // Tout ce que le navigateur contient encore, au format attendu par la route de transfert.
    read() {
      const list = key => { const v = read(key, []); return Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []; };
      return {
        recettes: list(KEYS.recipes).filter(r => r.title).map(cleanRecipe),
        historique: list(KEYS.history).filter(m => Array.isArray(m.items)),
        brouillon: read(KEYS.draft, null),
        attente: list(KEYS.pending).filter(p => p.recipe).map(p => {
          const { preview, ...rest } = p;
          return { ...rest, hasImage: Boolean(rest.hasImage || preview), recipe: cleanRecipe(rest.recipe) };
        })
      };
    },
    has() {
      const d = this.read();
      return d.recettes.length + d.historique.length + d.attente.length > 0 || Boolean(d.brouillon);
    },
    // Photo d'une recette (id) ou d'une recette à valider ('attente:' + id), en data URL, ou null.
    async photo(key) {
      if (key.startsWith('attente:')) {
        const item = read(KEYS.pending, []).find(p => p && 'attente:' + p.id === key);
        if (item && item.preview) return item.preview;
      }
      return legacyPhotos.get(key);
    },
    async clear() {
      [KEYS.recipes, KEYS.history, KEYS.draft, KEYS.pending].forEach(k => { try { localStorage.removeItem(k); } catch (e) { /* rien */ } });
      try { indexedDB.deleteDatabase('mon-app-cuisine'); } catch (e) { /* rien */ }
    }
  };

  // Bandeau proposant d'envoyer dans le carnet courant les données que ce navigateur gardait
  // avant le passage au serveur. Il ne propose d'effacer ces données qu'après un transfert réussi.
  function mountLegacyBanner() {
    if (!legacy.has() || document.getElementById('legacy-banner')) return;
    const carnet = store.carnet();
    if (!carnet) return;
    const d = legacy.read();
    const what = [plural(d.recettes.length, 'recette'), plural(d.historique.length, 'menu'),
      d.attente.length ? plural(d.attente.length, 'recette') + ' à valider' : ''].filter(Boolean).join(', ');
    const status = el('div');
    const transferBtn = el('button', { type: 'button', className: 'btn primary legacy-transfer', textContent: 'Transférer dans « ' + carnet.name + ' »' });
    const clearBtn = el('button', { type: 'button', className: 'btn legacy-clear', textContent: 'Effacer les données de ce navigateur', hidden: true });
    const banner = el('section', { id: 'legacy-banner', className: 'container' }, [el('div', { className: 'panel legacy-panel' }, [
      el('h2', { textContent: 'Tes recettes enregistrées dans ce navigateur' }),
      el('p', { textContent: 'Ce navigateur garde encore des données d\'avant le passage aux carnets (' + what + '). Transfère-les dans le carnet « ' + carnet.name + ' » pour les retrouver partout. Tu peux relancer le transfert sans créer de doublons.' }),
      status,
      el('div', { className: 'actions', style: 'justify-content: flex-start;' }, [transferBtn, clearBtn])
    ])]);
    transferBtn.addEventListener('click', async () => {
      transferBtn.disabled = true;
      status.replaceChildren(el('p', { className: 'meta', textContent: 'Transfert en cours…' }));
      try {
        const data = legacy.read();
        const photos = {};
        for (const r of data.recettes) {
          photos[r.id] = r.image ? await legacy.photo(r.id) : null;
          r.image = Boolean(photos[r.id]);
        }
        for (const p of data.attente) {
          photos['attente:' + p.id] = p.hasImage ? await legacy.photo('attente:' + p.id) : null;
          p.hasImage = Boolean(photos['attente:' + p.id]);
        }
        const result = await store.transfer(data);
        let missing = 0;
        for (const r of data.recettes.filter(x => x.image)) {
          try { await store.putPhoto('recettes', result.ids[r.id] || r.id, photos[r.id]); } catch (e) { missing++; }
        }
        for (const p of data.attente.filter(x => x.hasImage)) {
          try { await store.putPhoto('attente', result.ids[p.id] || p.id, photos['attente:' + p.id]); } catch (e) { missing++; }
        }
        const summary = plural(result.recettes, 'recette') + ', ' + plural(result.menus, 'menu') + ' transférés' +
          (result.attente ? ', ' + plural(result.attente, 'recette') + ' à valider' : '') + ' dans « ' + carnet.name + ' ».' +
          (data.brouillon && !result.brouillon ? ' Le menu de la semaine en cours dans ce navigateur n\'a pas été repris : le carnet en a déjà un.' : '');
        if (missing) {
          // Ne jamais proposer d'effacer tant qu'une photo n'est pas arrivée : elle serait perdue.
          status.replaceChildren(el('p', { className: 'notice warn', textContent: summary + ' ' + plural(missing, 'photo') +
            ' n\'a pas pu être envoyée : relance le transfert (il n\'ajoute pas de doublons) avant d\'effacer les données de ce navigateur.' }));
          clearBtn.hidden = true;
        } else {
          status.replaceChildren(el('p', { className: 'notice ok', textContent: summary }));
          clearBtn.hidden = false;
        }
      } catch (e) {
        showError(status, e);
      } finally {
        transferBtn.disabled = false;
      }
    });
    clearBtn.addEventListener('click', async () => {
      await legacy.clear();
      banner.remove();
    });
    const anchor = document.querySelector('main') || document.querySelector('nav.pages');
    if (anchor && anchor.tagName === 'MAIN') anchor.before(banner);
    else if (anchor) anchor.after(banner);
  }

  // Sur les pages qui ont la barre de navigation, le carnet est chargé (et le sélecteur affiché) d'office ;
  // les pages qui ont besoin des données attendent le même chargement avec Cuisine.store.ready().
  if (typeof document !== 'undefined' && location.protocol.startsWith('http')) {
    const start = () => {
      if (document.querySelector('nav.pages')) store.ready().then(mountLegacyBanner).catch(() => null);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  }

  return {
    CATEGORIES, SEASONS, MEALS, PLATFORMS, newId, lines, normalize, cleanRecipe,
    parseIngredient, ingredientTexts, ingredientAmount, formatQuantity,
    store, ConflictError, showError, legacy, fillImage, newPendingItem,
    serverAvailable, extractFromLink, fillPendingFromLink, fillPendingMany,
    photoReaderAvailable, readRecipeFile,
    pendingMissing, getImportMode, saveImportMode,
    platformOf, platformLabel, titleFromUrl, parseRecipeText, parseSocialExport, shrinkImage,
    seasonOf, fitsSeason, fitsMeal, seasonsLabel, mealsLabel, totalTime, nextMonday, isoDate, parseIsoDate, formatDate,
    plural, el, recipeDetail, shoppingKey, shoppingList, SHOPS, shopOf
  };
})();
