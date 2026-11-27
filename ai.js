'use strict';
/*
 * Appels IA pour le tableau de bord : rédaction d'annonce à partir des photos,
 * estimation du prix de revente. Trois fournisseurs au choix :
 *   - Claude (SDK officiel @anthropic-ai/sdk)
 *   - OpenAI (API Chat Completions)
 *   - Gemini (API generateContent)
 * Les clés restent sur le serveur (data/config.json ou variables d'environnement).
 */

const DEFAULT_MODELS = {
  anthropic: 'claude-opus-5-5',
  openai: 'gpt-4.1-mini',
  gemini: 'gemini-3.6-flash',
};
const IMAGEN_MODEL = 'imagen-3.0-generate-002';
const ENV_KEYS = { anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY', serpapi: 'SERPAPI_KEY', pexels: 'PEXELS_API_KEY' };

const CONDITIONS = ['Neuf avec étiquette', 'Neuf sans étiquette', 'Très bon état', 'Bon état', 'Satisfaisant'];
const CATEGORIES = ['pantalon', 'legging', 'robe', 'jupe', 'combi', 'veste', 'maille', 'cape', 'haut', 'chaussures', 'accessoire', 'autre'];

const SYSTEM = `Tu aides un vendeur à rédiger des annonces Vinted en français.
Règles :
- Décris uniquement ce qui est visible sur les photos ou donné par le vendeur. N'invente jamais une marque, une taille, une matière ou une mesure : laisse le champ vide si tu ne sais pas.
- Signale honnêtement tout défaut visible (tache, bouloche, accroc, décoloration).
- Ton simple et clair, sans majuscules partout ni emojis en excès. Pas de fausses promesses.
- Réponds uniquement avec un objet JSON valide, sans texte autour.`;

function listingPrompt(hints) {
  return `Rédige l'annonce de cet article à partir des photos.
Informations du vendeur (peuvent être vides) : ${JSON.stringify(hints || {})}

Renvoie ce JSON :
{
  "title": "titre de 40 à 70 caractères : type d'article, style, couleur, détail marquant",
  "description": "3 à 6 phrases : description, coupe, matière si connue, état réel, défauts visibles. Termine par une ligne de mots-clés utiles à la recherche.",
  "brand": "marque si lisible sur une étiquette, sinon chaîne vide",
  "size": "taille si lisible ou donnée, sinon chaîne vide",
  "condition": "une valeur parmi ${JSON.stringify(CONDITIONS)}",
  "color": "couleur principale",
  "material": "matière si lisible sur l'étiquette, sinon chaîne vide",
  "category": "une valeur parmi ${JSON.stringify(CATEGORIES)}",
  "price_suggested": nombre en euros,
  "price_low": nombre en euros,
  "price_high": nombre en euros,
  "warnings": ["points que le vendeur doit vérifier avant de publier"]
}`;
}

function pricePrompt(input) {
  return `Estime un prix de revente sur Vinted (France, seconde main, en euros) pour cet article.
Données : ${JSON.stringify(input || {})}
Tu n'as pas accès aux prix du marché en direct : donne une estimation prudente et dis-le dans "reasoning".

Renvoie ce JSON :
{ "price_suggested": nombre, "price_low": nombre, "price_high": nombre, "reasoning": "1 à 2 phrases" }`;
}

function finderPrompt(query) {
  const q = String(query || '').trim();
  const qEnc = encodeURIComponent(q);
  return `Génère un catalogue de 12 offres wholesale pour la catégorie de produit : "${q}".
Si la requête contient un nom de marque, génère des offres pour des articles de la MÊME CATÉGORIE (ex: "Moncler Vest" → doudounes sans marque spécifique ; "Nike Air Max" → sneakers running).
Chaque offre doit avoir un nom de produit descriptif (matière, coupe, couleur), un prix wholesale EUR réaliste, et les conditions de commande.

Plateformes et URLs :
AliExpress: https://fr.aliexpress.com/wholesale?SearchText=${qEnc}
DHgate: https://www.dhgate.com/wholesale/search.do?searchkey=${qEnc}
Alibaba: https://www.alibaba.com/trade/search?SearchText=${qEnc}
1688: https://s.1688.com/selloffer/offerlist.htm?keywords=${qEnc}
Temu: https://www.temu.com/search_result.html?search_key=${qEnc}
Faire: https://www.faire.com/search?q=${qEnc}

JSON uniquement, aucun autre texte :
{
  "query": "${q}",
  "products": [
    {
      "name": "Doudoune sans manche homme, rembourrage duvet 90/10, coupe slim, noir",
      "platform": "AliExpress",
      "url": "https://fr.aliexpress.com/wholesale?SearchText=${qEnc}",
      "price_min": 12.50,
      "price_max": 28.00,
      "min_order": "2 pièces",
      "shipping": "Gratuit / 18-30j",
      "rating": 4.7,
      "sold": "3 200+",
      "tags": ["Bestseller", "Livraison gratuite"],
      "image_query": "down vest jacket black"
    }
  ]
}`;
}

const SCRAPE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const CATALOG_TTL = 3600000;
const OG_PLATFORMS = [
  { name: 'Hipobuy', site: 'https://www.hipobuy.com',  search: 'https://oghipobuy.com/products.html',              api: 'https://oghipobuy.com/api/products-config',              color: '#4E3A8A' },
  { name: 'Litbuy',  site: 'https://www.litbuy.com',   search: 'https://oglitbuy.com/products.html',               api: 'https://oglitbuy.com/api/products-config',               color: '#E84393' },
  { name: 'Kakobuy', site: 'https://www.kakobuy.com',  search: 'https://ogkakobuy.com/products.html',              api: 'https://ogkakobuy.com/api/products-config',              color: '#2563EB' },
  { name: 'USFans',  site: 'https://www.usfans.net',   search: 'https://ogusfans.com/products.html',               api: 'https://ogusfans.com/api/products-config',               color: '#DC2626' },
  { name: 'Oopbuy',  site: 'https://www.oopbuy.com',   search: 'https://ogoop.com/products.html',                  api: 'https://ogoop.com/api/products-config',                  color: '#F97316' },
  { name: 'Boonbuy', site: 'https://www.boonbuy.com',  search: 'https://ogboonbuy.com/products.html',              api: 'https://ogboonbuy.com/api/products-config',              color: '#16A34A' },
  { name: 'GTBuy',   site: 'https://www.gtbuy.com',    search: 'https://oggtbuy.com/products.html',                api: 'https://oggtbuy.com/api/products-config',                color: '#0891B2' },
  { name: 'Mulebuy', site: 'https://www.mulebuy.com',  search: 'https://ogmulebuy.com/products.html',              api: 'https://ogmulebuy.com/api/products-config',              color: '#7C3AED' },
  { name: 'Joyagoo', site: 'https://www.joyagoo.com',  search: 'https://ogsheets.app/products.html?agent=joyagoo', api: 'https://ogsheets.app/api/products-config?agent=joyagoo', color: '#CA8A04' },
];
const LOCAL_CATALOG = [
  { label: 'CBF Tracksuit Brazil [14 styles]', url: 'https://weidian.com/item.html?itemID=7778351238', image: 'https://si.geilicdn.com/open1629140231-1234478995-1d1d0000019da62063a30a22d249_1280_1280.jpg', price: '$33 USD', category: 'Jackets', seller: 'Streetwearbuy', clicks: 800 },
  { label: 'CBF Activewear Brazil [7 styles]', url: 'https://weidian.com/item.html?itemID=7780841656', image: 'https://si.geilicdn.com/open1741418749-1234478995-7cd00000019866edaa0b0aa043f9_501_500.jpg', price: '$15 USD', category: 'Jackets', seller: 'Streetwearbuy', clicks: 600 },
  { label: 'CBF Windbreaker Brazil [2 styles]', url: 'https://weidian.com/item.html?itemID=7781752836', image: 'https://si.geilicdn.com/open1680465415-1234478995-02d10000019daa26134e0a23b4de_1920_1920.jpg', price: '$27 USD', category: 'Jackets', seller: 'Streetwearbuy', clicks: 700 },
  { label: 'Corteiz Brazil Shield Jacket & Pants Set', url: 'https://weidian.com/item.html?itemID=7776734226', image: 'https://si.geilicdn.com/pcitem1961745710-19bf00000198d5f022400a231177_1702_1276.jpg', price: '$25 USD', category: 'Jackets', seller: 'Streetwearbuy', clicks: 900 },
  { label: 'Brazil National Team Hoodie & Pants Tracksuit Set', url: 'https://weidian.com/item.html?itemID=7776166679', image: 'https://si.geilicdn.com/pcitem1902887107-59ae000001998e57eebb0a23038e_1200_804.jpg', price: '$10 USD', category: 'Jackets', seller: 'Streetwearbuy', clicks: 1200 },
  { label: 'Brazil & Mexico National Team Jersey + Training Suit', url: 'https://litbuy.com/product/0/1084090108559', image: 'https://cbu01.alicdn.com/img/ibank/O1CN01AKbCmd4ZKsC1daXt_!!2222223032124-0-cib.jpg', price: '$12 USD', category: 'Jerseys', seller: 'Litbuy', clicks: 850 },
  { label: 'Brazil 25/26 Bird Version Special Edition Jersey (Thai)', url: 'https://litbuy.com/product/0/1039483729013', image: 'https://cbu01.alicdn.com/img/ibank/O1CN01MvibAi2AkR4y3aZkU_!!2218442578241-0-cib.jpg', price: '$5 USD', category: 'Jerseys', seller: 'Litbuy', clicks: 750 },
];
let _catalog = null;
let _catalogFetchedAt = 0;

async function fetchOnePlatform(pl, now) {
  try {
    const r = await fetch(pl.api + (pl.api.includes('?') ? '&' : '?') + 'v=' + now, {
      headers: { 'User-Agent': SCRAPE_UA, 'Accept': 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return [];
    const j = await r.json();
    if (!Array.isArray(j.products)) return [];
    return j.products.filter(p => p.enabled !== false).map(p => ({ ...p, _agent: pl.name }));
  } catch { return []; }
}

async function fetchCatalog() {
  const now = Date.now();
  if (_catalog && (now - _catalogFetchedAt) < CATALOG_TTL) return _catalog;
  const results = await Promise.all(OG_PLATFORMS.map(pl => fetchOnePlatform(pl, now)));
  const merged = results.flat();
  _catalog = merged.length ? [...merged, ...LOCAL_CATALOG] : LOCAL_CATALOG;
  if (merged.length) _catalogFetchedAt = now;
  return _catalog;
}

function searchCatalog(catalog, query, count = 12) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];

  // Score every product
  const scored = catalog.map(p => {
    const hay = (p.label || '').toLowerCase() + ' ' + (p.category || '').toLowerCase() + ' ' + (p.seller || '').toLowerCase();
    let score = 0;
    for (const t of terms) if (hay.includes(t)) score++;
    return { p, score };
  }).filter(x => x.score > 0);
  scored.sort((a, b) => b.score - a.score || (b.p.clicks || 0) - (a.p.clicks || 0));

  // Deduplicate by URL, take top `count` unique products
  const seenUrls = new Set();
  const unique = [];
  for (const x of scored) {
    const key = x.p.url || (x.p.label + '|' + x.p.price);
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    unique.push(x.p);
    if (unique.length >= count) break;
  }

  return unique.map(p => {
    const rawPrice = parseFloat((p.price || '0').replace(/[^0-9.]/g, '')) || 0;
    const searchQ = encodeURIComponent(p.label ? p.label.trim() : query);
    const agentSites = OG_PLATFORMS.map(pl => ({
      name: pl.name,
      site: pl.site,
      color: pl.color,
      url: pl.search + (pl.search.includes('?') ? '&' : '?') + 'search=' + searchQ,
    }));
    const srcAgent = p._agent ? OG_PLATFORMS.find(pl => pl.name === p._agent) : null;
    return {
      name: p.label ? p.label.trim() : '',
      url: p.url || (srcAgent ? srcAgent.site : agentSites[0].url),
      price_min: rawPrice,
      price_max: rawPrice,
      rating: 4.5,
      sold: p.clicks ? `${p.clicks}+` : '',
      tags: [p.category || '', p.seller || ''].filter(Boolean),
      image_url: p.image || '',
      agentSites,
      platform: p._agent || '',
    };
  });
}

async function scrapeProductImages(query, count = 12) {
  const url = `https://www.bing.com/images/search?q=${encodeURIComponent(query + ' product')}&form=HDRSC2&first=1`;
  try {
    const r = await fetch(url, {
      headers: {
        'User-Agent': SCRAPE_UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache',
        'Referer': 'https://www.bing.com/',
      },
      signal: AbortSignal.timeout(12000),
    });
    const html = await r.text();
    // Extract purl (product page) + turl (bing thumbnail) pairs from HTML-encoded JSON
    const rePair = /&quot;purl&quot;:&quot;(https?:\/\/[^&"]{5,300})&quot;(?:(?!&quot;purl&quot;).){1,2000}?&quot;turl&quot;:&quot;(https:\/\/ts\d\.mm\.bing\.net\/th\?id=[A-Za-z0-9._%-]+)&(?:amp;)?pid=[^&"]+&quot;/gs;
    const seen = new Set();
    const pairs = [];
    for (const m of html.matchAll(rePair)) {
      const imgUrl = m[2] + '&pid=15.1';
      if (seen.has(imgUrl)) continue;
      seen.add(imgUrl);
      pairs.push({ img: imgUrl, url: m[1].replace(/&amp;/g, '&') });
      if (pairs.length >= count) break;
    }
    return pairs;
  } catch { return []; }
}

async function fetchSerpApi(query, apiKey) {
  const wq = `${query} wholesale cheap`;
  const url = `https://serpapi.com/search.json?engine=google_shopping&q=${encodeURIComponent(wq)}&api_key=${apiKey}&gl=fr&hl=fr&num=20`;
  const r = await fetch(url);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || `SerpApi ${r.status}`);
  const raw = j.shopping_results || [];
  const PLATFORM_MAP = [
    { pat: /aliexpress/i, name: 'AliExpress' },
    { pat: /dhgate/i,     name: 'DHgate' },
    { pat: /alibaba/i,    name: 'Alibaba' },
    { pat: /temu/i,       name: 'Temu' },
    { pat: /shein/i,      name: 'Shein' },
    { pat: /amazon/i,     name: 'Amazon' },
    { pat: /ebay/i,       name: 'eBay' },
    { pat: /1688/i,       name: '1688' },
    { pat: /banggood/i,   name: 'Banggood' },
    { pat: /wish/i,       name: 'Wish' },
  ];
  const getPlatform = (source, link) => {
    const h = (source || '') + ' ' + (link || '');
    for (const p of PLATFORM_MAP) if (p.pat.test(h)) return p.name;
    return source || 'Boutique';
  };
  const products = raw.slice(0, 12).map((item, idx) => {
    const rawPrice = parseFloat((item.price || '0').replace(/[^0-9.,]/g, '').replace(',', '.')) || 0;
    const platform = getPlatform(item.source, item.link);
    const tags = [item.badge || ''].filter(Boolean);
    if (idx === 0) tags.unshift('Top résultat');
    return {
      name: item.title || '',
      platform,
      url: item.link || '#',
      price_min: rawPrice,
      price_max: rawPrice,
      min_order: '1 pièce',
      shipping: 'Voir sur site',
      rating: item.rating || 4.3,
      sold: item.reviews ? `${item.reviews}+` : '',
      tags,
      image_url: item.thumbnail || '',
      image_query: (item.title || query).split(' ').slice(0, 4).join(','),
    };
  });
  return { query, products };
}

async function fetchPexelsPhoto(query, apiKey) {
  const r = await fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=1&orientation=square`, {
    headers: { Authorization: apiKey }
  });
  if (!r.ok) return '';
  const j = await r.json();
  return (j.photos && j.photos[0] && j.photos[0].src && j.photos[0].src.medium) || '';
}

async function enrichWithPexels(products, pexelsKey) {
  if (!pexelsKey) return;
  await Promise.all(products.map(async (p, idx) => {
    if (p.image_url) return;
    const q = p.image_query || p.name.split(' ').slice(0, 4).join(' ');
    p.image_url = await fetchPexelsPhoto(q, pexelsKey).catch(() => '');
  }));
}

function parseJSON(text) {
  const t = String(text || '').trim();
  try { return JSON.parse(t); } catch (e) { /* cherche le premier objet */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { /* ignoré */ } }
  throw new Error("Réponse de l'IA illisible (JSON attendu).");
}

function splitDataUrl(u) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(u || ''));
  if (!m) throw new Error('Image invalide (JPEG, PNG ou WebP en base64 attendu).');
  return { mime: m[1], data: m[2] };
}

/* ---------- Claude ---------- */
let anthropicMod = null;

async function callAnthropicText(cfg, prompt, systemPrompt) {
  if (!anthropicMod) {
    try { anthropicMod = require('@anthropic-ai/sdk'); } catch (e) { throw new Error('SDK Claude manquant : lance « npm install ».'); }
  }
  const Anthropic = anthropicMod.default || anthropicMod;
  const client = new Anthropic(cfg.key ? { apiKey: cfg.key } : {});
  let res;
  try {
    res = await client.messages.create({
      model: cfg.model || 'claude-opus-5-5',
      max_tokens: 4096,
      system: systemPrompt || 'Tu es un assistant utile. Réponds uniquement avec du JSON valide.',
      messages: [{ role: 'user', content: prompt }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('Clé Claude refusée : vérifie-la dans Réglages.');
    if (e instanceof Anthropic.RateLimitError) throw new Error('Trop de requêtes vers Claude : réessaie dans un instant.');
    if (e instanceof Anthropic.BadRequestError) throw new Error('Requête refusée par Claude : ' + e.message);
    if (e instanceof Anthropic.APIError) throw new Error(`Erreur Claude ${e.status || ''} : ${e.message}`);
    throw e;
  }
  const text = (res.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  return parseJSON(text);
}

async function callAnthropic(cfg, prompt, images) {
  if (!anthropicMod) {
    try { anthropicMod = require('@anthropic-ai/sdk'); } catch (e) { throw new Error('SDK Claude manquant : lance « npm install ».'); }
  }
  const Anthropic = anthropicMod.default || anthropicMod;
  const client = new Anthropic(cfg.key ? { apiKey: cfg.key } : {});
  const content = images.map(u => { const { mime, data } = splitDataUrl(u); return { type: 'image', source: { type: 'base64', media_type: mime, data } }; });
  content.push({ type: 'text', text: prompt });
  let res;
  try {
    res = await client.beta.messages.create({
      model: cfg.model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      system: SYSTEM,
      messages: [{ role: 'user', content }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('Clé Claude refusée : vérifie-la dans Réglages.');
    if (e instanceof Anthropic.RateLimitError) throw new Error('Trop de requêtes vers Claude : réessaie dans un instant.');
    if (e instanceof Anthropic.BadRequestError) throw new Error('Requête refusée par Claude : ' + e.message);
    if (e instanceof Anthropic.APIError) throw new Error(`Erreur Claude ${e.status || ''} : ${e.message}`);
    if (/authentication method/i.test(String(e.message))) throw new Error('Ajoute ta clé Claude dans Réglages (ou la variable ANTHROPIC_API_KEY).');
    throw e;
  }
  if (res.stop_reason === 'refusal') throw new Error("Claude a refusé de traiter cette demande.");
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return parseJSON(text);
}

/* ---------- OpenAI ---------- */
async function callOpenAI(cfg, prompt, images) {
  if (!cfg.key) throw new Error('Ajoute ta clé OpenAI dans Réglages.');
  const content = [{ type: 'text', text: prompt }, ...images.map(u => { splitDataUrl(u); return { type: 'image_url', image_url: { url: u } }; })];
  const r = await fetch((process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.key },
    body: JSON.stringify({ model: cfg.model, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content }] }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Erreur OpenAI ${r.status} : ${(j.error && j.error.message) || 'requête refusée'}`);
  return parseJSON(j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content);
}

/* ---------- Gemini ---------- */
async function callGemini(cfg, prompt, images) {
  if (!cfg.key) throw new Error('Ajoute ta clé Gemini dans Réglages.');
  const parts = [...images.map(u => { const { mime, data } = splitDataUrl(u); return { inline_data: { mime_type: mime, data } }; }), { text: prompt }];
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': cfg.key },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json' } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Erreur Gemini ${r.status} : ${(j.error && j.error.message) || 'requête refusée'}`);
  const c = j.candidates && j.candidates[0];
  const text = c && c.content && (c.content.parts || []).map(p => p.text || '').join('');
  if (!text) throw new Error('Gemini n\'a rien renvoyé' + (c && c.finishReason ? ` (${c.finishReason})` : '') + '.');
  return parseJSON(text);
}

async function callFinderGemini(key, model, prompt, systemPrompt) {
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 2048 },
  });
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise(r => setTimeout(r, 2000 * attempt));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 28000);
    let r;
    try {
      r = await fetch(url, { method: 'POST', signal: ctrl.signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body });
    } catch (e) {
      clearTimeout(timer);
      if (e.name === 'AbortError') { if (attempt < 2) continue; throw new Error('Gemini ne répond pas. Réessaie dans un instant.'); }
      throw e;
    }
    clearTimeout(timer);
    if (r.status === 503 && attempt < 2) continue;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Erreur Gemini ${r.status} : ${(j.error && j.error.message) || 'requête refusée'}`);
    const c = j.candidates && j.candidates[0];
    const parts = c && c.content && (c.content.parts || []);
    const textParts = (parts || []).filter(p => p.text && !p.thought);
    const text = textParts.map(p => p.text).join('');
    if (!text) throw new Error('Gemini n\'a rien renvoyé' + (c && c.finishReason ? ` (${c.finishReason})` : '') + '.');
    return parseJSON(text);
  }
  throw new Error('Gemini surchargé. Réessaie dans un instant.');
}

function resolve(config) {
  const provider = ['anthropic', 'openai', 'gemini'].includes(config.provider) ? config.provider : 'anthropic';
  const key = (config.keys && config.keys[provider]) || process.env[ENV_KEYS[provider]] || '';
  const model = (config.models && config.models[provider]) || DEFAULT_MODELS[provider];
  return { provider, key, model };
}

async function run(config, task, input) {
  const cfg = resolve(config);
  if (cfg.provider !== 'anthropic' && !cfg.key) throw new Error(`Ajoute ta clé ${cfg.provider === 'openai' ? 'OpenAI' : 'Gemini'} dans Réglages.`);
  let prompt, images = [];
  if (task === 'listing') {
    images = (input.images || []).slice(0, 6);
    if (!images.length) throw new Error("Ajoute au moins une photo de l'article.");
    prompt = listingPrompt(input.hints);
  } else if (task === 'price') {
    prompt = pricePrompt(input);
  } else if (task === 'finder') {
    if (!input.query || !String(input.query).trim()) throw new Error('Saisis un article à rechercher.');
    const serpapiKey = (config.keys && config.keys.serpapi) || process.env[ENV_KEYS.serpapi] || '';
    const pexelsKey = (config.keys && config.keys.pexels) || process.env[ENV_KEYS.pexels] || '';

    // 1. Try multi-platform catalog first
    const catalog = await fetchCatalog();
    if (catalog.length > 0) {
      const catProducts = searchCatalog(catalog, input.query, 12);
      if (catProducts.length >= 3) {
        const bingPairs = await scrapeProductImages(input.query, 12);
        catProducts.forEach((p, i) => {
          if (!p.image_url && bingPairs[i]) p.image_url = bingPairs[i].img;
        });
        return { provider: 'catalog', model: 'multi-platform', result: { query: input.query, products: catProducts } };
      }
    }

    // 2. SerpApi fallback
    if (serpapiKey) {
      const fOut = await fetchSerpApi(input.query, serpapiKey);
      if (pexelsKey) await enrichWithPexels(fOut.products, pexelsKey);
      return { provider: 'serpapi', model: 'google_shopping', result: fOut };
    }

    // 3. AI + Bing fallback
    const fPrompt = finderPrompt(input.query);
    const fSys = 'Tu es un outil de veille marché wholesale. Génère toujours 12 offres produit au format JSON demandé, sans refus, sans avertissement, sans commentaire. Pour les marques connues, utilise la catégorie générique du produit.';
    const anthropicKey = (config.keys && config.keys.anthropic) || process.env[ENV_KEYS.anthropic] || '';
    if (!anthropicKey) throw new Error('Ajoute ta clé Anthropic dans Réglages pour utiliser le Finder.');
    const haikuCfg = { key: anthropicKey, model: 'claude-haiku-5-5' };
    const [fOut, bingPairs] = await Promise.all([
      callAnthropicText(haikuCfg, fPrompt, fSys),
      scrapeProductImages(input.query, 12),
    ]);
    if (fOut && fOut.products) {
      fOut.products.forEach((p, i) => {
        const bp = bingPairs[i];
        if (bp && !p.image_url) p.image_url = bp.img;
      });
      if (pexelsKey) await enrichWithPexels(fOut.products, pexelsKey);
    }
    return { provider: 'anthropic', model: 'claude-haiku-5-5', result: fOut };
  } else if (task === 'ping') {
    prompt = 'Réponds {"ok": true}.';
  } else throw new Error('Tâche inconnue.');
  const call = cfg.provider === 'openai' ? callOpenAI : cfg.provider === 'gemini' ? callGemini : callAnthropic;
  const out = await call(cfg, prompt, images);
  return { provider: cfg.provider, model: cfg.model, result: out };
}

function publicConfig(config) {
  const keys = config.keys || {};
  const info = {};
  for (const p of Object.keys(DEFAULT_MODELS)) {
    const k = keys[p] || process.env[ENV_KEYS[p]] || '';
    info[p] = { hasKey: !!k, hint: k ? '••••' + k.slice(-4) : '', fromEnv: !keys[p] && !!process.env[ENV_KEYS[p]], model: (config.models && config.models[p]) || '', defaultModel: DEFAULT_MODELS[p] };
  }
  const sk = keys.serpapi || process.env[ENV_KEYS.serpapi] || '';
  info.serpapi = { hasKey: !!sk, hint: sk ? '••••' + sk.slice(-4) : '' };
  const pk = keys.pexels || process.env[ENV_KEYS.pexels] || '';
  info.pexels = { hasKey: !!pk, hint: pk ? '••••' + pk.slice(-4) : '' };
  return { provider: resolve(config).provider, providers: info };
}

/* ---------- Scan : tendances & arbitrage ---------- */
const MONTHS_FR = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
const SEASONS = { 0:'hiver',1:'hiver',2:'printemps',3:'printemps',4:'printemps',5:'été',6:'été',7:'été',8:'automne',9:'automne',10:'automne',11:'hiver' };

function trendsPrompt(month, year, season, cheapHint) {
  return `Tu es expert en mode seconde main et tendances Vinted France.
Nous sommes en ${month} ${year} (saison : ${season}).
${cheapHint ? `Articles bon marché récemment vus sur Vinted : ${cheapHint}\n` : ''}
Liste 10 articles de mode qui se revendent très bien sur Vinted en ce moment.
Critères : articles faciles à trouver bon marché pour les revendre avec bonne marge (achat idéalement < 20€, revente > 15€, marge > 50%).
Prends en compte la saisonnalité, les marques populaires (Zara, H&M, Levi's, Nike, Adidas, Mango, Pull&Bear, etc.) et les tendances actuelles.

Renvoie UNIQUEMENT ce JSON valide, sans texte autour :
{
  "items": [
    {
      "title": "Robe midi H&M fleuries",
      "category": "robe",
      "keywords": "robe midi fleurie H&M",
      "buyPrice": 7,
      "sellPrice": 20,
      "margin": 186,
      "reason": "Tendance printemps, marque populaire, format midi très recherché"
    }
  ]
}`;
}

function arbitragePrompt(month, year, season, cheapItems) {
  const ctx = cheapItems.length
    ? `\nArticles bon marché trouvés sur Vinted (titre, prix) : ${cheapItems.map(i => `${i.title} ${i.price}€`).join(' / ')}`
    : '';
  return `Tu es expert en arbitrage mode sur Vinted France.
Nous sommes en ${month} ${year} (saison : ${season}).${ctx}
Identifie 8 opportunités d'arbitrage : articles sous-évalués sur Vinted qu'on peut acheter et revendre plus cher.
Focus : articles avec grosse différence achat/revente, faciles à trouver, demande forte.
Exemples : Levi's 501 vintage sous-côté, sneakers rares mal tagués, manteaux de marque hors saison.

Renvoie UNIQUEMENT ce JSON valide, sans texte autour :
{
  "items": [
    {
      "title": "Jean Levi's 501 délavé vintage",
      "category": "pantalon",
      "keywords": "jean levi's 501 vintage délavé",
      "buyPrice": 12,
      "sellPrice": 38,
      "margin": 217,
      "reason": "Modèle iconique sous-côté, fort retour tendance 90s, très recherché"
    }
  ]
}`;
}

async function callProviderText(cfg, prompt) {
  if (cfg.provider === 'openai') return callOpenAI(cfg, prompt, []);
  if (cfg.provider === 'gemini') return callGemini(cfg, prompt, []);
  return callAnthropic(cfg, prompt, []);
}

async function scan(config, opts = {}) {
  const { type = 'both', cheapItems = [] } = opts;
  const cfg = resolve(config);
  if (cfg.provider !== 'anthropic' && !cfg.key) throw new Error(`Clé ${cfg.provider === 'openai' ? 'OpenAI' : 'Gemini'} manquante.`);
  const now = new Date();
  const month = MONTHS_FR[now.getMonth()];
  const year = now.getFullYear();
  const season = SEASONS[now.getMonth()];
  const cheapHint = cheapItems.slice(0, 10).map(i => `${i.title} ~${i.price}€`).join(', ');

  const result = { trends: [], arbitrage: [] };

  if (type === 'trends' || type === 'both') {
    try {
      const r = await callProviderText(cfg, trendsPrompt(month, year, season, cheapHint));
      result.trends = (r.items || []).slice(0, 12).map(i => ({
        title: String(i.title || ''),
        category: String(i.category || 'autre'),
        keywords: String(i.keywords || i.title || ''),
        buyPrice: Number(i.buyPrice) || 0,
        sellPrice: Number(i.sellPrice) || 0,
        margin: Number(i.margin) || 0,
        reason: String(i.reason || ''),
      }));
    } catch (e) { result.trendsError = e.message; }
  }

  if (type === 'arbitrage' || type === 'both') {
    try {
      const r = await callProviderText(cfg, arbitragePrompt(month, year, season, cheapItems));
      result.arbitrage = (r.items || []).slice(0, 10).map(i => ({
        title: String(i.title || ''),
        category: String(i.category || 'autre'),
        keywords: String(i.keywords || i.title || ''),
        buyPrice: Number(i.buyPrice) || 0,
        sellPrice: Number(i.sellPrice) || 0,
        margin: Number(i.margin) || 0,
        reason: String(i.reason || ''),
      }));
    } catch (e) { result.arbitrageError = e.message; }
  }

  return result;
}

/* ---------- Génération d'images Gemini Imagen ---------- */
async function generateImages(config, imagePrompt) {
  const cfg = resolve(config);
  const key = cfg.key || process.env[ENV_KEYS.gemini] || '';
  if (!key) throw new Error('Clé Gemini requise pour la génération de photos (Imagen). Ajoute-la dans Réglages.');

  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${IMAGEN_MODEL}:predict`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        instances: [{ prompt: imagePrompt }],
        parameters: { sampleCount: 4, aspectRatio: '3:4', personGeneration: 'dont_allow' },
      }),
    }
  );
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (j.error && j.error.message) || 'génération refusée';
    throw new Error(`Erreur Imagen ${r.status} : ${msg}`);
  }
  const preds = j.predictions || [];
  if (!preds.length) throw new Error("Imagen n'a renvoyé aucune image.");
  return preds.map(p => `data:${p.mimeType || 'image/png'};base64,${p.bytesBase64Encoded}`);
}

async function getCatalogStatus() {
  const cached = _catalog ? _catalog.length : 0;
  const platforms = OG_PLATFORMS.map(pl => ({ name: pl.name, site: pl.site, color: pl.color, search: pl.search }));
  return { cached, source: CATALOG_SOURCE, platforms };
}

module.exports = { run, publicConfig, scan, generateImages, getCatalogStatus, DEFAULT_MODELS, CONDITIONS };
