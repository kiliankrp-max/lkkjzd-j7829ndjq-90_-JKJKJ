/* Tableau de bord Vinted multi-comptes.
 * Toutes les données vivent dans un seul objet (ST) :
 *   accounts : comptes Vinted (nom, identifiant Vinted, statut, porte-monnaie, dernière synchro)
 *   sales    : ventes (compte, date, article, prix, coût d'achat, frais, statut)
 *   listings : annonces (compte, date de publication, prix, vues, favoris, statut)
 *   views    : vues gagnées par jour et par compte (calculées à chaque synchro)
 *   log      : journal des actions
 * Avec le serveur (npm start) tout est enregistré dans data/db.json ; sinon dans le navigateur.
 */
(() => {
'use strict';

/* =====================================================================
   Outils
   ===================================================================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const DAY_MS = 864e5;
const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => { const r = new Date(d.getTime()); r.setDate(r.getDate() + n); return r; };
const sum = a => a.reduce((x, y) => x + y, 0);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const range = (a, b) => { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const fromYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

const NF0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const NF1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const NF2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NB = ' ';
const eur = v => NF0.format(v) + NB + '€';
const eur2 = v => NF2.format(v) + NB + '€';
const int = v => NF0.format(v);
const pctTxt = p => (Math.abs(p) >= 100 ? String(Math.round(Math.abs(p))) : NF1.format(Math.abs(p))) + NB + '%';
const ddmm = d => String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0');
const DOW = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
const MONTH = new Intl.DateTimeFormat('fr-FR', { month: 'long' });
const DT = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const DD = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const longDay = d => DOW.format(d) + ' ' + ddmm(d);
const hh = h => String(h).padStart(2, '0') + 'h';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const vuesAxis = v => v >= 10000 ? NF1.format(v / 1000) + NB + 'k' : NF0.format(v);
const plural = (n, one, many) => int(n) + NB + (n > 1 ? many : one);
const parseNum = v => {
  if (v == null) return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v === 'object') return parseNum(v.amount != null ? v.amount : v.value);
  const s =String(v).replace(/[\s  €]/g, '').replace(',', '.');
  if (s === '') return null;
  const n = parseFloat(s);
  return isFinite(n) ? n : null;
};
const cents = v => Math.round(v * 100) / 100;
const toLocalInput = t => { const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
function rel(t) {
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return "à l'instant";
  if (m < 60) return `il y a ${m}${NB}min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `il y a ${h}${NB}h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'hier' : `il y a ${d}${NB}jours`;
}

/* =====================================================================
   Référentiels
   ===================================================================== */
const ACC_STATUS = {
  ok: { label: 'Actif' },
  live: { label: 'En cours (agent actif)' },
  alert: { label: 'Action requise' },
  pause: { label: 'En pause' },
};
const SALE_STATUS = {
  ship: { label: 'À envoyer', c: 'var(--amber)' },
  sent: { label: 'Envoyée', c: 'var(--blue)' },
  wait: { label: 'En attente de validation', c: 'var(--lavender)' },
  done: { label: 'Validée', c: 'var(--green)' },
  cancelled: { label: 'Annulée', c: 'var(--red)' },
};
const LIST_STATUS = {
  sourcing: { label: 'À sourcer', c: 'var(--lavender)' },
  draft: { label: 'Prête à publier', c: 'var(--purple)' },
  online: { label: 'En ligne', c: 'var(--blue)' },
  reserved: { label: 'Réservée', c: 'var(--amber)' },
  sold: { label: 'Vendue', c: 'var(--green)' },
  removed: { label: 'Retirée', c: 'var(--slate-2)' },
};
const CAT = {
  pantalon: { label: 'Pantalons', icon: 'pants', re: /pantalon|jean|cargo|baggy|palazzo|jogging|short/ },
  legging: { label: 'Leggings & collants', icon: 'legging', re: /legging|collant/ },
  robe: { label: 'Robes', icon: 'dress', re: /\brobe/ },
  jupe: { label: 'Jupes', icon: 'skirt', re: /\bjupe/ },
  combi: { label: 'Combinaisons', icon: 'pants', re: /combinaison|salopette/ },
  veste: { label: 'Vestes & manteaux', icon: 'top', re: /veste|manteau|blouson|doudoune|trench|parka|blazer/ },
  maille: { label: 'Mailles & sweats', icon: 'top', re: /pull|gilet|cardigan|maille|sweat|hoodie/ },
  cape: { label: 'Capes & pèlerines', icon: 'cape', re: /cape|pèlerine|pelerine|poncho/ },
  haut: { label: 'Hauts', icon: 'top', re: /top|chemis|blouse|t-shirt|tee|débardeur|debardeur|body|corset|crop|bustier|polo/ },
  chaussures: { label: 'Chaussures', icon: 'shoe', re: /chaussure|basket|botte|bottine|sandale|escarpin|sneaker|mocassin/ },
  accessoire: { label: 'Accessoires', icon: 'bag', re: /sac|ceinture|bijou|collier|bague|boucle d|chapeau|bonnet|écharpe|echarpe|lunette|montre/ },
  autre: { label: 'Autres', icon: 'top', re: null },
};
const guessCat = title => {
  const t = String(title || '').toLowerCase();
  for (const [k, c] of Object.entries(CAT)) if (c.re && c.re.test(t)) return k;
  return 'autre';
};
const ICONS = {
  pants: 'M7 3h10l1.4 18h-4.6L12 10.4 9.2 21H4.6z',
  legging: 'M8.6 3h6.8l.9 18h-3.4L12 10.6 11.1 21H7.7z',
  dress: 'M9.2 2.5h5.6l-.6 4.2 4.6 14.8H5.2l4.6-14.8z',
  skirt: 'M8 4.5h8l4.4 15.5H3.6z',
  top: 'M8.3 3.2 3.6 6.4l2 3.8 2.1-1.1V20.8h8.6V9.1l2.1 1.1 2-3.8-4.7-3.2c-.5 1.5-2 2.5-3.7 2.5s-3.2-1-3.7-2.5z',
  cape: 'M12 3.4c1.5 0 2.5.9 2.5 2 2.7.8 5.6 5.3 6.5 13.4H3c.9-8.1 3.8-12.6 6.5-13.4 0-1.1 1-2 2.5-2z',
  shoe: 'M3 15.5V9l4 1.5 3-3 2 4 6.5 2.2c1.6.5 2.5 1.6 2.5 2.8v1H3z',
  bag: 'M5 8h14l-1.2 12H6.2zM9 8V6.5a3 3 0 0 1 6 0V8',
};

/* =====================================================================
   État et enregistrement
   ===================================================================== */
const EMPTY = () => ({ version: 1, accounts: [], sales: [], listings: [], views: [], log: [], proposals: [], snipeFavorites: [], snipeQueries: [], snipeMaxPrice: null, snipeAutoEnabled: false, snipeSpeed: 500, snipeFilters: { order: 'newest_first', brands: [], size: '', statusIds: [], colorIds: [], catalogIds: [], countryIds: [], clothing: '', priceFrom: null, particularOnly: true, brandOnly: false }, settings: { goal: 0, defaultCostPct: 0 }, buyer: { accountName: '', accessToken: '' }, autoBuy: { enabled: false, maxPrice: 50, minProfitPct: 20 },
  automations: {
    offer:       { enabled: false, pctBelow: 15 },
    message:     { enabled: false, template: 'Bonjour, est-ce que l\'article est toujours disponible ?' },
    favourite:   { enabled: false },
    bump:        { enabled: false, intervalMin: 60 },
    acceptOffer: { enabled: false, minPrice: 10 },
    sellerWatch: { enabled: false, sellers: [] },
    feedback:    { enabled: false, template: 'Super vendeur, transaction rapide !' },
  }
});
let ST = EMPTY();
function normalize(s) {
  const e = EMPTY();
  if (!s || typeof s !== 'object') return e;
  for (const k of ['accounts', 'sales', 'listings', 'views', 'log', 'proposals', 'snipeFavorites']) e[k] = Array.isArray(s[k]) ? s[k] : [];
  if (Array.isArray(s.snipeQueries) && s.snipeQueries.some(x => x)) e.snipeQueries = s.snipeQueries;
  if (s.snipeAutoEnabled === true) e.snipeAutoEnabled = true;
  if ([200, 333, 500, 1000].includes(+s.snipeSpeed)) e.snipeSpeed = +s.snipeSpeed;
  if (s.snipeMaxPrice != null) e.snipeMaxPrice = +s.snipeMaxPrice || null;
  if (s.snipeFilters && typeof s.snipeFilters === 'object') {
    const sf = s.snipeFilters;
    e.snipeFilters.order = ['newest_first','price_low_to_high','price_high_to_low','relevance','popularity'].includes(sf.order) ? sf.order : 'newest_first';
    e.snipeFilters.brands = Array.isArray(sf.brands) ? sf.brands.filter(b => typeof b === 'string' && b) : (sf.brand ? [sf.brand] : []);
    e.snipeFilters.size = typeof sf.size === 'string' ? sf.size : '';
    e.snipeFilters.statusIds = Array.isArray(sf.statusIds) ? sf.statusIds : [];
    e.snipeFilters.colorIds = Array.isArray(sf.colorIds) ? sf.colorIds : [];
    e.snipeFilters.catalogIds = Array.isArray(sf.catalogIds) ? sf.catalogIds : [];
    e.snipeFilters.countryIds = Array.isArray(sf.countryIds) ? sf.countryIds : [];
    e.snipeFilters.clothing = typeof sf.clothing === 'string' ? sf.clothing : '';
    e.snipeFilters.priceFrom = sf.priceFrom != null ? +sf.priceFrom || null : null;
    e.snipeFilters.particularOnly = sf.particularOnly !== false;
    e.snipeFilters.brandOnly = sf.brandOnly === true;
  }
  if (s.autoBuy && typeof s.autoBuy === 'object') {
    e.autoBuy.enabled = s.autoBuy.enabled === true;
    e.autoBuy.maxPrice = +s.autoBuy.maxPrice > 0 ? +s.autoBuy.maxPrice : 50;
    e.autoBuy.minProfitPct = +s.autoBuy.minProfitPct >= 0 ? +s.autoBuy.minProfitPct : 20;
  }
  if (s.automations && typeof s.automations === 'object') {
    const src = s.automations;
    const def = e.automations;
    for (const k of Object.keys(def)) {
      if (src[k] && typeof src[k] === 'object') Object.assign(def[k], src[k]);
      def[k].enabled = def[k].enabled === true;
    }
    if (Array.isArray(src.sellerWatch?.sellers)) def.sellerWatch.sellers = src.sellerWatch.sellers.filter(x => typeof x === 'string' && x);
  }
  e.settings = { ...e.settings, ...(s.settings || {}) };
  if (!['dark', 'dark-blue', 'dark-red', 'dark-green', 'dark-purple', 'light', 'light-red'].includes(e.settings.theme)) delete e.settings.theme;
  if (!['gradient', 'line', 'smooth', 'bars'].includes(e.settings.chartStyle)) e.settings.chartStyle = 'gradient';
  e.accounts.forEach(a => { a.wallet = a.wallet || { available: 0, pending: 0 }; a.status = a.status || 'ok'; });
  return e;
}
const saveEl = $('#save');
function setSave(txt, err) {
  saveEl.textContent = txt; saveEl.classList.toggle('err', !!err);
  const rs = document.getElementById('reg-status');
  if (rs) { // pastille d'état dans l'en-tête des Réglages
    document.getElementById('reg-status-txt').textContent = err ? 'Erreur' : txt.startsWith('Enregistrement') || txt.startsWith('Chargement') ? txt : 'Enregistré';
    rs.classList.toggle('err', !!err);
    rs.classList.toggle('ok', !err && !/…$/.test(txt));
  }
}
const store = {
  mode: 'local', timer: 0,
  async load() {
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      try {
        const r = await fetch('api/state', { cache: 'no-store' });
        if (r.ok && (r.headers.get('content-type') || '').includes('json')) { this.mode = 'server'; return await r.json(); }
      } catch (e) { /* pas de serveur : stockage navigateur */ }
    }
    try { const t = localStorage.getItem('vd-state'); return t ? JSON.parse(t) : null; } catch (e) { return null; }
  },
  save() { clearTimeout(this.timer); setSave('Enregistrement…'); this.timer = setTimeout(() => this.flush(), 350); },
  async flush() {
    const txt = JSON.stringify(ST);
    if (this.mode === 'server') {
      try {
        const r = await fetch('api/state', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: txt });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        setSave('Enregistré');
      } catch (e) { setSave("Échec de l'enregistrement : le serveur est-il lancé ?", true); }
    } else {
      try { localStorage.setItem('vd-state', txt); setSave('Enregistré dans ce navigateur'); }
      catch (e) { setSave('Stockage plein : exporte une sauvegarde', true); }
    }
  },
};
function addLog(kind, text, accountId) {
  ST.log.unshift({ id: uid(), t: Date.now(), kind, text, accountId: accountId || null });
  if (ST.log.length > 300) ST.log.length = 300;
}
function commit(kind, text, accountId) {
  if (text) addLog(kind, text, accountId);
  store.save();
  render();
}
const accById = id => ST.accounts.find(a => a.id === id);
const accName = id => (accById(id) || { name: '—' }).name;
function newAccount(p = {}) {
  return { id: uid(), name: p.name || 'Nouveau compte', handle: p.handle || '', vintedId: p.vintedId || '', domain: p.domain || '', status: p.status || 'ok', note: p.note || '', wallet: { available: 0, pending: 0 }, createdAt: Date.now(), lastSync: null, lastErrors: [] };
}

/* ---------- calculs de base ---------- */
const costOf = s => (s.cost != null && s.cost !== '') ? +s.cost : (+ST.settings.defaultCostPct || 0) * s.price / 100;
const feesOf = s => (s.fees != null && s.fees !== '') ? +s.fees : ((+ST.settings.fraisVinted || 0) * (+s.price || 0) / 100 + (+ST.settings.fraisFixed || 0));
const profitOf = s => s.price - costOf(s) - feesOf(s);
let SALES = [];      // ventes comptées (hors annulées), triées par date
let LISTINGS = [];   // annonces publiées (avec date), triées
function prepare() {
  SALES = ST.sales.filter(s => s.status !== 'cancelled' && isFinite(s.price) && isFinite(s.date))
    .map(s => ({ ...s, t: +s.date, cost: costOf(s), profit: profitOf(s), fees: +s.fees || 0 }))
    .sort((a, b) => a.t - b.t);
  LISTINGS = ST.listings.filter(l => l.publishedAt && l.status !== 'sourcing' && l.status !== 'draft').map(l => ({ ...l, t: +l.publishedAt })).sort((a, b) => a.t - b.t);
}
function salesIn(t0, t1, acc) { const a = +t0, b = +t1; return SALES.filter(o => o.t >= a && o.t < b && (!acc || o.accountId === acc)); }
function totals(list) {
  let profit = 0, ca = 0, cost = 0, fees = 0;
  for (const o of list) { profit += o.profit; ca += o.price; cost += o.cost; fees += o.fees; }
  return { profit, ca, cost, fees, n: list.length };
}
function viewsIn(t0, t1, acc) {
  const a = startOfDay(new Date(+t0)).getTime(), b = +t1;
  let v = 0;
  for (const e of ST.views) {
    if (acc && e.accountId !== acc) continue;
    const t = fromYmd(e.date).getTime();
    if (t >= a && t < b) v += +e.views || 0;
  }
  return v;
}
function pubsIn(t0, t1, acc) { const a = +t0, b = +t1; return LISTINGS.filter(l => l.t >= a && l.t < b && (!acc || l.accountId === acc)).length; }

/* ---------- périodes ---------- */
function getRange(key) {
  const NOW = new Date(), T = startOfDay(NOW);
  switch (key) {
    case 'today': return { key, start: T, end: NOW, pStart: addDays(T, -1), pEnd: addDays(NOW, -1), gran: 'hour', cmp: 'vs hier, même heure' };
    case 'yesterday': return { key, start: addDays(T, -1), end: T, pStart: addDays(T, -2), pEnd: addDays(T, -1), gran: 'hour', cmp: 'vs avant-hier' };
    case '7d': return { key, start: addDays(T, -6), end: NOW, pStart: addDays(T, -13), pEnd: addDays(NOW, -7), gran: 'day', cmp: "vs les 7 jours d'avant, même heure" };
    case 'month': {
      const y = T.getFullYear(), m = T.getMonth();
      const last = new Date(y, m, 0).getDate();
      const pEnd = new Date(y, m - 1, Math.min(NOW.getDate(), last), NOW.getHours(), NOW.getMinutes(), NOW.getSeconds());
      return { key, start: new Date(y, m, 1), end: NOW, pStart: new Date(y, m - 1, 1), pEnd, gran: 'day', cmp: 'vs le mois dernier, même jour' };
    }
    case 'lastmonth': {
      const y = T.getFullYear(), m = T.getMonth();
      return { key, start: new Date(y, m - 1, 1), end: new Date(y, m, 1), pStart: new Date(y, m - 2, 1), pEnd: new Date(y, m - 1, 1), gran: 'day', cmp: "vs le mois d'avant" };
    }
    case 'all': return { key, start: new Date(0), end: new Date(8.64e15), gran: 'day' };
    default: return { key: '30d', start: addDays(T, -29), end: NOW, pStart: addDays(T, -59), pEnd: addDays(NOW, -30), gran: 'day', cmp: "vs les 30 jours d'avant, même heure" };
  }
}
function buckets(r) {
  const out = [];
  if (r.gran === 'hour') {
    const d = startOfDay(r.start);
    const lab = r.key === 'today' ? "Aujourd'hui" : 'Hier';
    for (let h = 0; h < 24; h++) {
      const s = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h);
      if (s >= r.end) break;
      const e = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h + 1);
      out.push({ s, e: e > r.end ? r.end : e, short: hh(h), long: lab + ', ' + hh(h) + '–' + hh(h + 1) });
    }
  } else {
    for (let s = new Date(r.start); s < r.end; s = addDays(s, 1)) {
      const e = addDays(s, 1);
      out.push({ s, e: e > r.end ? r.end : e, short: ddmm(s), long: longDay(s) });
    }
  }
  return out;
}
function seriesFor(r, acc) {
  const B = buckets(r);
  const list = salesIn(r.start, r.end, acc);
  const profit = B.map(() => 0), ca = B.map(() => 0), n = B.map(() => 0);
  let bi = 0;
  for (const o of list) {
    while (bi < B.length - 1 && o.t >= +B[bi].e) bi++;
    profit[bi] += o.profit; ca[bi] += o.price; n[bi]++;
  }
  return { B, list, profit, ca, n, pubs: B.map(b => pubsIn(b.s, b.e, acc)) };
}

/* =====================================================================
   Graphiques SVG
   ===================================================================== */
function niceStep(raw, integer) {
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const mults = integer && mag < 10 ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
  let step = mag * mults.find(m => m * mag >= raw - 1e-9);
  if (integer) step = Math.max(1, Math.round(step));
  return step;
}
function niceScale(max, intervals, integer) {
  if (!(max > 0)) max = integer ? 4 : 100;
  const step = niceStep(max / intervals, integer);
  const top = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let k = 0; k * step <= top + step * 1e-6; k++) ticks.push(+(k * step).toFixed(6));
  return { top, ticks };
}
function niceFixed(max, intervals, integer) {
  if (!(max > 0)) max = integer ? intervals : 1;
  const step = niceStep(max / intervals, integer);
  return { top: step * intervals, ticks: range(0, intervals).map(k => +(k * step).toFixed(6)) };
}
const tip = $('#tip');
let tipTimer = 0;
const tipRows = (title, rows) => `<div class="tip-t">${esc(title)}</div>` +
  rows.map(([k, v, c]) => `<div class="tip-r"><span><i style="background:${c}"></i>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');

/* ---------- apparition au scroll (liée à la position, progressive dans les deux sens) ----------
   Fluidité : les positions sont mesurées seulement quand la page change (pas à chaque scroll),
   la progression est lissée à chaque image (rAF) et seuls transform/opacity sont écrits. */
const SR_SEL = '.grid > .cell, .kpi, .wallet, .card, .board > li';
const SR_RANGE = 0.42; // part de la hauteur d'écran sur laquelle un bloc se construit
const SR_EASE = 0.16;  // part de l'écart rattrapée par image à 60 i/s (plus haut = plus nerveux)
const SR_REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
let srEls = [], srDirty = true, srRaf = 0, srLast = 0;
const srOn = () => !SR_REDUCED && ST.settings?.scrollAnim !== false;
function srMeasure() {
  srDirty = false;
  srEls = srEls.filter(el => el.isConnected);
  const vh = innerHeight;
  for (const el of srEls) {
    let top = el._srOff * vh;
    for (let n = el; n; n = n.offsetParent) top += n.offsetTop; // position de mise en page : ignore le transform de l'animation
    el._srTop = top;
    el._srCharts = el.querySelectorAll('.chart');
  }
}
function srApply(el, p) {
  const s = el.style;
  if (p >= 0.999) { s.transform = s.opacity = s.willChange = ''; }
  else {
    const k = 1 - p;
    s.willChange = 'transform,opacity';
    s.opacity = Math.min(1, p * 1.6 - 0.1).toFixed(3);
    s.transform = `perspective(900px) translate3d(0,${(k * 110).toFixed(1)}px,0) rotateX(${(k * 16).toFixed(2)}deg) scale(${(0.88 + p * 0.12).toFixed(4)})`;
  }
  for (const c of el._srCharts) {
    c.style.setProperty('--p', p.toFixed(3));
    c.style.setProperty('--q', Math.min(1, Math.max(0, (p - 0.3) / 0.7)).toFixed(3));
  }
}
function srTick(now) {
  srRaf = 0;
  if (srDirty) srMeasure();
  const vh = innerHeight, y = scrollY, on = srOn();
  const dt = srLast ? Math.min(64, now - srLast) : 16.7;
  srLast = now;
  const a = 1 - Math.pow(1 - SR_EASE, dt / 16.7); // lissage indépendant de la fréquence d'écran
  let moving = false;
  for (const el of srEls) {
    const t = on ? Math.min(1, Math.max(0, (vh - (el._srTop - y)) / (vh * SR_RANGE))) : 1;
    if (el._srP === undefined) { el._srP = 0; srApply(el, 0); } // nouveau bloc : part de l'état caché
    let p = el._srP;
    if (p === t) continue;
    p = on ? p + (t - p) * a : t;
    if (Math.abs(t - p) < 0.002) p = t; else moving = true;
    el._srP = p;
    srApply(el, p);
  }
  const max = document.documentElement.scrollHeight - vh;
  const bar = document.querySelector('.scroll-prog');
  if (bar) bar.style.transform = 'scaleX(' + (max > 0 ? (y / max).toFixed(4) : 0) + ')'; // sur la barre seule : une variable sur <html> recalculerait toute la page
  if (moving) srKick(); else srLast = 0;
}
function srKick() { if (!srRaf) srRaf = requestAnimationFrame(srTick); }
function srUpdate() { srDirty = true; srKick(); }
function observeReveal() {
  document.querySelectorAll(SR_SEL).forEach((el, i) => {
    if (el.classList.contains('sr')) return;
    el.classList.add('sr');
    el._srOff = (i % 4) * 0.045; // voisins décalés : ils arrivent l'un après l'autre
    srEls.push(el);
  });
  srUpdate(); // le contenu a changé : les positions sont à remesurer
}
new MutationObserver(observeReveal).observe(document.body, { childList: true, subtree: true });
addEventListener('scroll', srKick, { passive: true, capture: true });
addEventListener('resize', srUpdate);
addEventListener('load', srUpdate);
observeReveal();
function chartStyle() { return (ST.settings && ST.settings.chartStyle) || 'gradient'; }
function smoothPath(pts) {
  if (pts.length < 2) return pts.length ? `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}` : '';
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}
function renderChart(el, spec) {
  el._spec = spec;
  const W = Math.max(240, Math.round(el.getBoundingClientRect().width));
  if (!el.isConnected || el.offsetParent === null) { el._w = 0; return; }
  el._w = W;
  const H = W < 560 ? 205 : 238;
  const n = spec.labels.length;
  const isLine = spec.kind === 'line';
  const s0 = spec.series[0].values, s1 = spec.series[1] ? spec.series[1].values : null;
  const main = spec.kind === 'stack' ? s0.map((v, i) => v + s1[i]) : s0;
  const minV = Math.min(0, ...main);
  const maxL = Math.max(0, ...main);
  const sc = niceScale(Math.max(maxL, -minV), 4, spec.intY);
  const lo = minV < 0 ? -Math.ceil(-minV / (sc.ticks[1] || 1)) * (sc.ticks[1] || 1) : 0;
  const ticks = minV < 0 ? range(Math.round(lo / sc.ticks[1]), sc.ticks.length - 1).map(k => k * sc.ticks[1]) : sc.ticks;
  const yl = ticks.map(spec.fmtY);
  const CW = 6.7;
  const left = Math.ceil(Math.max(...yl.map(s => s.length)) * CW) + 12;
  let scR = null, ylR = [], right = isLine ? 6 : 2;
  if (spec.kind === 'combo') {
    scR = niceFixed(Math.max(0, ...s1), sc.ticks.length - 1, true);
    ylR = scR.ticks.map(spec.fmtYR);
    right = Math.ceil(Math.max(...ylR.map(s => s.length)) * CW) + 12;
  }
  const top = 24, bottom = 26;
  const pw = W - left - right, ph = H - top - bottom;
  const Y = v => top + ph - ((v - lo) / (sc.top - lo)) * ph;
  const YR = v => top + ph - (v / scR.top) * ph;
  const band = pw / Math.max(1, n);
  const pad = isLine ? 6 : 0;
  const X = i => isLine ? (n === 1 ? left + pw / 2 : left + pad + i * (pw - 2 * pad) / (n - 1)) : left + band * (i + 0.5);
  const f1 = v => v.toFixed(1);
  let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(spec.aria)}">`;
  if (isLine) s += `<defs><linearGradient id="g-${spec.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${spec.color};stop-opacity:.28"/><stop offset="1" style="stop-color:${spec.color};stop-opacity:0"/></linearGradient></defs>`;
  ticks.forEach((t, k) => {
    const y = f1(Y(t));
    s += `<line class="${t === 0 ? 'gl0' : 'gl'}" x1="${left}" x2="${W - right}" y1="${y}" y2="${y}"/>`;
    s += `<text class="ax" x="${left - 10}" y="${y}" text-anchor="end" dominant-baseline="middle">${esc(yl[k])}</text>`;
  });
  if (scR) scR.ticks.forEach((t, k) => { s += `<text class="ax" x="${W - right + 10}" y="${f1(YR(t))}" dominant-baseline="middle">${esc(ylR[k])}</text>`; });
  if (!isLine) s += `<rect class="hb" x="0" y="${top}" width="${f1(band)}" height="${ph}" visibility="hidden"/>`;
  const maxLab = Math.max(2, Math.floor(pw / 58));
  const stepL = Math.max(1, Math.ceil(n / maxLab));
  for (let i = n - 1; i >= 0; i -= stepL) {
    let x = X(i), anchor = 'middle';
    const lab = spec.labels[i].short, half = lab.length * 3.4;
    if (x + half > W) { x = W; anchor = 'end'; }
    if (x - half < 0) { x = 0; anchor = 'start'; }
    s += `<text class="ax" x="${f1(x)}" y="${H - 6}" text-anchor="${anchor}">${esc(lab)}</text>`;
  }
  const geo = { n, isLine, left, pad, pw, band, top, ph, X: [], Y: [] };
  if (isLine) {
    const cstyle = chartStyle();
    const pts = s0.map((v, i) => [X(i), Y(v)]);
    pts.forEach(p => { geo.X.push(p[0]); geo.Y.push(p[1]); });
    const base = f1(Y(0));
    if (cstyle === 'bars') {
      const bw = Math.max(2, Math.min(26, band * 0.6));
      for (let i = 0; i < n; i++) {
        if (s0[i] <= 0) continue;
        const y = Y(s0[i]);
        s += `<rect class="ba" x="${f1(pts[i][0] - bw / 2)}" y="${f1(y)}" width="${f1(bw)}" height="${f1(Y(0) - y)}" rx="1.5" style="--k:${(i / Math.max(1, n)).toFixed(3)};fill:${spec.color};opacity:.82"></rect>`;
      }
    }
    const topPath = cstyle === 'smooth' ? smoothPath(pts) : pts.map((p, i) => (i ? 'L' : 'M') + f1(p[0]) + ',' + f1(p[1])).join('');
    const filled = cstyle === 'gradient' || cstyle === 'smooth';
    if (filled && n > 1) s += `<path d="${topPath}L${f1(pts[n - 1][0])},${base}L${f1(pts[0][0])},${base}Z" class="ar-a" style="fill:url(#g-${spec.id})"></path>`;
    if (spec.avg != null && maxL > 0) {
      const ya = f1(Y(spec.avg));
      s += `<line class="al" x1="${left}" x2="${W - right}" y1="${ya}" y2="${ya}"/><text class="avg" x="${W - right}" y="${f1(Y(spec.avg) - 7)}" text-anchor="end">${esc(W < 560 && spec.avgShort ? spec.avgShort : spec.avgText)}</text>`;
    }
    if (cstyle !== 'bars') s += `<path d="${topPath}" fill="none" style="stroke:${spec.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" pathLength="1" class="ln-a" stroke-dasharray="1"></path>`;
    if (cstyle === 'gradient' && n <= 48) pts.forEach((p, i) => { s += `<circle class="pt" cx="${f1(p[0])}" cy="${f1(p[1])}" r="3.6" style="stroke:${spec.color};--k:${(i / Math.max(1, n - 1)).toFixed(3)}"/>`; });
    let im = 0;
    s0.forEach((v, i) => { if (v > s0[im]) im = i; });
    if (s0[im] > 0) s += `<text class="vl" x="${f1(clamp(pts[im][0], left + 30, W - right - 30))}" y="${f1(pts[im][1] - 11)}" text-anchor="middle">${esc(spec.fmtV(s0[im]))}</text>`;
    if (n > 1 && im !== n - 1 && maxL > 0) s += `<text class="vl" x="${f1(pts[n - 1][0] - 7)}" y="${f1(pts[n - 1][1] - 11)}" text-anchor="end">${esc(spec.fmtV(s0[n - 1]))}</text>`;
    s += `<g class="hv" visibility="hidden"><line class="gd" x1="0" x2="0" y1="${top}" y2="${top + ph}"/><circle class="hd" r="5" cx="0" cy="0" style="fill:${spec.color};stroke:var(--bg);stroke-width:2"/></g>`;
  } else {
    const bw = Math.max(2, Math.min(30, band * 0.72));
    const base = Y(0);
    for (let i = 0; i < n; i++) {
      const x = f1(X(i) - bw / 2);
      geo.X.push(X(i));
      if (spec.kind === 'stack') {
        const y1 = Y(s0[i]), y2 = Y(s0[i] + s1[i]);
        const bg = `begin="${Math.min(0.15 + i * 0.035, 1.1).toFixed(3)}s"`;
        if (s0[i] > 0) s += `<rect class="ba" x="${x}" y="${f1(y1)}" width="${f1(bw)}" height="${f1(base - y1)}" style="--k:${(i / Math.max(1, n)).toFixed(3)};fill:${spec.series[0].color}"></rect>`;
        if (s1[i] > 0) s += `<rect x="${x}" y="${f1(y2)}" width="${f1(bw)}" height="${f1(Math.max(0.8, y1 - y2 - (s0[i] > 0 ? 1 : 0)))}" rx="1.5" style="fill:${spec.series[1].color}"></rect>`;
      } else {
        const y1 = Y(Math.max(0, s0[i]));
        const bg = `begin="${Math.min(0.15 + i * 0.035, 1.1).toFixed(3)}s"`;
        if (s0[i] > 0) s += `<rect class="ba" x="${x}" y="${f1(y1)}" width="${f1(bw)}" height="${f1(base - y1)}" rx="1.5" style="--k:${(i / Math.max(1, n)).toFixed(3)};fill:${spec.series[0].color};opacity:.82"></rect>`;
      }
    }
    if (spec.kind === 'combo') {
      const pts = s1.map((v, i) => [X(i), YR(v)]);
      pts.forEach(p => geo.Y.push(p[1]));
      s += `<path d="${pts.map((p, i) => (i ? 'L' : 'M') + f1(p[0]) + ',' + f1(p[1])).join('')}" fill="none" style="stroke:${spec.series[1].color}" stroke-width="2" stroke-linejoin="round" pathLength="1" class="ln-a" stroke-dasharray="1"></path>`;
      if (n <= 48) pts.forEach((p, i) => { s += `<circle class="pt" cx="${f1(p[0])}" cy="${f1(p[1])}" r="3" style="stroke:${spec.series[1].color};--k:${(i / Math.max(1, n - 1)).toFixed(3)}"/>`; });
      s += `<g class="hv" visibility="hidden"><circle class="hd" r="4.5" cx="0" cy="0" style="fill:${spec.series[1].color};stroke:var(--bg);stroke-width:2"/></g>`;
    }
  }
  s += '</svg>';
  el.innerHTML = s;
  el._geo = geo;
  attachHover(el);
}
function attachHover(el) {
  if (el._hov) return;
  el._hov = true;
  const svgOf = () => el.querySelector('svg');
  const show = e => {
    const g = el._geo, spec = el._spec;
    const svg = svgOf();
    if (!g || !g.n || !svg) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    let i = g.isLine
      ? (g.n === 1 ? 0 : Math.round((x - g.left - g.pad) / ((g.pw - 2 * g.pad) / (g.n - 1))))
      : Math.floor((x - g.left) / g.band);
    i = clamp(i, 0, g.n - 1);
    const hv = svg.querySelector('.hv');
    if (hv) {
      hv.setAttribute('visibility', 'visible');
      const gd = hv.querySelector('.gd');
      if (gd) { gd.setAttribute('x1', g.X[i]); gd.setAttribute('x2', g.X[i]); }
      const hd = hv.querySelector('.hd');
      if (hd && g.Y.length) { hd.setAttribute('cx', g.X[i]); hd.setAttribute('cy', g.Y[i]); }
    }
    const hb = svg.querySelector('.hb');
    if (hb) { hb.setAttribute('visibility', 'visible'); hb.setAttribute('x', (g.left + g.band * i).toFixed(1)); }
    tip.innerHTML = spec.tip(i);
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let tx = e.clientX + 16, ty = e.clientY - th - 12;
    if (tx + tw > window.innerWidth - 8) tx = e.clientX - tw - 16;
    if (ty < 8) ty = e.clientY + 18;
    tip.style.left = Math.max(8, tx) + 'px';
    tip.style.top = ty + 'px';
    clearTimeout(tipTimer);
  };
  const hide = e => {
    const run = () => {
      tip.hidden = true;
      const svg = svgOf();
      if (!svg) return;
      const hv = svg.querySelector('.hv'); if (hv) hv.setAttribute('visibility', 'hidden');
      const hb = svg.querySelector('.hb'); if (hb) hb.setAttribute('visibility', 'hidden');
    };
    clearTimeout(tipTimer);
    if (e && e.pointerType === 'touch') tipTimer = setTimeout(run, 1600); else run();
  };
  el.addEventListener('pointermove', show);
  el.addEventListener('pointerdown', show);
  el.addEventListener('pointerleave', hide);
}
function spark(values, color) {
  const n = values.length, W = 300, H = 30;
  if (!n) return '<div class="spark"></div>';
  const max = Math.max(0, ...values) || 1;
  const pts = values.map((v, i) => [n === 1 ? W : i * W / (n - 1), H - 3 - (Math.max(0, v) / max) * (H - 6)]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('');
  const last = pts[n - 1];
  return `<div class="spark" style="color:${color}"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" fill="none" style="stroke:${color}" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg><i style="top:${(last[1] / H * 100).toFixed(1)}%;background:${color}"></i></div>`;
}
function thumb(o) {
  const src = o.photo || (o.photos && o.photos[0]);
  if (src && /^(https:\/\/|photos\/[a-f0-9]+\.jpg$|data:image\/)/.test(src)) return `<span class="th"><img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>`;
  const c = CAT[o.category] || CAT[guessCat(o.title)];
  return `<span class="th"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[c.icon]}" style="fill:var(--slate-2)"/></svg></span>`;
}

/* =====================================================================
   Tableau de bord
   ===================================================================== */
const UI = { period: '30d', livePeriod: '30d', acc: null, sort: 'profit', showAll: false, page: 'dashboard', vLimit: 200, aLimit: 200,
  snipeItems: [], snipeBrandStats: {}, snipeSeenUrls: new Set(), snipeSeenTitles: new Set(), snipeScanning: false, snipeLastScan: null, snipeCountdown: 0, snipeTab: 'live' };
try { const p = localStorage.getItem('vd-period') || localStorage.getItem('vd-period-default'); if (p) UI.period = p; } catch (e) { /* stockage indisponible */ }

function deltaHTML(cur, prev, cmp) {
  if (!(prev > 0)) return (cur > 0 ? '<b class="up">nouveau</b> ' : '<b class="flat">—</b> ') + esc(cmp);
  const p = (cur - prev) / prev * 100;
  const up = p >= 0;
  return `<b class="${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${pctTxt(p)}</b> ${esc(cmp)}`;
}
function renderKpis(r, s) {
  const cur = totals(s.list);
  const prev = totals(salesIn(r.pStart, r.pEnd, UI.acc));
  const vCur = viewsIn(r.start, r.end, UI.acc), vPrev = viewsIn(r.pStart, r.pEnd, UI.acc);
  const unit = r.gran === 'hour' ? 'heure' : 'jour';
  const per = s.B.length ? cur.n / s.B.length : 0;
  const noCost = s.list.filter(o => o.cost === 0 && (ST.sales.find(x => x.id === o.id) || {}).cost == null).length;
  const cards = [
    { l: 'Bénéfice', v: eur(cur.profit), cls: cur.profit < 0 ? 'neg' : 'pos', d: deltaHTML(cur.profit, prev.profit, r.cmp), s: `achats ${eur(cur.cost)} · frais ${eur(cur.fees)}${noCost ? ` · ${int(noCost)} sans coût` : ''}`, sp: spark(s.profit, 'var(--green)') },
    { l: "Chiffre d'affaires", v: eur(cur.ca), d: deltaHTML(cur.ca, prev.ca, r.cmp), s: `panier moyen ${cur.n ? eur2(cur.ca / cur.n) : '—'}`, sp: spark(s.ca, 'var(--lavender)') },
    { l: 'Commandes', v: int(cur.n), d: deltaHTML(cur.n, prev.n, r.cmp), s: `${NF1.format(per)} par ${unit}`, sp: spark(s.n, 'var(--blue)') },
    { l: 'Vues', v: int(vCur), d: deltaHTML(vCur, vPrev, r.cmp), s: vCur ? `conversion ${NF2.format(cur.n / vCur * 100)}${NB}%` : 'vues relevées à chaque synchro', sp: spark(s.vues, 'var(--purple)') },
  ];
  $('#kpis').innerHTML = cards.map(c => `<div class="kpi"><div class="kpi-l">${esc(c.l)}</div><div class="kpi-v${c.cls ? ' ' + c.cls : ''}" data-final="${esc(c.v)}">${esc(c.v)}</div><div class="kpi-d">${c.d}</div><div class="kpi-s tn">${esc(c.s)}</div>${c.sp}</div>`).join('');
  animKpis();
}
function animKpis() {
  const dur = 650, els = $$('#kpis .kpi-v');
  els.forEach(el => {
    const raw = el.dataset.final || el.textContent;
    const m = raw.match(/^([^0-9\-]*)(-?[\d\s,\.]+)(.*)$/);
    if (!m) return;
    const pre = m[1], num = parseFloat(m[2].replace(/[\s ]/g, '').replace(',', '.')), suf = m[3];
    if (isNaN(num)) return;
    const start = performance.now();
    const step = ts => {
      const t = Math.min(1, (ts - start) / dur);
      const ease = 1 - Math.pow(1 - t, 3);
      const cur = num * ease;
      el.textContent = pre + (Number.isInteger(num) ? Math.round(cur).toLocaleString('fr-FR') : cur.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) + suf;
      if (t < 1) requestAnimationFrame(step);
      else el.textContent = raw;
    };
    requestAnimationFrame(step);
  });
}
function walletTotals(acc) {
  const list = ST.accounts.filter(a => !acc || a.id === acc);
  return { dispo: sum(list.map(a => +a.wallet.available || 0)), wait: sum(list.map(a => +a.wallet.pending || 0)) };
}
function renderWallet() {
  const w = walletTotals(UI.acc);
  $('#w-dispo').textContent = `${eur2(w.dispo)} disponibles`;
  $('#w-wait').textContent = `${eur2(w.wait)} en attente de validation`;
  const goal = +ST.settings.goal || 0;
  const NOW = new Date();
  const ca = totals(salesIn(new Date(NOW.getFullYear(), NOW.getMonth(), 1), NOW, UI.acc)).ca;
  const daysInMonth = new Date(NOW.getFullYear(), NOW.getMonth() + 1, 0).getDate();
  const daysPassed = NOW.getDate() + NOW.getHours() / 24;
  const monthRatio = daysPassed / daysInMonth;
  const projected = monthRatio > 0.05 ? Math.round(ca / monthRatio) : null;
  if (!goal) {
    const projStr = projected ? ` · prévision fin de mois : <b class="tn">${esc(eur(projected))}</b>` : '';
    $('#goal').innerHTML = `<span>CA de ${esc(MONTH.format(NOW))} : <b class="tn">${esc(eur(ca))}</b>${projStr}</span><a class="link" href="#reglages">Définir un objectif</a>`;
    return;
  }
  const pct = ca / goal * 100;
  const projHtml = projected ? `<span style="color:${projected >= goal ? 'var(--green)' : 'var(--muted)'}">Prévision : ${esc(eur(projected))}</span>` : '';
  $('#goal').innerHTML = `<span>Objectif ${esc(MONTH.format(NOW))}</span><span class="gbar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(Math.min(100, pct))}"><span style="width:${Math.min(100, pct).toFixed(1)}%"></span></span><span class="tn"><b>${esc(eur(ca))}</b> / ${esc(eur(goal))} · ${Math.round(pct)}${NB}%</span>${projHtml}<a class="link" href="#reglages">Modifier</a>`;
}
function renderCharts(r, s) {
  const unit = r.gran === 'hour' ? 'heure' : 'jour';
  const nB = Math.max(1, s.B.length);
  $('#t-profit').textContent = `Bénéfice par ${unit}`;
  const L = s.B;
  const avgP = sum(s.profit) / nB;
  renderChart($('#ch-profit'), {
    id: 'profit', kind: 'line', aria: `Bénéfice par ${unit}`, labels: L, color: 'var(--green)',
    series: [{ values: s.profit }], fmtY: v => eur(v), fmtV: v => eur2(v),
    avg: avgP, avgText: `moyenne ${eur2(avgP)} / ${unit}`, avgShort: `moy. ${eur2(avgP)}`,
    tip: i => tipRows(L[i].long, [['Bénéfice', eur2(s.profit[i]), 'var(--green)'], ['CA', eur2(s.ca[i]), 'var(--lavender)'], ['Commandes', int(s.n[i]), 'var(--blue)']]),
  });
  renderChart($('#ch-ca'), {
    id: 'ca', kind: 'combo', aria: `Chiffre d'affaires et commandes par ${unit}`, labels: L,
    series: [{ values: s.ca, color: 'var(--lavender)' }, { values: s.n, color: 'var(--blue)' }],
    fmtY: v => eur(v), fmtYR: v => int(v),
    tip: i => tipRows(L[i].long, [['CA', eur2(s.ca[i]), 'var(--lavender)'], ['Commandes', int(s.n[i]), 'var(--blue)'], ['Panier moyen', s.n[i] ? eur2(s.ca[i] / s.n[i]) : '—', 'var(--slate)']]),
  });
  // vues : relevées par jour (pas d'heure) → en vue horaire on montre les 7 derniers jours
  const vr = r.gran === 'hour' ? getRange('7d') : r;
  const VB = vr === r ? s.B : buckets(vr);
  const vues = VB.map(b => viewsIn(b.s, b.e, UI.acc));
  const avgV = sum(vues) / Math.max(1, VB.length);
  $('#t-vues').textContent = r.gran === 'hour' ? 'Vues par jour · 7 derniers jours' : 'Vues par jour';
  renderChart($('#ch-vues'), {
    id: 'vues', kind: 'line', aria: 'Vues par jour', labels: VB, color: 'var(--purple)',
    series: [{ values: vues }], fmtY: vuesAxis, fmtV: v => int(v), intY: true,
    avg: avgV, avgText: `moyenne ${int(avgV)} / jour`, avgShort: `moy. ${int(avgV)}`,
    tip: i => tipRows(VB[i].long, [['Vues', int(vues[i]), 'var(--purple)']]),
  });
  renderChart($('#ch-pub'), {
    id: 'pub', kind: 'stack', aria: `Publications et commandes par ${unit}`, labels: L, intY: true,
    series: [{ values: s.pubs, color: 'var(--blue)' }, { values: s.n, color: 'var(--bar-green)' }],
    fmtY: v => int(v),
    tip: i => tipRows(L[i].long, [['Publiés', int(s.pubs[i]), 'var(--blue)'], ['Commandes', int(s.n[i]), 'var(--bar-green)']]),
  });
}
function renderBoard() {
  const NOW = new Date();
  const map = Object.fromEntries(ST.accounts.map(a => [a.id, { id: a.id, n: 0, ca: 0, profit: 0 }]));
  for (const o of salesIn(addDays(startOfDay(NOW), -13), NOW)) { const m = map[o.accountId]; if (m) { m.n++; m.ca += o.price; m.profit += o.profit; } }
  const key = UI.sort;
  const rows = Object.values(map).sort((a, b) => b[key] - a[key] || b.profit - a.profit);
  const max = Math.max(...rows.map(r => Math.abs(r[key])), 0) || 1;
  const vis = UI.showAll ? rows : rows.slice(0, 6);
  $('#board').innerHTML = vis.map((r, i) => {
    const a = accById(r.id);
    return `<li class="brow" data-acc="${esc(a.id)}" role="button" tabindex="0" aria-pressed="${UI.acc === a.id}">
      <span class="b-r tn">${i + 1}</span><i class="b-d d-${esc(a.status)}" title="${esc((ACC_STATUS[a.status] || ACC_STATUS.ok).label)}"></i>
      <span class="b-n">${esc(a.name)}</span>
      <span class="b-t"><span class="f-${esc(a.status)}" style="width:${(Math.max(0, r[key]) / max * 100).toFixed(1)}%"></span></span>
      <span class="b-v tn">${plural(r.n, 'vente', 'ventes')}</span><span class="b-c tn">CA ${esc(eur(r.ca))}</span><span class="b-p tn${r.profit < 0 ? ' neg' : ''}">${esc(eur(r.profit))}</span></li>`;
  }).join('') || '<li class="empty">Ajoute un compte pour voir le classement.</li>';
  const rest = rows.length - 6;
  const more = $('#board-more');
  more.hidden = rest <= 0;
  more.textContent = UI.showAll ? 'Masquer les autres comptes' : `Voir les ${rest} autres comptes`;
  $$('#sort button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === key)));
}
function saleRow(o) {
  const d = new Date(o.t);
  const p = o.profit;
  return `<li class="sale" data-sale="${esc(o.id)}" tabindex="0"><span class="s-d">${ddmm(d)}</span>${thumb(o)}<span class="s-m"><span class="s-ti">${esc(o.title)}<em> · ${esc(accName(o.accountId))}</em></span><span class="s-meta">${ddmm(d)} · ${esc(eur2(o.price))}</span></span><span class="s-pr">${esc(eur2(o.price))}</span><span class="s-pf${p < 0 ? ' neg' : ''}">${p >= 0 ? '+' : '−'}${esc(eur2(Math.abs(p)))}</span></li>`;
}
function renderSalesShort(r) {
  const list = SALES.filter(o => !UI.acc || o.accountId === UI.acc).slice(-6).reverse();
  $('#sales').innerHTML = list.map(saleRow).join('') || '<li class="empty">Aucune vente pour l\'instant.</li>';
  $('#sales-count').textContent = plural(salesIn(r.start, r.end, UI.acc).length, 'vente', 'ventes') + ' sur la période';
}
const LOG_ICON = {
  sync: ['<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>', 'var(--green)'],
  import: ['<path d="M12 4v11M7 10l5 5 5-5"/><path d="M5 20h14"/>', 'var(--lavender)'],
  sale: ['<path d="M3 12V4h8l9 9-8 8z"/><circle cx="7.5" cy="8.5" r="1.4"/>', 'var(--blue)'],
  listing: ['<path d="M12 19V5M5 12l7-7 7 7"/>', 'var(--purple)'],
  account: ['<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>', 'var(--slate-2)'],
  delete: ['<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', 'var(--red)'],
  error: ['<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>', 'var(--amber)'],
};
function renderJournal() {
  const list = ST.log.filter(e => !UI.acc || !e.accountId || e.accountId === UI.acc).slice(0, 8);
  $('#journal').innerHTML = list.map(e => {
    const [ic, c] = LOG_ICON[e.kind] || LOG_ICON.account;
    const acc = e.accountId && accById(e.accountId);
    return `<li class="ev"><span class="ev-ic" style="--c:${c}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ic}</svg></span><div class="ev-b"><div class="ev-t">${esc(e.text)}</div><div class="ev-x">${esc(acc ? acc.name : 'Tous les comptes')}</div></div><time>${esc(rel(e.t))}</time></li>`;
  }).join('') || '<li class="empty">Rien pour l\'instant : les synchros, imports et modifications apparaîtront ici.</li>';
}
function renderFlow() {
  const NOW = new Date();
  const L = ST.listings.filter(l => !UI.acc || l.accountId === UI.acc);
  const S = ST.sales.filter(s => !UI.acc || s.accountId === UI.acc);
  const cl = k => L.filter(l => l.status === k).length;
  const cs = k => S.filter(s => s.status === k).length;
  const steps = [
    ['À sourcer', cl('sourcing'), 'var(--lavender)'],
    ['Prêts à publier', cl('draft'), 'var(--purple)'],
    ['En ligne', cl('online') + cl('reserved'), 'var(--blue)'],
    ['À envoyer', cs('ship'), 'var(--amber)'],
    ['Envoyés', cs('sent'), 'var(--slate-2)'],
    ['En attente de validation', cs('wait'), 'var(--green)'],
  ];
  $('#flow').innerHTML = steps.map(([l, n, c], i) => `<div class="fs"><span class="fs-step">${i + 1}/6</span><span class="fs-n">${int(n)}</span><span class="fs-l"><i style="background:${c}"></i>${esc(l)}</span></div>`).join('');
  const t30 = addDays(startOfDay(NOW), -29);
  const n30 = salesIn(t30, NOW, UI.acc).length;
  const p30 = pubsIn(t30, NOW, UI.acc);
  const c30 = S.filter(s => s.status === 'cancelled' && +s.date >= +t30).length;
  $('#flow-stats').innerHTML = `<span>Taux de vente 30 j <b class="tn">${p30 ? NF1.format(n30 / p30 * 100) + NB + '%' : '—'}</b></span><span>Publications 30 j <b class="tn">${int(p30)}</b></span><span>Annulées 30 j <b class="tn">${int(c30)}</b></span>`;
}
function renderHeat() {
  const NOW = new Date();
  const days = range(-6, 0).map(o => addDays(startOfDay(NOW), o));
  const grid = days.map(() => new Array(24).fill(0));
  for (const o of salesIn(days[0], NOW, UI.acc)) {
    const d = new Date(o.t);
    const r = days.findIndex(x => x.getDate() === d.getDate() && x.getMonth() === d.getMonth());
    if (r >= 0) grid[r][d.getHours()]++;
  }
  const max = Math.max(1, ...grid.flat());
  const shade = v => v ? `color-mix(in srgb, var(--purple) ${Math.round(22 + 78 * v / max)}%, var(--track))` : 'var(--track)';
  let h = '<span></span>' + range(0, 23).map(x => `<span class="hx">${x % 3 === 0 ? x : ''}</span>`).join('');
  days.forEach((d, r) => {
    h += `<span class="hl">${esc(longDay(d))}</span>`;
    h += grid[r].map((v, x) => `<span class="hc" style="background:${shade(v)}" title="${esc(longDay(d))} · ${hh(x)} : ${plural(v, 'vente', 'ventes')}"></span>`).join('');
  });
  $('#heat').innerHTML = h;
  $('#heat-scale').innerHTML = 'moins' + [0, 0.25, 0.5, 0.75, 1].map(f => `<i style="background:${f ? `color-mix(in srgb, var(--purple) ${Math.round(22 + 78 * f)}%, var(--track))` : 'var(--track)'}"></i>`).join('') + 'plus';
}
function renderCats(r) {
  const by = {};
  for (const o of salesIn(r.start, r.end, UI.acc)) {
    const k = CAT[o.category] ? o.category : guessCat(o.title);
    const c = by[k] || (by[k] = { cat: k, ca: 0, n: 0, p: 0 });
    c.ca += o.price; c.n++; c.p += o.profit;
  }
  const rows = Object.values(by).sort((a, b) => b.ca - a.ca).slice(0, 6);
  const max = rows.length ? rows[0].ca || 1 : 1;
  $('#cats').innerHTML = rows.map(c => `<li class="cat"><span class="cat-n">${esc(CAT[c.cat].label)}</span><span class="cat-t"><span style="width:${(c.ca / max * 100).toFixed(1)}%"></span></span><span class="cat-c">${esc(eur(c.ca))}</span><span class="cat-v tn">${plural(c.n, 'vente', 'ventes')}</span><span class="cat-m tn">${c.ca ? Math.round(c.p / c.ca * 100) : 0}${NB}%</span></li>`).join('') || '<li class="empty">Aucune vente sur cette période.</li>';
}
function renderDashboard() {
  const _dsec = document.querySelector('[data-view="dashboard"]');
  if (_dsec) { _dsec.classList.remove('dash-entered'); requestAnimationFrame(() => requestAnimationFrame(() => _dsec.classList.add('dash-entered'))); }
  const r = getRange(UI.period);
  const s = seriesFor(r, UI.acc);
  s.vues = s.B.map(b => viewsIn(b.s, b.e, UI.acc));
  $$('#tabs .tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.p === r.key)));
  $('#onboard').hidden = ST.accounts.length > 0;
  renderKpis(r, s);
  renderWallet();
  renderCharts(r, s);
  renderBoard();
  renderSalesShort(r);
  renderJournal();
  renderFlow();
  renderHeat();
  renderCats(r);
  renderDashExtras(r);
}
const _normTitle = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
function renderDashExtras(r) {
  const acc = UI.acc;
  const sales = salesIn(r.start, r.end, acc).filter(s => s.status !== 'cancelled');
  let brut = 0, fees = 0, cost = 0, profit = 0;
  for (const s of sales) { brut += s.price; fees += (+s.fees || 0); cost += costOf(s); profit += profitOf(s); }
  const brk = $('#sales-breakdown');
  if (brk) brk.innerHTML = [
    ['Ventes brutes', brut, false], ['Frais', -fees, true], ["Coût d'achat", -cost, true], ['Ventes nettes', brut - fees, false],
  ].map(([l, v, neg]) => `<div class="brk-row"><span>${l}</span><b class="${neg && v ? 'neg' : ''}">${v < 0 ? '-' : ''}${esc(eur2(Math.abs(v)))}</b></div>`).join('') +
    `<div class="brk-row total"><span>Bénéfice net</span><b class="${profit < 0 ? 'neg' : ''}">${esc(eur2(profit))}</b></div>`;

  const byTitle = {};
  for (const s of sales) { const k = s.title || '—'; (byTitle[k] = byTitle[k] || { n: 0, ca: 0 }); byTitle[k].n++; byTitle[k].ca += s.price; }
  const top = Object.entries(byTitle).sort((a, b) => b[1].ca - a[1].ca).slice(0, 7);
  const tp = $('#top-products');
  if (tp) tp.innerHTML = top.length ? top.map(([t, v], i) => `<li><span class="tp-rank">${i + 1}</span><span class="tp-name" title="${esc(t)}">${esc(t)}</span><span class="tp-n">${plural(v.n, 'vente', 'ventes')}</span><span class="tp-ca">${esc(eur(v.ca))}</span></li>`).join('') : '<li style="color:var(--muted);font-size:13px;padding:8px 0">Aucune vente sur la période.</li>';

  const ls = ST.listings.filter(l => !acc || l.accountId === acc);
  const sold = ls.filter(l => l.status === 'sold').length;
  const active = ls.filter(l => l.status === 'online' || l.status === 'reserved').length;
  const tot = sold + active, pct = tot ? sold / tot * 100 : 0;
  const stv = $('#sell-through');
  if (stv) stv.innerHTML = `<div class="bigstat"><span class="bs-v">${tot ? pct.toFixed(1) + ' %' : '—'}</span><span class="bs-s">${plural(sold, 'vendue', 'vendues')} sur ${int(tot)}</span></div><div class="st-bar"><span style="width:${Math.min(100, pct).toFixed(1)}%"></span></div><div class="st-legend"><span>Vendues <b>${int(sold)}</b></span><span>En ligne <b>${int(active)}</b></span></div>`;

  const pubByTitle = {};
  for (const l of ls) { if (l.publishedAt) { const k = _normTitle(l.title); if (!pubByTitle[k] || l.publishedAt < pubByTitle[k]) pubByTitle[k] = l.publishedAt; } }
  let dsum = 0, dn = 0;
  for (const s of sales) { const p = pubByTitle[_normTitle(s.title)]; if (p && +s.date > p) { dsum += (+s.date - p); dn++; } }
  const avgDays = dn ? dsum / dn / 864e5 : null;
  const at = $('#avg-sell-time');
  if (at) at.innerHTML = avgDays != null
    ? `<div class="bigstat"><span class="bs-v">${avgDays.toFixed(1)} j</span><span class="bs-s">moyenne · ${plural(dn, 'vente appariée', 'ventes appariées')}</span></div><p style="color:var(--muted);font-size:12px;margin:0">Écart publication → vente, articles appariés par titre.</p>`
    : `<div class="bigstat"><span class="bs-v">—</span><span class="bs-s">pas assez de données</span></div><p style="color:var(--muted);font-size:12px;margin:0">Besoin d'annonces publiées ET de ventes du même article.</p>`;
}

/* =====================================================================
   Pages Ventes / Annonces / Comptes / Réglages
   ===================================================================== */
const accOptions = (sel, allLabel) => (allLabel != null ? `<option value="">${esc(allLabel)}</option>` : '') +
  ST.accounts.slice().sort((a, b) => a.name.localeCompare(b.name, 'fr')).map(a => `<option value="${esc(a.id)}"${a.id === sel ? ' selected' : ''}>${esc(a.name)}</option>`).join('');
const statusOptions = (dict, sel, allLabel) => (allLabel != null ? `<option value="">${esc(allLabel)}</option>` : '') +
  Object.entries(dict).map(([k, v]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(v.label)}</option>`).join('');
function fillSelect(el, html) { const v = el.value; el.innerHTML = html; if ([...el.options].some(o => o.value === v)) el.value = v; }

function filteredSales() {
  const q = $('#v-q').value.trim().toLowerCase();
  const acc = $('#v-acc').value, st = $('#v-st').value;
  const r = getRange($('#v-per').value);
  return ST.sales.filter(s => (!acc || s.accountId === acc) && (!st || s.status === st) && +s.date >= +r.start && +s.date < +r.end &&
    (!q || String(s.title).toLowerCase().includes(q) || accName(s.accountId).toLowerCase().includes(q)))
    .sort((a, b) => b.date - a.date);
}
function renderVentes() {
  fillSelect($('#v-acc'), accOptions(null, 'Tous les comptes'));
  fillSelect($('#v-st'), statusOptions(SALE_STATUS, null, 'Tous les statuts'));
  const list = filteredSales();
  const counted = list.filter(s => s.status !== 'cancelled');
  const ca = sum(counted.map(s => s.price)), pr = sum(counted.map(profitOf));
  const missing = counted.filter(s => s.cost == null || s.cost === '').length;
  $('#v-sum').innerHTML = `<span><b class="tn">${int(list.length)}</b> ventes</span><span>CA <b class="tn">${esc(eur2(ca))}</b></span><span>Bénéfice <b class="tn">${esc(eur2(pr))}</b></span>` +
    (missing ? `<span class="warn">${plural(missing, 'vente sans coût d\'achat', 'ventes sans coût d\'achat')}</span>` : '');
  const vis = list.slice(0, UI.vLimit);
  $('#v-tbl tbody').innerHTML = vis.map(s => {
    const p = profitOf(s), noCost = s.cost == null || s.cost === '';
    return `<tr data-sale="${esc(s.id)}"><td class="d">${esc(DT.format(new Date(+s.date)))}</td><td>${esc(accName(s.accountId))}</td>
      <td class="t"><div>${thumb(s)}<span title="${esc(s.title)}">${esc(s.title)}</span></div></td>
      <td class="r">${esc(eur2(s.price))}</td><td class="r${noCost ? ' miss' : ''}" title="${noCost ? 'Coût non renseigné' : ''}">${noCost ? '—' : esc(eur2(+s.cost))}</td><td class="r">${esc(eur2(+s.fees || 0))}</td>
      <td class="r ${s.status === 'cancelled' ? '' : p < 0 ? 'neg' : 'pos'}">${s.status === 'cancelled' ? '—' : esc(eur2(p))}</td>
      <td><select class="mini" data-sale-status="${esc(s.id)}" aria-label="Statut">${statusOptions(SALE_STATUS, s.status)}</select></td></tr>`;
  }).join('') || `<tr><td colspan="8" class="empty">${ST.sales.length ? 'Aucune vente ne correspond aux filtres.' : 'Aucune vente. Synchronise un compte, importe un CSV ou ajoute une vente.'}</td></tr>`;
  const more = $('#v-more');
  more.hidden = list.length <= UI.vLimit;
  more.textContent = `Afficher plus (${int(list.length - vis.length)} restantes)`;
}
function filteredListings() {
  const q = $('#a-q').value.trim().toLowerCase();
  const acc = $('#a-acc').value, st = $('#a-st').value;
  return ST.listings.filter(l => (!acc || l.accountId === acc) && (!st || l.status === st) && (!q || String(l.title).toLowerCase().includes(q)))
    .sort((a, b) => (b.publishedAt || b.createdAt || 0) - (a.publishedAt || a.createdAt || 0));
}
function renderAnnonces() {
  fillSelect($('#a-acc'), accOptions(null, 'Tous les comptes'));
  fillSelect($('#a-st'), statusOptions(LIST_STATUS, null, 'Tous les statuts'));
  const list = filteredListings();
  const online = list.filter(l => l.status === 'online' || l.status === 'reserved');
  $('#a-sum').innerHTML = `<span><b class="tn">${int(list.length)}</b> annonces</span><span>En ligne <b class="tn">${int(online.length)}</b></span><span>Valeur en ligne <b class="tn">${esc(eur(sum(online.map(l => +l.price || 0))))}</b></span><span>Vues cumulées <b class="tn">${int(sum(list.map(l => +l.views || 0)))}</b></span>`;
  const vis = list.slice(0, UI.aLimit);
  $('#a-tbl tbody').innerHTML = vis.map(l => `<tr data-listing="${esc(l.id)}"><td class="d">${l.publishedAt ? esc(DD.format(new Date(+l.publishedAt))) : '—'}</td><td>${esc(accName(l.accountId))}</td>
    <td class="t"><div>${thumb(l)}<span title="${esc(l.title)}">${esc(l.title)}</span></div></td>
    <td class="r">${l.price != null ? esc(eur2(+l.price)) : '—'}</td><td class="r">${l.views != null ? int(l.views) : '—'}</td><td class="r">${l.favourites != null ? int(l.favourites) : '—'}</td>
    <td><select class="mini" data-listing-status="${esc(l.id)}" aria-label="Statut">${statusOptions(LIST_STATUS, l.status)}</select></td><td>${['draft', 'sourcing'].includes(l.status) ? `<button class="btn" type="button" data-act="publish" data-id="${esc(l.id)}">Publier</button>` : ''}</td></tr>`).join('') ||
    `<tr><td colspan="8" class="empty">${ST.listings.length ? 'Aucune annonce ne correspond aux filtres.' : 'Aucune annonce. Synchronise un compte ou ajoute une annonce.'}</td></tr>`;
  const more = $('#a-more');
  more.hidden = list.length <= UI.aLimit;
  more.textContent = `Afficher plus (${int(list.length - vis.length)} restantes)`;
}
function renderComptes() {
  const NOW = new Date();
  const t30 = addDays(startOfDay(NOW), -29);
  $('#acc-cards').innerHTML = ST.accounts.map(a => {
    const t = totals(salesIn(t30, NOW, a.id));
    const online = ST.listings.filter(l => l.accountId === a.id && (l.status === 'online' || l.status === 'reserved')).length;
    const errs = (a.lastErrors || []).length;
    return `<article class="card" data-acc-card="${esc(a.id)}">
      <div class="card-h"><div><h3><i class="d-${esc(a.status)}"></i>${esc(a.name)}</h3><p>${a.handle ? '@' + esc(a.handle) + ' · ' : ''}${esc((ACC_STATUS[a.status] || ACC_STATUS.ok).label)}</p></div>
      <select class="mini" data-acc-status="${esc(a.id)}" aria-label="Statut du compte">${statusOptions(ACC_STATUS, a.status)}</select></div>
      <div class="kv"><div><span>Ventes 30 j</span><b>${int(t.n)}</b></div><div><span>CA 30 j</span><b>${esc(eur(t.ca))}</b></div><div><span>Bénéfice 30 j</span><b style="color:var(--green-2)">${esc(eur(t.profit))}</b></div>
        <div><span>En ligne</span><b>${int(online)}</b></div><div><span>Disponible</span><b>${esc(eur2(+a.wallet.available || 0))}</b></div><div><span>En attente</span><b>${esc(eur2(+a.wallet.pending || 0))}</b></div></div>
      <p class="muted" style="margin:0;font-size:12.5px">${a.lastSync ? 'Synchronisé ' + esc(rel(a.lastSync)) : 'Jamais synchronisé'}${a.vintedId ? ' · ID Vinted ' + esc(a.vintedId) : ''}</p>
      ${errs ? `<p class="warn" style="margin:0">Dernière synchro incomplète : ${esc(a.lastErrors.slice(0, 2).join(' ; '))}</p>` : ''}
      <div class="acts"><button class="btn" type="button" data-edit-acc="${esc(a.id)}">Modifier</button><button class="btn ghost" type="button" data-filter-acc="${esc(a.id)}">Voir son tableau de bord</button><button class="btn danger" type="button" data-del-acc="${esc(a.id)}">Supprimer</button></div>
    </article>`;
  }).join('') || '<p class="empty">Aucun compte. Ajoute-en un à la main, ou utilise le favori de synchro ci-dessous : le compte sera créé automatiquement.</p>';
  $('#bookmarklet').href = bookmarkletHref();
  $('#connect-mode').textContent = store.mode === 'server'
    ? `Le tableau de bord tourne sur ${location.origin} : le favori enverra les données ici.`
    : "Lance l'appli avec « npm start » puis ouvre http://localhost:3000 pour que le favori puisse envoyer les données automatiquement. Sinon, utilise le collage manuel plus bas.";
}
function currentTheme() {
  return (ST.settings && ST.settings.theme) || (() => { try { return localStorage.getItem('vd-theme') || 'dark'; } catch (e) { return 'dark'; } })();
}
function applyTheme(t) {
  const theme = t || 'dark';
  if (theme === 'dark') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem('vd-theme', theme); } catch (e) { /* ignoré */ }
  ST.settings = ST.settings || {};
  ST.settings.theme = theme;
  $$('[data-theme-set]').forEach(b => b.classList.toggle('active', b.dataset.themeSet === theme));
  regSync();
}

function renderReglages() {
  $('#set-goal').value = +ST.settings.goal || 0;
  $('#set-cost').value = +ST.settings.defaultCostPct || 0;
  $('#set-frais').value = +ST.settings.fraisVinted || 5;
  $('#set-marge').value = +ST.settings.margeCible || 0;
  const ls = k => { try { return localStorage.getItem(k); } catch { return null; } };
  if ($('#set-devise')) $('#set-devise').value = ls('vd-devise') || '€';
  if ($('#set-datefmt')) $('#set-datefmt').value = ls('vd-datefmt') || 'dmy';
  if ($('#set-arrondi')) $('#set-arrondi').checked = ls('vd-arrondi') === '1';
  if ($('#set-alerte-marge')) $('#set-alerte-marge').checked = ls('vd-alerte-marge') === '1';
  if ($('#set-alerte-min')) $('#set-alerte-min').value = ls('vd-alerte-min') || 20;
  if ($('#set-rappel-sync')) $('#set-rappel-sync').checked = ls('vd-rappel-sync') === '1';
  if ($('#set-rappel-h')) $('#set-rappel-h').value = ls('vd-rappel-h') || 24;
  if ($('#set-backup-count')) $('#set-backup-count').value = ls('vd-backup-count') || 30;
  if ($('#set-frais-fixed')) $('#set-frais-fixed').value = +ST.settings.fraisFixed || 0.70;
  if ($('#set-period-default')) $('#set-period-default').value = ls('vd-period-default') || '30d';
  if ($('#set-listing-default-status')) $('#set-listing-default-status').value = ls('vd-listing-default-status') || 'draft';
  if ($('#set-discord-webhook')) $('#set-discord-webhook').value = ST.settings.discordWebhook || '';
  const th = currentTheme();
  $$('[data-theme-set]').forEach(b => b.classList.toggle('active', b.dataset.themeSet === th));
  const cs = chartStyle();
  $$('[data-chart-set]').forEach(b => b.classList.toggle('active', b.dataset.chartSet === cs));
  if ($('#set-scroll-anim')) $('#set-scroll-anim').checked = ST.settings.scrollAnim !== false;
  const _am = ST.automations || {};
  if ($('#auto-offer-toggle'))     $('#auto-offer-toggle').checked     = !!_am.offer?.enabled;
  if ($('#auto-offer-pct'))        $('#auto-offer-pct').value          = _am.offer?.pctBelow ?? 15;
  if ($('#auto-message-toggle'))   $('#auto-message-toggle').checked   = !!_am.message?.enabled;
  if ($('#auto-message-tpl'))      $('#auto-message-tpl').value        = _am.message?.template ?? '';
  if ($('#auto-favourite-toggle')) $('#auto-favourite-toggle').checked = !!_am.favourite?.enabled;
  if ($('#auto-bump-toggle'))      $('#auto-bump-toggle').checked      = !!_am.bump?.enabled;
  if ($('#auto-bump-interval'))    $('#auto-bump-interval').value      = _am.bump?.intervalMin ?? 60;
  if ($('#auto-accept-toggle'))    $('#auto-accept-toggle').checked    = !!_am.acceptOffer?.enabled;
  if ($('#auto-accept-min'))       $('#auto-accept-min').value         = _am.acceptOffer?.minPrice ?? 10;
  if ($('#auto-seller-toggle'))    $('#auto-seller-toggle').checked    = !!_am.sellerWatch?.enabled;
  if ($('#auto-seller-ids'))       $('#auto-seller-ids').value         = (_am.sellerWatch?.sellers || []).join(', ');
  if ($('#auto-feedback-toggle'))  $('#auto-feedback-toggle').checked  = !!_am.feedback?.enabled;
  if ($('#auto-feedback-tpl'))     $('#auto-feedback-tpl').value       = _am.feedback?.template ?? '';
  if ($('#set-autobuy-toggle')) $('#set-autobuy-toggle').checked = !!(ST.autoBuy || {}).enabled;
  if ($('#set-autobuy-maxprice')) $('#set-autobuy-maxprice').value = (ST.autoBuy || {}).maxPrice ?? 50;
  if ($('#set-autobuy-minprofit')) $('#set-autobuy-minprofit').value = (ST.autoBuy || {}).minProfitPct ?? 20;
  applyRegCat(_regCat);
  _refreshBuyerStatus();
  renderAISettings();
  $('#store-info').textContent = store.mode === 'server'
    ? `Données enregistrées par le serveur local (fichier data/db.json, sauvegardes automatiques dans data/backups). ${plural(ST.accounts.length, 'compte', 'comptes')}, ${plural(ST.sales.length, 'vente', 'ventes')}, ${plural(ST.listings.length, 'annonce', 'annonces')}.`
    : `Données enregistrées dans ce navigateur uniquement. Lance « npm start » pour les garder dans un fichier. ${plural(ST.accounts.length, 'compte', 'comptes')}, ${plural(ST.sales.length, 'vente', 'ventes')}.`;
}

/* =====================================================================
   Snipe — flux d'articles Vinted en temps réel
   ===================================================================== */
const SNIPE_ROLL_MS = 2000;
let _snipeRollIv = null, _snipeRollIdx = 0, _snipeRollBusy = false, _snipeAllIn = true, _snipeAbort = null;
let _snipeAutoIv = 0, _snipeCdIv = 0; // kept for compat, unused
const _snipeEverSeen = new Set(); // urls jamais réaffichées même après vider

function snipeItemKey(item) {
  return item.url || (item.title + '|' + String(item.price) + '|' + item.seller);
}
function snipeTitleKey(item) {
  return (item.title || '').toLowerCase().trim() + '|' + (item.seller || '').toLowerCase().trim();
}
function snipeIsDupe(item) {
  const url = snipeItemKey(item);
  const title = snipeTitleKey(item);
  if (_snipeEverSeen.has(url) || UI.snipeSeenUrls.has(url) || UI.snipeSeenTitles.has(title)) return true;
  _snipeEverSeen.add(url);
  UI.snipeSeenUrls.add(url);
  UI.snipeSeenTitles.add(title);
  return false;
}

function _vintedBuyUrl(url) {
  return url || '#';
}

function snipeCardHtml(item, isFav) {
  const key = snipeItemKey(item);
  const fav = isFav || (ST.snipeFavorites || []).some(f => snipeItemKey(f) === key);
  const imgHtml = item.image ? `<img src="${esc(item.image)}" alt="${esc(item.title)}" loading="lazy" referrerpolicy="no-referrer" onload="this.classList.add('si-loaded')" onerror="this.classList.add('si-loaded')">` : '';
  const newDot = item._new ? '<span class="snipe-new-dot">Nouveau</span>' : '';
  const tier = item._tier || '';
  const tierIcon = tier === 'fire' ? '🔥' : tier === 'hot' ? '⚡' : '';
  const brandHtml = item.brand ? `<span class="snipe-brand">${tierIcon ? tierIcon + ' ' : ''}${esc(item.brand)}</span>` : (tierIcon ? `<span class="snipe-brand">${tierIcon}</span>` : '');
  const condMap = { nwt: ['nwt','Neuf étiqueté'], new: ['new','Neuf'], vgood: ['vgood','Très bon état'], good: ['good','Bon état'], fair: ['fair','Satisfaisant'] };
  const condInfo = item.condition && condMap[item.condition];
  const condHtml = condInfo ? `<span class="snipe-cond snipe-cond-${condInfo[0]}">${condInfo[1]}</span>` : '';
  const dealLabel = item._dealSource === 'market' ? `~${eur2(item._reventeEstimate)}` : item._dealSource === 'brand' ? `~${eur2(item._reventeEstimate)}` : `med. ~${eur2(item._reventeEstimate)}`;
  const pctClass = tier === 'fire' ? 'pct-fire' : tier === 'hot' ? 'pct-hot' : 'pct-ok';
  const profitHtml = item._reventeEstimate && item._profitPct > 0
    ? `<div class="snipe-profit"><span class="snipe-profit-achat">${eur2(item.price)}</span><span class="snipe-profit-arr">→</span><span class="snipe-profit-rev">${dealLabel}</span><span class="snipe-profit-pct ${pctClass}">+${item._profitPct}%</span></div>`
    : '';
  const tierClass = tier ? ` tier-${tier}` : '';
  return `<article class="snipe-card${item._new ? ' new' : ''}${isFav ? ' fav-card' : ''}${item._profitPct > 0 ? ' deal-card' : ''}${tierClass}" data-snipe-key="${esc(key)}">
    <div class="snipe-img">${imgHtml}${newDot}</div>
    <div class="snipe-body">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${brandHtml}${condHtml}</div>
      <div class="snipe-title">${esc(item.title)}</div>
      <div class="snipe-row">
        <span class="snipe-price">${eur2(item.price)}</span>
        ${item.seller ? `<span class="snipe-seller">@${esc(item.seller)}</span>` : ''}
      </div>
      ${profitHtml}
      <div class="snipe-actions">
        <button class="snipe-fav-btn${fav ? ' active' : ''}" type="button" data-snipe-fav="${esc(key)}" title="${fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}">&#9825;</button>
        <a href="${esc(item.url || '#')}" target="_blank" rel="noopener noreferrer" class="snipe-buy-btn">
          Voir
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
        </a>
        <button type="button" class="snipe-quickbuy-btn" data-snipe-quickbuy="${esc(key)}">⚡ Acheter</button>
      </div>
    </div>
  </article>`;
}

function renderSnipeQueries() {
  const q = ST.snipeQueries || [];
  $('#snipe-queries').innerHTML = q.filter(x => x).map((v, i) =>
    `<span class="snipe-q-tag">${esc(v)}<button type="button" data-snipe-del-q="${i}">&#215;</button></span>`
  ).join('');
}

function switchSnipeTab(tab) {
  UI.snipeTab = tab;
  $$('[data-snipe-tab]').forEach(b => b.classList.toggle('active', b.dataset.snipeTab === tab));
  const livePane = $('#snipe-live-pane');
  const favsPane = $('#snipe-favs-pane');
  const actPane = $('#snipe-activity-pane');
  if (livePane) livePane.hidden = tab !== 'live';
  if (favsPane) favsPane.hidden = tab !== 'favs';
  if (actPane) {
    actPane.hidden = tab !== 'activity';
    if (tab === 'activity') {
      renderSnipeActivity();
      if (!_actIv) _actIv = setInterval(() => { if (UI.snipeTab === 'activity') renderSnipeActivity(); }, 2000);
    } else {
      clearInterval(_actIv); _actIv = null;
    }
  }
  const histPane = $('#snipe-history-pane');
  if (histPane) {
    histPane.hidden = tab !== 'history';
    if (tab === 'history') renderSnipeHistory();
  }
  const clearFeed = $('#snipe-clear-feed');
  const clearFavs = $('#snipe-clear-favs');
  if (clearFeed) clearFeed.style.display = tab === 'live' && UI.snipeItems.length ? '' : 'none';
  if (clearFavs) clearFavs.style.display = tab === 'favs' && (ST.snipeFavorites || []).length ? '' : 'none';
}

function renderSnipeFavs() {
  const favs = ST.snipeFavorites || [];
  const countEl = $('#snipe-fav-count');
  if (countEl) countEl.textContent = favs.length;
  const grid = $('#snipe-fav-grid');
  if (grid) grid.innerHTML = favs.length ? favs.map(item => snipeCardHtml(item, true)).join('') : '<div class="snipe-empty">Aucun favori pour l\'instant.</div>';
  const clearFavs = $('#snipe-clear-favs');
  if (clearFavs) clearFavs.style.display = favs.length && UI.snipeTab === 'favs' ? '' : 'none';
}

const _ORIG_TITLE = document.title;
let _snipeNewCount = 0;

function _snipeBumpBadge(n) {
  if (UI.page === 'snipe') return;
  _snipeNewCount += n;
  document.title = `(${_snipeNewCount}) ${_ORIG_TITLE}`;
}

function _snipeResetBadge() {
  _snipeNewCount = 0;
  document.title = _ORIG_TITLE;
}

const _SNIPE_HISTORY_KEY = 'snipe-deal-history';
const _SNIPE_HISTORY_MAX = 300;

function _snipeSaveDealHistory(items) {
  const deals = items.filter(it => it._profitPct > 0);
  if (deals.length) {
    try {
      const existing = JSON.parse(localStorage.getItem(_SNIPE_HISTORY_KEY) || '[]');
      const merged = [...deals.map(it => ({ ...it, _savedAt: Date.now() })), ...existing].slice(0, _SNIPE_HISTORY_MAX);
      localStorage.setItem(_SNIPE_HISTORY_KEY, JSON.stringify(merged));
    } catch {}
  }
}

function renderSnipeHistory() {
  const wrap = $('#snipe-history-content');
  if (!wrap) return;
  let items = [];
  try { items = JSON.parse(localStorage.getItem(_SNIPE_HISTORY_KEY) || '[]'); } catch {}
  if (!items.length) { wrap.innerHTML = '<div class="snipe-empty">Aucun deal enregistré pour l\'instant. Les articles avec marge positive apparaissent ici.</div>'; return; }
  const clearBtn = `<div style="padding:8px 0 12px;text-align:right"><button onclick="localStorage.removeItem('${_SNIPE_HISTORY_KEY}');renderSnipeHistory()" style="background:none;border:1px solid var(--line-2);color:var(--muted);font:500 12px var(--font);padding:4px 10px;border-radius:6px;cursor:pointer">Vider</button></div>`;
  wrap.innerHTML = clearBtn + `<div class="snipe-grid">${items.map(it => snipeCardHtml(it, false)).join('')}</div>`;
}

/* ---- Auto-buy ---- */
let _autoBuyBusy = false;

function _showAutoBuyModal(onAccept) {
  let modal = $('#autobuywarn-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'autobuywarn-modal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);backdrop-filter:blur(22px);-webkit-backdrop-filter:blur(22px)';
    modal.innerHTML = `
      <div style="max-width:400px;width:90%;border-radius:22px;overflow:hidden;box-shadow:0 32px 80px rgba(0,0,0,.75);animation:ab-pop .22s cubic-bezier(.34,1.56,.64,1) both">
        <div style="background:linear-gradient(145deg,#e53e3e,#c53030);padding:34px 28px;display:flex;flex-direction:column;align-items:center;gap:14px">
          <div style="width:58px;height:58px;border-radius:50%;background:rgba(255,255,255,.18);display:flex;align-items:center;justify-content:center">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
          </div>
          <span style="font:700 18px/1.2 var(--font);color:#fff;letter-spacing:-.01em">Attention !</span>
        </div>
        <div style="background:var(--bg);padding:26px 28px 28px">
          <p style="font-size:13.5px;color:var(--text-2);line-height:1.65;margin:0 0 14px;text-align:center">Ce mode déclenche une <b style="color:var(--text)">transaction Vinted automatique</b> dès qu'un deal est détecté. Tu dois confirmer le paiement toi-même.</p>
          <ul style="font-size:12.5px;color:var(--muted);line-height:1.9;margin:0 0 22px;padding-left:18px">
            <li>Risque d'achats non voulus si un faux deal passe</li>
            <li>Vinted peut restreindre les comptes très actifs</li>
            <li>Aucune garantie de succès sur chaque item</li>
            <li>Tu agis entièrement à tes risques et périls</li>
          </ul>
          <div style="display:flex;gap:10px">
            <button id="autobuywarn-accept" style="flex:1;padding:12px;border-radius:12px;border:none;background:#dc2626;color:#fff;font:700 13.5px var(--font);cursor:pointer;transition:background .15s">J'accepte — activer</button>
            <button id="autobuywarn-decline" style="flex:1;padding:12px;border-radius:12px;border:1.5px solid var(--line-2);background:transparent;color:var(--text-2);font:600 13.5px var(--font);cursor:pointer;transition:background .15s">Décliner</button>
          </div>
        </div>
      </div>
      <style>@keyframes ab-pop{from{opacity:0;transform:scale(.88) translateY(12px)}to{opacity:1;transform:none}}</style>`;
    document.body.appendChild(modal);
  }
  modal.hidden = false;
  modal.querySelector('#autobuywarn-accept').onclick = () => { modal.hidden = true; onAccept(); };
  modal.querySelector('#autobuywarn-decline').onclick = () => {
    modal.hidden = true;
    if ($('#set-autobuy-toggle')) $('#set-autobuy-toggle').checked = false;
  };
}

async function _autoBuyTrigger(item) {
  if (_autoBuyBusy) return;
  const ab = ST.autoBuy || {};
  if (!ab.enabled) return;
  if (item.price > (ab.maxPrice || 50)) return;
  if ((item._profitPct || 0) < (ab.minProfitPct || 0)) return;
  const urlM = (item.url || '').match(/\/(\d{6,})/);
  if (!urlM) return;
  _autoBuyBusy = true;
  toast(`Auto-achat : ${item.title || item.url} — initiation…`);
  try {
    const r = await fetch('/api/buyer/auto-buy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ itemId: urlM[1], maxPrice: ab.maxPrice }) });
    const d = await r.json();
    if (d.checkoutUrl) {
      window.open(d.checkoutUrl, '_blank', 'noopener');
      toast(`Auto-achat : page de paiement ouverte — ${item.title || urlM[1]}`);
    } else {
      toast('Auto-achat : ' + (d.error || 'échec'));
    }
  } catch (e) { toast('Auto-achat erreur réseau : ' + e.message); }
  finally { _autoBuyBusy = false; }
}

function _autoBuyCheck(items) {
  const ab = ST.autoBuy || {};
  if (!ab.enabled || !items.length) return;
  const deal = items.find(it => it._profitPct > 0 && it.price <= (ab.maxPrice || 50) && it._profitPct >= (ab.minProfitPct || 0));
  if (deal) _autoBuyTrigger(deal);
}

/* ---- Automatisations Vinted ---- */
let _bumpIv = null, _offerPollIv = null, _sellerWatchIv = null;
const _sellerWatchSeen = new Map(); // sellerId -> last seen timestamp

async function _vtPost(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}

async function _vtGet(path) {
  const r = await fetch(path);
  return r.json();
}

async function _autoActionsCheck(items) {
  const am = ST.automations || {};
  for (const item of items) {
    const urlM = (item.url || '').match(/\/(\d{6,})/);
    if (!urlM) continue;
    const itemId = urlM[1];

    if (am.favourite?.enabled) {
      _vtPost('/api/vinted/favourite', { itemId }).catch(() => {});
    }

    if (am.offer?.enabled) {
      const offerPrice = +(item.price * (1 - (am.offer.pctBelow || 15) / 100)).toFixed(2);
      if (offerPrice > 0) {
        _vtPost('/api/vinted/offer', { itemId, price: offerPrice })
          .then(d => { if (d.ok) toast(`Offre envoyée : ${offerPrice}€ sur ${item.title || itemId}`); })
          .catch(() => {});
      }
    }

    if (am.message?.enabled && am.message.template) {
      _vtPost('/api/vinted/message', { itemId, body: am.message.template })
        .then(d => { if (d.ok) toast(`Message envoyé : ${item.title || itemId}`); })
        .catch(() => {});
    }
  }
}

async function _startBumpPoll() {
  if (_bumpIv) return;
  const am = ST.automations || {};
  const run = async () => {
    if (!am.bump?.enabled) return;
    try {
      const { items } = await _vtGet('/api/vinted/my-items');
      if (!Array.isArray(items)) return;
      let bumped = 0;
      for (const it of items) {
        const d = await _vtPost('/api/vinted/bump', { itemId: it.id });
        if (d.ok) bumped++;
      }
      if (bumped) toast(`Auto-bump : ${bumped} annonce(s) remontées`);
    } catch {}
  };
  await run();
  const intervalMs = ((ST.automations?.bump?.intervalMin || 60) * 60 * 1000);
  _bumpIv = setInterval(run, intervalMs);
}

function _stopBumpPoll() { clearInterval(_bumpIv); _bumpIv = null; }

async function _startOfferPoll() {
  if (_offerPollIv) return;
  const run = async () => {
    const am = ST.automations || {};
    if (!am.acceptOffer?.enabled) return;
    try {
      const { negotiations } = await _vtGet('/api/vinted/offers-received');
      if (!Array.isArray(negotiations)) return;
      for (const neg of negotiations) {
        const offerPrice = parseFloat(neg.price_numeric || neg.price || 0);
        if (offerPrice >= (am.acceptOffer.minPrice || 0)) {
          const d = await _vtPost('/api/vinted/accept-offer', { negotiationId: neg.id });
          if (d.ok) toast(`Offre acceptée : ${offerPrice}€ — ${neg.item?.title || neg.id}`);
        }
      }
    } catch {}
  };
  await run();
  _offerPollIv = setInterval(run, 90000);
}

function _stopOfferPoll() { clearInterval(_offerPollIv); _offerPollIv = null; }

async function _startSellerWatch() {
  if (_sellerWatchIv) return;
  const run = async () => {
    const am = ST.automations || {};
    if (!am.sellerWatch?.enabled) return;
    const sellers = am.sellerWatch.sellers || [];
    for (const sellerId of sellers) {
      const since = _sellerWatchSeen.get(sellerId) || (Date.now() - 3600000);
      try {
        const { items } = await _vtGet(`/api/vinted/seller-items?sellerId=${encodeURIComponent(sellerId)}&since=${since}`);
        if (Array.isArray(items) && items.length) {
          _sellerWatchSeen.set(sellerId, Date.now());
          items.forEach(it => toast(`Nouveau : vendeur ${sellerId} — ${it.title} ${it.price}€`));
          _autoActionsCheck(items.map(it => ({ ...it, url: it.url || `https://www.vinted.fr/items/${it.id}` })));
        }
      } catch {}
    }
  };
  await run();
  _sellerWatchIv = setInterval(run, 120000);
}

function _stopSellerWatch() { clearInterval(_sellerWatchIv); _sellerWatchIv = null; }

function _syncAutomationPolls() {
  const am = ST.automations || {};
  if (am.bump?.enabled) _startBumpPoll(); else _stopBumpPoll();
  if (am.acceptOffer?.enabled) _startOfferPoll(); else _stopOfferPoll();
  if (am.sellerWatch?.enabled) _startSellerWatch(); else _stopSellerWatch();
}

let _snipeFeedHovered = false;
let _snipeDripQueue = [];
let _snipeDripIv = null;
let _snipeFilterSig = null;
let _snipeFreshBusy = false;
const SNIPE_GRID_CAP = 60;
const SNIPE_LOADING = '<div class="snipe-loading"><span class="snipe-spin"></span><span>Scan en cours…</span></div>';

function _snipeDrainOne() {
  if (_snipeFeedHovered) return;
  const grid = $('#snipe-feed-grid');
  if (!grid) return;
  if (!_snipeDripQueue.length) { clearInterval(_snipeDripIv); _snipeDripIv = null; return; }
  const item = _snipeDripQueue.shift();
  const empty = grid.querySelector('.snipe-empty');
  if (empty) empty.remove();
  const wrap = document.createElement('div');
  wrap.innerHTML = snipeCardHtml(item, false);
  const card = wrap.firstElementChild;
  if (!card) return;
  card.classList.add('snipe-card-enter');
  grid.insertBefore(card, grid.firstChild);
  requestAnimationFrame(() => card.classList.add('snipe-card-enter-active'));
  let cards = grid.querySelectorAll('.snipe-card');
  while (cards.length > SNIPE_GRID_CAP) { cards[cards.length - 1].remove(); cards = grid.querySelectorAll('.snipe-card'); }
  const countEl = $('#snipe-feed-count');
  if (countEl) countEl.textContent = cards.length;
}

const _CLOTHING_RE = {
  'manteau':        /manteau|coat|overcoat|trench|parka|anorak/i,
  'veste':          /\bveste\b|\bjacket\b|blouson|bomber|windbreaker/i,
  't-shirt':        /t-shirt|tshirt|\btee\b/i,
  'pull':           /\bpull\b|sweat|hoodie|crewneck|sweater|fleece/i,
  'pantalon':       /pantalon|\bpant|\bcargo\b|chino|trouser|jogger/i,
  'jean':           /\bjean\b|\bdenim\b/i,
  'short':          /\bshort\b|bermuda/i,
  'robe':           /\brobe\b/i,
  'chaussures':     /chaussure|basket|sneaker|botte|sandale/i,
  'sac':            /\bsac\b|\bbag\b|backpack|tote|sacoche/i,
  'accessoire':     /ceinture|bijou|chapeau|bonnet|casquette|lunette|montre/i,
  'maillot de foot':/maillot|jersey/i,
  'console':        /console|playstation|\bps4\b|\bps5\b|\bxbox\b|nintendo|switch|gameboy/i,
  'jeu vidéo':      /jeu vid|video game|\bgame\b|jeux? ps|jeux? xbox|jeux? switch|jeux? pc/i,
  'téléphone':      /iphone|samsung|téléphone|smartphone|huawei|pixel|oneplus|oppo/i,
  'informatique':   /laptop|macbook|ordinateur|pc portable|tablette|ipad|clavier|souris/i,
  'électroménager': /aspirateur|cafetière|machine à laver|four|frigo|réfrigérateur|airfryer|robot/i,
  'livre':          /\blivre\b|roman|manga|bd|bande dessinée|comics/i,
  'sport':          /vélo|trottinette|raquette|haltère|skateboard|surf|snowboard/i,
};

const _CLOTHING_QUERIES = {
  'manteau':        ['manteau', 'parka', 'coat'],
  'veste':          ['veste', 'jacket', 'blouson'],
  't-shirt':        ['t-shirt', 'tshirt', 'tee'],
  'pull':           ['pull', 'sweat', 'hoodie'],
  'pantalon':       ['pantalon', 'cargo', 'chino'],
  'jean':           ['jean', 'denim'],
  'short':          ['short', 'bermuda'],
  'robe':           ['robe', 'dress'],
  'chaussures':     ['chaussures', 'sneaker', 'basket'],
  'sac':            ['sac', 'sacoche', 'bag'],
  'accessoire':     ['casquette', 'bonnet', 'ceinture'],
  'maillot de foot':['maillot', 'jersey'],
  'console':        ['console', 'playstation', 'xbox', 'nintendo switch'],
  'jeu vidéo':      ['jeu vidéo', 'jeux ps4', 'jeux xbox', 'jeux switch'],
  'téléphone':      ['iphone', 'samsung', 'smartphone'],
  'informatique':   ['ordinateur', 'laptop', 'macbook', 'tablette'],
  'électroménager': ['aspirateur', 'cafetière', 'airfryer', 'robot cuisine'],
  'livre':          ['livre', 'manga', 'roman', 'bande dessinée'],
  'sport':          ['vélo', 'trottinette', 'skateboard'],
};

function renderSnipeFeed() {
  const f = ST.snipeFilters || {};
  const brandOnly = !!f.brandOnly;
  const activeBrands = f.brands || [];
  const clothingRe = f.clothing ? (_CLOTHING_RE[f.clothing] || new RegExp(f.clothing, 'i')) : null;
  const deals = UI.snipeItems.filter(i => {
    if (clothingRe && !clothingRe.test(i.title || '')) return false;
    const brandMatch = activeBrands.length === 0 || activeBrands.some(b => {
      const bl = b.toLowerCase();
      return (i.brand && i.brand.toLowerCase().includes(bl)) || (i.title && i.title.toLowerCase().includes(bl));
    });
    if (!brandMatch) return false;
    if (brandOnly && i._dealSource !== 'brand') return false;
    if (activeBrands.length > 0) return true;
    if (clothingRe) return true;
    return i._profitPct > 0;
  });
  const total = UI.snipeItems.length;
  const grid = $('#snipe-feed-grid');
  const clearBtn = $('#snipe-clear-feed');
  if (!grid) return;
  if (clearBtn) clearBtn.style.display = total && UI.snipeTab === 'live' ? '' : 'none';

  if (!total) {
    _snipeDripQueue = [];
    const scanning = ST.snipeAutoEnabled || _snipeRollIv || _snipeRollBusy || _snipeFreshBusy || UI.snipeScanning;
    grid.innerHTML = scanning ? SNIPE_LOADING : `<div class="snipe-empty">Lance le scan pour trouver des bonnes affaires en direct.</div>`;
    return;
  }
  // Ne retirer les cartes que lorsque le filtre change (marque / vêtement / marque seule).
  // Pas à chaque roll : sinon les items évincés de la fenêtre snipeItems (cap 300) arrachent
  // leurs cartes du DOM pendant que le drip en rajoute -> churn visuel « reset en boucle ».
  const dealsSet = new Set(deals.map(snipeItemKey));
  const sig = JSON.stringify([activeBrands, brandOnly, f.clothing || '']);
  if (sig !== _snipeFilterSig) {
    _snipeFilterSig = sig;
    grid.querySelectorAll('.snipe-card[data-snipe-key]').forEach(el => {
      if (!dealsSet.has(el.dataset.snipeKey)) el.remove();
    });
    _snipeDripQueue = _snipeDripQueue.filter(item => dealsSet.has(snipeItemKey(item)));
  }

  if (!deals.length) {
    if (!grid.querySelector('.snipe-card')) {
      let _msg = grid.querySelector('.snipe-loading');
      if (!_msg) { grid.innerHTML = ''; _msg = document.createElement('div'); _msg.className = 'snipe-loading'; grid.appendChild(_msg); }
      _msg.innerHTML = `<span class="snipe-spin"></span><span>Scan en cours · ${total} article${total > 1 ? 's' : ''} analysé${total > 1 ? 's' : ''}…</span>`;
    }
    return;
  }

  // Supprimer le message vide si des deals arrivent
  const _emptyMsg = grid.querySelector('.snipe-empty');
  if (_emptyMsg) _emptyMsg.remove();

  const _gridCards = Array.from(grid.querySelectorAll('.snipe-card[data-snipe-key]'));
  const _gridKeys = new Set(_gridCards.map(el => el.dataset.snipeKey));
  const _queueKeys = new Set(_snipeDripQueue.map(snipeItemKey));

  // Si le grid est vide et le drip arrêté, vider la queue stale pour permettre la reconstruction
  if (_gridCards.length === 0 && !_snipeDripIv) _snipeDripQueue = [];

  // Trouver les nouveaux deals non encore dans le grid ni dans la queue
  const incoming = deals.filter(item => !_gridKeys.has(snipeItemKey(item)) && !_queueKeys.has(snipeItemKey(item)));

  // Relancer le drip si la queue a des items et qu'il y a de la place dans le grid
  if (!incoming.length) {
    if (_snipeDripQueue.length && !_snipeDripIv && _gridCards.length < 60) {
      _snipeDrainOne();
      _snipeDripIv = setInterval(_snipeDrainOne, ST.snipeSpeed || 500);
    }
    return;
  }

  // Empiler dans la queue (les plus récents en tête de file)
  _snipeDripQueue.unshift(...incoming.reverse());

  // Démarrer le drip si pas déjà actif
  if (!_snipeDripIv) {
    _snipeDrainOne();
    _snipeDripIv = setInterval(_snipeDrainOne, ST.snipeSpeed || 500);
  }

  setTimeout(() => {
    UI.snipeItems.forEach(it => { it._new = false; });
    grid.querySelectorAll('.snipe-new-dot').forEach(el => el.remove());
  }, 4000);
}

function renderSnipeStatusBar() {
  const bar = $('#snipe-live-status');
  const txt = $('#snipe-live-text');
  const lbl = $('#snipe-status-label');
  const pulse = $('#snipe-pulse');
  if (!bar || !txt) return;
  const n = UI.snipeItems.length;
  const rolling = !!_snipeRollIv;
  const queries = (ST.snipeQueries || []).filter(x => x);
  const curQ = rolling && queries.length ? queries[(_snipeRollIdx - 1 + queries.length) % queries.length] : null;
  if (UI.snipeScanning || (rolling && _snipeRollBusy)) {
    bar.hidden = false;
    txt.textContent = curQ ? `Scan « ${curQ} »…` : 'Scan en cours…';
    if (pulse) pulse.style.background = 'var(--amber)';
    if (lbl) lbl.textContent = '';
  } else if (rolling) {
    bar.hidden = false;
    txt.textContent = `${n} article${n > 1 ? 's' : ''} · Live · prochain scan ${curQ ? '« ' + curQ + ' »' : ''} dans ${SNIPE_ROLL_MS / 1000}s`;
    if (pulse) pulse.style.background = 'var(--green)';
    if (lbl) lbl.textContent = 'Live';
  } else if (n > 0) {
    bar.hidden = false;
    txt.textContent = `${n} article${n > 1 ? 's' : ''}${UI.snipeLastScan ? ' · ' + rel(UI.snipeLastScan) : ''}`;
    if (pulse) pulse.style.background = 'var(--green)';
    if (lbl) lbl.textContent = '';
  } else {
    bar.hidden = true;
    if (lbl) lbl.textContent = '';
  }
  const cd = $('#snipe-countdown');
  if (cd) cd.textContent = '';
}

const _ORDER_LABELS = { newest_first: 'Récents', price_low_to_high: 'Prix ↑', price_high_to_low: 'Prix ↓', popularity: 'Popularité', relevance: 'Pertinence' };
const _CAT_LABELS = { 1904: 'Femmes', 4: 'Hommes', 1: 'Enfants', 1194: 'Maison', 139: 'Électronique' };

function renderSnipeFilters() {
  const f = ST.snipeFilters || {};
  const order = f.order || 'newest_first';
  const statusIds = f.statusIds || [];
  const catalogIds = f.catalogIds || [];

  // Sort pill label
  const sortLbl = $('#vt-label-sort');
  if (sortLbl) sortLbl.textContent = `Trier : ${_ORDER_LABELS[order] || 'Récents'}`;

  // Category pill label
  const catLbl = $('#vt-label-category');
  if (catLbl) catLbl.textContent = catalogIds.length ? (catalogIds.map(id => _CAT_LABELS[id] || id).join(', ')) : 'Catégorie';

  // Type pill label
  const typeLbl = $('#vt-label-type');
  if (typeLbl) typeLbl.textContent = f.clothing ? f.clothing.charAt(0).toUpperCase() + f.clothing.slice(1) : 'Type';

  // Size pill label
  const sizeLbl = $('#vt-label-size');
  if (sizeLbl) sizeLbl.textContent = f.size || 'Taille';

  // Country pill label
  const countryIds = f.countryIds || [];
  const _COUNTRY_NAMES = { 7:'France', 13:'Belgique', 16:'Suisse', 12:'Allemagne', 4:'Espagne', 5:'Italie', 8:'Pays-Bas', 21:'Pologne', 2:'Royaume-Uni' };
  const countryLbl = $('#vt-label-country');
  if (countryLbl) countryLbl.textContent = countryIds.length === 0 ? 'Pays' : countryIds.length === 1 ? (_COUNTRY_NAMES[countryIds[0]] || countryIds[0]) : `Pays (${countryIds.length})`;

  // Brand pill label
  const brands = f.brands || [];
  const brandLbl = $('#vt-label-brand');
  if (brandLbl) brandLbl.textContent = brands.length === 0 ? 'Marque' : brands.length === 1 ? brands[0] : `Marques (${brands.length})`;

  // Condition pill label
  const condLbl = $('#vt-label-condition');
  if (condLbl) condLbl.textContent = statusIds.length ? `État (${statusIds.length})` : 'État';

  // Price pill label
  const priceLbl = $('#vt-label-price');
  if (priceLbl) {
    const hasPrice = f.priceFrom != null || ST.snipeMaxPrice != null;
    priceLbl.textContent = hasPrice
      ? `${f.priceFrom != null ? f.priceFrom + '€' : '0€'} — ${ST.snipeMaxPrice != null ? ST.snipeMaxPrice + '€' : '∞'}`
      : 'Prix';
  }

  // Active pills highlight
  $$('[data-vt-panel="country"]').forEach(b => b.classList.toggle('vt-active', countryIds.length > 0));
  $$('[data-sf-country]').forEach(c => c.classList.toggle('vt-active', countryIds.includes(Number(c.dataset.sfCountry))));
  $$('[data-vt-panel="category"]').forEach(b => b.classList.toggle('vt-active', catalogIds.length > 0));
  $$('[data-vt-panel="type"]').forEach(b => b.classList.toggle('vt-active', !!f.clothing));
  $$('[data-vt-panel="size"]').forEach(b => b.classList.toggle('vt-active', !!f.size));
  $$('[data-vt-panel="brand"]').forEach(b => b.classList.toggle('vt-active', brands.length > 0));
  $$('[data-vt-panel="condition"]').forEach(b => b.classList.toggle('vt-active', statusIds.length > 0));
  $$('[data-vt-panel="price"]').forEach(b => b.classList.toggle('vt-active', f.priceFrom != null || ST.snipeMaxPrice != null));
  $$('[data-vt-panel="sort"]').forEach(b => b.classList.toggle('vt-active', order !== 'newest_first'));

  // Panel items sync
  $$('[data-sf-cat]').forEach(c => c.classList.toggle('vt-active', catalogIds.includes(Number(c.dataset.sfCat))));
  $$('[data-sf-clothing]').forEach(c => c.classList.toggle('vt-active', c.dataset.sfClothing === (f.clothing || '')));
  $$('[data-sf-size]').forEach(c => c.classList.toggle('vt-active', c.dataset.sfSize === (f.size || '')));
  $$('[data-sf-brand]').forEach(c => c.classList.toggle('vt-active', brands.includes(c.dataset.sfBrand)));
  $$('[data-sf-status]').forEach(c => c.classList.toggle('vt-active', statusIds.includes(Number(c.dataset.sfStatus))));
  $$('[data-sf-order]').forEach(c => c.classList.toggle('vt-active', c.dataset.sfOrder === order));

  // Filter count badge
  const n = ((f.brands || []).length) + (f.size ? 1 : 0) + (f.clothing ? 1 : 0) + statusIds.length + catalogIds.length + countryIds.length + (f.priceFrom ? 1 : 0) + (ST.snipeMaxPrice ? 1 : 0) + (order !== 'newest_first' ? 1 : 0);
  const ct = $('#snipe-filter-ct');
  if (ct) { ct.textContent = n ? String(n) : ''; ct.style.display = n ? '' : 'none'; }
}

let _actIv = null;
let _prevTop5Keys = new Set(); // kept for compat
let _speedHistory = []; // {t, v} sampled every ~10s, max 360 pts = 1h
let _actTick = 0;
let _actSpeedWin = 30; // minutes displayed

function _actPriceHistSvg(items) {
  const prices = items.filter(i => i.price > 0).map(i => i.price);
  if (!prices.length) return '<div style="color:var(--muted);font-size:12.5px;padding:20px 0 8px">Pas encore de données</div>';
  const mn = Math.floor(Math.min(...prices) / 5) * 5;
  const mx = Math.ceil(Math.max(...prices) / 5) * 5;
  const step = Math.max(5, Math.ceil((mx - mn) / 12 / 5) * 5);
  const buckets = [];
  for (let v = mn; v < mx; v += step) buckets.push({ lo: v, hi: v + step, n: 0 });
  if (!buckets.length) return '';
  for (const p of prices) {
    const idx = Math.min(buckets.length - 1, Math.floor((p - mn) / step));
    if (idx >= 0) buckets[idx].n++;
  }
  const W = 400, H = 130, PL = 8, PB = 28, PT = 10, PR = 8;
  const maxN = Math.max(1, ...buckets.map(b => b.n));
  const bw = (W - PL - PR) / buckets.length;
  const gap = 2;
  const bars = buckets.map((b, i) => {
    const x = PL + i * bw + gap / 2;
    const w = Math.max(1, bw - gap);
    const bh = b.n === 0 ? 0 : Math.max(3, (b.n / maxN) * (H - PT - PB));
    const y = H - PB - bh;
    const lbl = b.n > 0 ? `<text x="${(x+w/2).toFixed(1)}" y="${(y-3).toFixed(1)}" font-size="9" text-anchor="middle" fill="var(--text-2)">${b.n}</text>` : '';
    return `<g><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${b.n > 0 ? '#4f8ef7' : 'rgba(255,255,255,0.04)'}"/>${lbl}</g>`;
  });
  const xlabels = buckets.map((b, i) => {
    if (i % Math.max(1, Math.ceil(buckets.length / 6)) !== 0) return '';
    return `<text x="${(PL + i * bw + bw/2).toFixed(1)}" y="${H - 6}" font-size="9" text-anchor="middle" fill="var(--muted)">${b.lo}€</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:${W}px;height:${H}px">
    <line x1="${PL}" x2="${W-PR}" y1="${H-PB}" y2="${H-PB}" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
    ${bars.join('')}${xlabels.join('')}
  </svg>`;
}

function _accBrandStats(newItems) {
  if (!UI.snipeBrandStats) UI.snipeBrandStats = {};
  for (const it of newItems) {
    const b = it.brand || 'Sans marque';
    if (!UI.snipeBrandStats[b]) UI.snipeBrandStats[b] = { total: 0, deals: 0 };
    UI.snipeBrandStats[b].total++;
    if (it._profitPct > 0) UI.snipeBrandStats[b].deals++;
  }
}

function renderSnipeActivity() {
  const wrap = $('#snipe-activity-content');
  if (!wrap) return;
  const items = UI.snipeItems || [];
  const now = Date.now();

  // widget 1 - répartition par marque (count, toujours exact)
  const brandCount = {};
  for (const it of items) { const b = it.brand || 'Sans marque'; brandCount[b] = (brandCount[b] || 0) + 1; }
  const topBrands = Object.entries(brandCount).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxBrandCount = topBrands.length ? topBrands[0][1] : 1;

  // widget 2 - histogramme des prix (tous les items)
  const histSvg = _actPriceHistSvg(items);

  // widget 3 - vitesse du marché (exclure le bulk initial, compter uniquement les nouveaux du scan roulant)
  const speed60 = items.filter(i => !i._fromBulk && (i._addedAt || 0) >= now - 60000).length;
  const speed5min = items.filter(i => !i._fromBulk && (i._addedAt || 0) >= now - 300000).length;
  const speedRate = (speed5min / 5).toFixed(1);

  // push every render (2s), cap 30min = 900 pts
  _speedHistory.push({ t: now, v: speed60 });
  if (_speedHistory.length > 900) _speedHistory.shift();

  // widget 4 - derniers articles du scan roulant (non-bulk, plus récents)
  const recentItems = items.filter(i => !i._fromBulk).sort((a, b) => (b._addedAt || 0) - (a._addedAt || 0)).slice(0, 5);

  const speedColor = speed60 > 5 ? 'var(--green)' : speed60 > 1 ? '#4f8ef7' : 'var(--muted)';
  const barDur = Math.max(0.25, 1.4 / (speed60 * 0.3 + 1));
  const eqBarsHtml = Array.from({ length: 12 }, (_, i) => {
    const delay = (i * 0.11).toFixed(2);
    const maxH = 20 + (i % 3 === 0 ? 14 : i % 3 === 1 ? 8 : 0);
    return `<div style="width:5px;height:${maxH}px;background:${speedColor};border-radius:2px;transform-origin:bottom;animation:act-bar-bounce ${barDur.toFixed(2)}s ${delay}s ease-in-out infinite;opacity:${speed60 === 0 ? '0.15' : '0.85'}"></div>`;
  }).join('');

  // speed chart SVG
  const winMs = _actSpeedWin * 60e3;
  const winPts = _speedHistory.filter(p => p.t >= now - winMs);
  const speedChartSvg = (() => {
    if (winPts.length < 2) return `<div style="color:var(--muted);font-size:12px;padding:16px 0 8px">En attente de données...</div>`;
    const W = 500, H = 120, PL = 42, PR = 8, PT = 10, PB = 24;
    const cW = W - PL - PR, cH = H - PT - PB;
    const tMin = winPts[0].t, tMax = now;
    const tSpan = Math.max(1, tMax - tMin);
    const rawMax = Math.max(...winPts.map(p => p.v));
    const rawMin = Math.min(...winPts.map(p => p.v));
    const pad = rawMax === rawMin ? Math.max(1, rawMax * 0.3) : (rawMax - rawMin) * 0.1;
    const vMin = Math.max(0, rawMin - pad), vMax = rawMax + pad;
    const vSpan = Math.max(1, vMax - vMin);
    const px = t => PL + ((t - tMin) / tSpan) * cW;
    const py = v => PT + (1 - (v - vMin) / vSpan) * cH;
    const coords = winPts.map(p => [px(p.t), py(p.v)]);
    const pathD = coords.reduce((d, [x, y], i) => {
      if (i === 0) return `M${x.toFixed(1)},${y.toFixed(1)}`;
      const [px0, py0] = coords[i - 1];
      const cp = (x - px0) * 0.4;
      return d + ` C${(px0+cp).toFixed(1)},${py0.toFixed(1)} ${(x-cp).toFixed(1)},${y.toFixed(1)} ${x.toFixed(1)},${y.toFixed(1)}`;
    }, '');
    const baseline = py(vMin);
    const fillD = pathD + ` L${coords[coords.length-1][0].toFixed(1)},${baseline.toFixed(1)} L${coords[0][0].toFixed(1)},${baseline.toFixed(1)} Z`;
    const grid = Array.from({length: 5}, (_, i) => {
      const v = vMin + (i / 4) * vSpan;
      const y = py(v).toFixed(1);
      return `<line x1="${PL}" x2="${W-PR}" y1="${y}" y2="${y}" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>
        <text x="${(PL-6)}" y="${(+y+3.5).toFixed(1)}" font-size="9" text-anchor="end" fill="rgba(255,255,255,0.3)">${Math.round(v)}</text>`;
    }).join('');
    const xStep = Math.max(1, Math.ceil(winPts.length / 5));
    const xTicks = winPts.filter((_, i) => i % xStep === 0 || i === winPts.length - 1).map(p => {
      const x = px(p.t).toFixed(1);
      const lbl = new Date(p.t).toLocaleTimeString('fr-FR', {hour:'2-digit',minute:'2-digit',second:'2-digit'});
      return `<line x1="${x}" x2="${x}" y1="${PT}" y2="${H-PB}" stroke="rgba(255,255,255,0.04)" stroke-width="1"/>
        <text x="${x}" y="${H-6}" font-size="9" text-anchor="middle" fill="rgba(255,255,255,0.3)">${lbl}</text>`;
    }).join('');
    const [lx, ly] = coords[coords.length - 1];
    return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:${H}px;display:block">
      <defs>
        <linearGradient id="spd-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${speedColor}" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="${speedColor}" stop-opacity="0.02"/>
        </linearGradient>
        <filter id="spd-glow"><feGaussianBlur stdDeviation="2.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
      </defs>
      ${grid}${xTicks}
      <line x1="${PL}" x2="${W-PR}" y1="${baseline.toFixed(1)}" y2="${baseline.toFixed(1)}" stroke="rgba(255,255,255,0.1)" stroke-width="1"/>
      <path d="${fillD}" fill="url(#spd-fill)"/>
      <path d="${pathD}" fill="none" stroke="${speedColor}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" filter="url(#spd-glow)"/>
      <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="5" fill="${speedColor}" filter="url(#spd-glow)"/>
      <text x="${(W-PR-2)}" y="${(ly > 20 ? ly - 7 : ly + 16).toFixed(1)}" font-size="10" text-anchor="end" fill="${speedColor}" font-weight="600">${winPts[winPts.length-1].v}</text>
    </svg>`;
  })();

  const winBtnsHtml = [30, 60].map(m =>
    `<button data-act-speed-win="${m}" style="appearance:none;border:1px solid ${_actSpeedWin===m?'var(--lavender)':'var(--line)'};background:${_actSpeedWin===m?'rgba(167,139,250,0.12)':'transparent'};color:${_actSpeedWin===m?'var(--lavender)':'var(--muted)'};font-size:11px;padding:3px 8px;border-radius:6px;cursor:pointer;transition:all .2s">${m} min</button>`
  ).join('');

  const brandRowsHtml = topBrands.length
    ? topBrands.map(([brand, cnt], i) => {
        const pct = Math.round((cnt / maxBrandCount) * 100);
        return `<div style="display:flex;align-items:center;gap:10px;margin-bottom:${i < topBrands.length-1 ? 10 : 0}px">
          <div style="width:80px;font-size:12.5px;font-weight:500;color:var(--text-1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(brand)}</div>
          <div style="flex:1;height:8px;background:rgba(255,255,255,0.06);border-radius:8px;overflow:hidden">
            <div class="act-brand-bar" data-brand-pct="${pct}" style="height:100%;width:0%;background:var(--lavender);border-radius:8px"></div>
          </div>
          <div style="font-size:13px;font-weight:700;color:var(--text-1);width:28px;text-align:right">${cnt}</div>
        </div>`;
      }).join('')
    : '<div style="color:var(--muted);font-size:12.5px">Lance le scan pour voir les données</div>';

  const recentHtml = recentItems.length
    ? recentItems.map((it, i) => {
        const ago = Math.round((now - (it._addedAt || now)) / 1000);
        const agoStr = ago < 60 ? `il y a ${ago}s` : `il y a ${Math.round(ago/60)}min`;
        return `<div style="display:flex;align-items:center;gap:10px;padding:8px 6px;${i < recentItems.length-1 ? 'border-bottom:1px solid var(--line)' : ''};border-radius:6px;animation:act-deal-flash .9s ease-out">
          <div style="flex:1;min-width:0">
            <a href="${esc(it.url||'#')}" target="_blank" style="font-size:12.5px;color:var(--text-1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-decoration:none;display:block;transition:color .15s" onmouseover="this.style.color='var(--lavender)'" onmouseout="this.style.color='var(--text-1)'">${esc(it.title||'')}</a>
            <div style="font-size:11px;color:var(--muted);margin-top:2px">${esc(it.brand||'')}</div>
          </div>
          <div style="text-align:right;flex-shrink:0">
            <div style="font-size:13px;font-weight:700;color:var(--text-1)">${NF2.format(it.price)} €</div>
            <div style="font-size:11px;color:var(--muted)">${agoStr}</div>
          </div>
        </div>`;
      }).join('')
    : '<div style="color:var(--muted);font-size:12.5px;padding:8px 0">En attente du scan roulant...</div>';

  const isFirst = !wrap.querySelector('#act-w3-chart');
  if (isFirst) {
    const delay = d => `animation:act-widget-in .45s ${d}s cubic-bezier(.22,1,.36,1) both`;
    wrap.innerHTML = `
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:18px">
        <span style="width:7px;height:7px;border-radius:50%;background:var(--green);display:inline-block;animation:pulse-dot 1.2s infinite"></span>
        <span id="act-upd" style="font-size:11px;color:var(--muted)">màj ${new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit',second:'2-digit'})}</span>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px">
        <div id="act-w1" style="background:var(--bg-2);border:1px solid var(--line);border-radius:12px;padding:16px;${delay(0)}">
          <div style="font-size:12px;color:var(--text-2);margin-bottom:12px;font-weight:600;text-transform:uppercase;letter-spacing:.05em">Répartition par marque</div>
          <div id="act-w1-brands">${brandRowsHtml}</div>
        </div>
        <div id="act-w2" style="background:var(--bg-2);border:1px solid var(--line);border-radius:12px;padding:16px;${delay(0.07)}">
          <div style="font-size:12px;color:var(--text-2);margin-bottom:10px;font-weight:600;text-transform:uppercase;letter-spacing:.05em">Distribution des prix</div>
          <div id="act-w2-hist">${_actPriceHistSvg(items)}</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
        <div id="act-w3" style="background:var(--bg-2);border:1px solid var(--line);border-radius:12px;padding:16px;${delay(0.14)}">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
            <div style="font-size:12px;color:var(--text-2);font-weight:600;text-transform:uppercase;letter-spacing:.05em">Vitesse du marché</div>
            <div id="act-w3-winbtns" style="display:flex;gap:4px">${winBtnsHtml}</div>
          </div>
          <div style="display:flex;align-items:center;gap:16px;margin-bottom:12px">
            <div style="display:flex;align-items:baseline;gap:6px">
              <span id="act-w3-num" style="font-size:36px;font-weight:700;color:${speedColor};line-height:1;transition:color .4s">${speed60}</span>
              <span style="font-size:13px;color:var(--muted)">/ min</span>
            </div>
            <div id="act-w3-eq" style="display:flex;align-items:flex-end;gap:3px;height:30px">${eqBarsHtml}</div>
          </div>
          <div id="act-w3-chart">${speedChartSvg}</div>
          <div id="act-w3-sub" style="font-size:12px;color:var(--muted);margin-top:8px">${speedRate} art/min sur 5 min · ${items.length} total</div>
        </div>
        <div id="act-w4" style="background:var(--bg-2);border:1px solid var(--line);border-radius:12px;padding:16px;${delay(0.21)}">
          <div style="font-size:12px;color:var(--text-2);margin-bottom:8px;font-weight:600;text-transform:uppercase;letter-spacing:.05em">Derniers articles détectés</div>
          <div id="act-w4-list">${recentHtml}</div>
        </div>
      </div>`;
    // trigger bar width transitions after paint
    requestAnimationFrame(() => {
      wrap.querySelectorAll('.act-brand-bar').forEach(el => { el.style.width = el.dataset.brandPct + '%'; });
    });
  } else {
    // in-place updates — no layout jank
    const upd = $('#act-upd'); if (upd) upd.textContent = 'màj ' + new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit',second:'2-digit'});

    // brands: update existing bars or rebuild if count changed
    const w1b = $('#act-w1-brands');
    if (w1b) {
      const existing = w1b.querySelectorAll('.act-brand-bar');
      if (existing.length === topBrands.length) {
        topBrands.forEach(([, cnt], i) => {
          const pct = Math.round((cnt / maxBrandCount) * 100);
          if (existing[i]) existing[i].style.width = pct + '%';
        });
      } else {
        w1b.innerHTML = brandRowsHtml;
        requestAnimationFrame(() => { w1b.querySelectorAll('.act-brand-bar').forEach(el => { el.style.width = el.dataset.brandPct + '%'; }); });
      }
    }

    const w2h = $('#act-w2-hist'); if (w2h) w2h.innerHTML = _actPriceHistSvg(items);

    const numEl = $('#act-w3-num');
    if (numEl) {
      if (numEl.textContent !== String(speed60)) {
        numEl.style.animation = 'none';
        requestAnimationFrame(() => { numEl.style.animation = 'act-num-pop .35s ease-out'; });
        numEl.textContent = speed60;
      }
      numEl.style.color = speedColor;
    }
    const eqEl = $('#act-w3-eq'); if (eqEl) eqEl.innerHTML = eqBarsHtml;
    const chartEl = $('#act-w3-chart'); if (chartEl) chartEl.innerHTML = speedChartSvg;
    const subEl = $('#act-w3-sub'); if (subEl) subEl.textContent = `${speedRate} art/min sur 5 min · ${items.length} total`;
    const wbEl = $('#act-w3-winbtns'); if (wbEl) wbEl.innerHTML = winBtnsHtml;
    const listEl = $('#act-w4-list'); if (listEl) listEl.innerHTML = recentHtml;
  }
}

function _syncStartBtn() {
  const btn = $('#snipe-start-btn');
  if (!btn) return;
  const running = !!_snipeRollIv;
  btn.innerHTML = running
    ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg> Stop'
    : '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg> Start';
  btn.classList.toggle('danger', running);
  btn.classList.toggle('primary', !running);
}

function renderSnipe() {
  _snipeResetBadge();
  renderSnipeQueries();
  renderSnipeFilters();
  const mp = $('#snipe-max-price');
  if (mp) mp.value = ST.snipeMaxPrice != null ? ST.snipeMaxPrice : '';
  const mpPanel = $('#snipe-max-price-panel');
  if (mpPanel) mpPanel.value = ST.snipeMaxPrice != null ? ST.snipeMaxPrice : '';
  const spd = $('#snipe-speed-sel');
  if (spd) spd.value = String(ST.snipeSpeed || 500);
  const f = ST.snipeFilters || {};
  const pBtn = $('#snipe-particular-btn');
  if (pBtn) pBtn.classList.toggle('active', f.particularOnly !== false);
  const bBtn = $('#snipe-brandonly-btn');
  if (bBtn) bBtn.classList.toggle('active', !!f.brandOnly);
  const cb = $('#snipe-auto-cb');
  if (cb) cb.checked = !!_snipeRollIv;
  _syncStartBtn();
  switchSnipeTab(UI.snipeTab || 'live');
  renderSnipeFavs();
  renderSnipeFeed();
  renderSnipeStatusBar();
}

function snipeToggleFav(key) {
  const favs = ST.snipeFavorites = ST.snipeFavorites || [];
  const idx = favs.findIndex(f => snipeItemKey(f) === key);
  if (idx >= 0) {
    favs.splice(idx, 1);
    toast('Retiré des favoris');
  } else {
    const item = UI.snipeItems.find(it => snipeItemKey(it) === key) || (ST.snipeFavorites || []).find(f => snipeItemKey(f) === key);
    if (!item) return;
    favs.unshift({ title: item.title, price: item.price, image: item.image, url: item.url, seller: item.seller, savedAt: Date.now() });
    toast('Ajouté aux favoris !');
  }
  store.save();
  if (UI.page === 'snipe') { renderSnipeFavs(); renderSnipeFeed(); }
}

const _ALL_QUERIES = [
  'supreme','palace','bape','stussy','kith','needles','undercover','carhartt wip',
  'stone island','cp company','north face','arcteryx','sandro','maje','barbour','cold culture',
  'ralph lauren','lacoste','tommy hilfiger','fred perry','levis','wrangler','dickies','ben sherman','farah','carhartt','timberland','lonsdale','sergio tacchini',
  'nike','adidas','new balance','puma','reebok','under armour','champion','fila','ellesse','umbro','kappa','mizuno','asics',
  'vans','converse','element','quiksilver','billabong','obey','huf','thrasher','zara','uniqlo',
  'jordan','reebok classic','vintage','streetwear',
];
let _queryRotateIdx = 0;
const QUERIES_PER_TICK = 3;

function _effectiveQueries() {
  const userQ = (ST.snipeQueries || []).filter(x => x && typeof x === 'string');
  const brands = ((ST.snipeFilters || {}).brands || []);
  if (brands.length) return brands;
  if (userQ.length) return userQ;
  return [];
}

async function _snipeFreshScan() {
  if (!isServer()) return;
  _queryRotateIdx = 0;
  UI.snipeSeenUrls = new Set(UI.snipeItems.map(snipeItemKey));
  UI.snipeSeenTitles = new Set(UI.snipeItems.map(snipeTitleKey));
  _snipeFreshBusy = true;
  if (UI.page === 'snipe') { renderSnipeFeed(); renderSnipeStatusBar(); }
  const queries = _rollQueries();
  if (!queries.length) { _snipeFreshBusy = false; if (UI.page === 'snipe') renderSnipeFeed(); return; }
  const f = ST.snipeFilters || {};
  const reqF = (_snipeAllIn && f.clothing) ? { ...f, clothing: '' } : f;
  try {
    const r = await fetch('api/snipe/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queries, maxPrice: ST.snipeMaxPrice || null, ...reqF, particularOnly: reqF.particularOnly !== false }),
    });
    if (!r.ok) return;
    const j = await r.json().catch(() => ({}));
    const _freshNew = [];
    for (const item of j.items || []) {
      if (!snipeIsDupe(item)) _freshNew.push({ ...item, _new: true, _addedAt: Date.now(), _fromBulk: true });
    }
    _accBrandStats(_freshNew);
    _freshNew.forEach(it => UI.snipeItems.push(it));
    UI.snipeLastScan = Date.now();
    if (_freshNew.length) { _snipeSaveDealHistory(_freshNew); _snipeBumpBadge(_freshNew.length); _autoBuyCheck(_freshNew); _autoActionsCheck(_freshNew); }
  } catch { /* ignore */ } finally {
    _snipeFreshBusy = false;
    if (UI.page === 'snipe') { renderSnipeFeed(); renderSnipeStatusBar(); }
  }
}

function _rollQueries() {
  if (_snipeAllIn) {
    const clothing = (ST.snipeFilters || {}).clothing;
    if (clothing) {
      const synonyms = _CLOTHING_QUERIES[clothing] || [clothing];
      const slice = [];
      for (let i = 0; i < QUERIES_PER_TICK; i++) {
        slice.push(synonyms[(_queryRotateIdx + i) % synonyms.length]);
      }
      _queryRotateIdx = (_queryRotateIdx + QUERIES_PER_TICK) % synonyms.length;
      return [...new Set(slice)];
    }
    const slice = [];
    for (let i = 0; i < QUERIES_PER_TICK; i++) {
      slice.push(_ALL_QUERIES[(_queryRotateIdx + i) % _ALL_QUERIES.length]);
    }
    _queryRotateIdx = (_queryRotateIdx + QUERIES_PER_TICK) % _ALL_QUERIES.length;
    return slice;
  }
  const eq = _effectiveQueries();
  if (!eq.length) return [];
  const q = eq[_queryRotateIdx % eq.length];
  _queryRotateIdx = (_queryRotateIdx + 1) % eq.length;
  return [q];
}

async function _snipeRollOnce() {
  if (_snipeRollBusy) return;
  if (!isServer()) return;
  const queries = _rollQueries();
  if (!queries.length) return;
  _snipeRollBusy = true;
  _snipeAbort = new AbortController();
  const f = ST.snipeFilters || {};
  const reqF = (_snipeAllIn && f.clothing) ? { ...f, clothing: '' } : f;
  try {
    const r = await fetch('api/snipe/search', {
      method: 'POST',
      signal: _snipeAbort.signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queries, maxPrice: ST.snipeMaxPrice || null, ...reqF, particularOnly: reqF.particularOnly !== false }),
    });
    if (!r.ok) return;
    const j = await r.json().catch(() => ({}));
    const toAdd = [];
    for (const item of j.items || []) {
      if (!snipeIsDupe(item)) toAdd.push({ ...item, _new: true, _addedAt: Date.now() });
    }
    if (toAdd.length) {
      _accBrandStats(toAdd);
      const _combined = [...toAdd, ...UI.snipeItems];
      const _profit = _combined.filter(it => it._profitPct > 0);
      const _rest = _combined.filter(it => !(it._profitPct > 0));
      UI.snipeItems = [..._profit, ..._rest].slice(0, 300);
      UI.snipeLastScan = Date.now();
      _snipeSaveDealHistory(toAdd);
      _snipeBumpBadge(toAdd.length);
      _autoBuyCheck(toAdd);
      _autoActionsCheck(toAdd);
      if (UI.page === 'snipe') { renderSnipeFeed(); renderSnipeStatusBar(); }
    }
  } catch (e) { /* ignore */ } finally {
    _snipeRollBusy = false;
    if (UI.page === 'snipe') renderSnipeStatusBar();
  }
}

function startSnipeAuto() {
  stopSnipeAuto();
  _snipeRollIdx = 0;
  _snipeRollBusy = false;
  _queryRotateIdx = 0;
  UI.snipeItems = [];
  UI.snipeBrandStats = {};
  UI.snipeSeenUrls = new Set();
  UI.snipeSeenTitles = new Set();
  _snipeEverSeen.clear();
  _snipeDripQueue = [];
  _snipeFilterSig = null;
  clearInterval(_snipeDripIv); _snipeDripIv = null;
  const _g = $('#snipe-feed-grid');
  if (_g) _g.innerHTML = SNIPE_LOADING;
  _snipeRollOnce();
  _snipeRollIv = setInterval(_snipeRollOnce, SNIPE_ROLL_MS);
}

function stopSnipeAuto() {
  clearInterval(_snipeRollIv); clearInterval(_snipeAutoIv); clearInterval(_snipeCdIv);
  _snipeRollIv = null; _snipeRollBusy = false;
  if (_snipeAbort) { _snipeAbort.abort(); _snipeAbort = null; }
  UI.snipeCountdown = 0;
  if (UI.page === 'snipe') renderSnipeStatusBar();
}

async function runSnipeScan() {
  if (UI.snipeScanning) return;
  if (!isServer()) { toast("Le snipe demande le serveur local : lance « npm start »."); return; }
  const hasQ = (ST.snipeQueries || []).filter(x => x).length > 0 || ((ST.snipeFilters || {}).brands || []).length > 0;
  _snipeAllIn = !hasQ;
  let queries = _rollQueries();
  if (!queries.length) { _snipeAllIn = true; queries = _rollQueries(); }
  if (!queries.length) return;
  UI.snipeScanning = true;
  if (UI.page === 'snipe') renderSnipeStatusBar();
  const btn = $('#snipe-scan-btn');
  if (btn) btn.disabled = true;
  try {
    const sf = ST.snipeFilters || {};
    const reqSf = (_snipeAllIn && sf.clothing) ? { ...sf, clothing: '' } : sf;
    const r = await fetch('api/snipe/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queries, maxPrice: ST.snipeMaxPrice || null, ...reqSf }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
    const newItems = [];
    for (const item of j.items || []) {
      if (!snipeIsDupe(item)) newItems.push({ ...item, _new: true, _addedAt: Date.now() });
    }
    if (newItems.length) {
      _accBrandStats(newItems);
      const _c2 = [...newItems, ...UI.snipeItems];
      const _p2 = _c2.filter(it => it._profitPct > 0);
      const _r2 = _c2.filter(it => !(it._profitPct > 0));
      UI.snipeItems = [..._p2, ..._r2].slice(0, 300);
      if (newItems.length <= 5) toast(`${newItems.length} nouvel${newItems.length > 1 ? 's' : ''} article${newItems.length > 1 ? 's' : ''} !`);
      else toast(`${newItems.length} nouveaux articles !`);
    } else if (!UI.snipeItems.length) {
      toast('Aucun résultat pour ces recherches.');
    }
    UI.snipeLastScan = Date.now();
  } catch (e) {
    toast('Scan impossible : ' + e.message);
  } finally {
    UI.snipeScanning = false;
    if (btn) btn.disabled = false;
    if (UI.page === 'snipe') { renderSnipeFeed(); renderSnipeStatusBar(); }
  }
}


/* ---------- rendu global + navigation ---------- */
const COUNTRY_GEO = {
  'France': [46.6, 2.2], 'Belgique': [50.6, 4.6], 'Suisse': [46.8, 8.2], 'Allemagne': [51, 10.4],
  'Espagne': [40.2, -3.7], 'Italie': [42.8, 12.6], 'Pays-Bas': [52.2, 5.3], 'Royaume-Uni': [54, -2], 'Pologne': [52, 19],
};
const TLD_COUNTRY = { fr: 'France', be: 'Belgique', ch: 'Suisse', de: 'Allemagne', es: 'Espagne', it: 'Italie', nl: 'Pays-Bas', uk: 'Royaume-Uni', pl: 'Pologne' };
function accCountry(a) {
  const m = /vinted\.([a-z.]+)$/.exec((a && a.domain) || '');
  if (!m) return 'France';
  const tld = m[1].includes('co.uk') ? 'uk' : m[1].split('.').pop();
  return TLD_COUNTRY[tld] || 'France';
}
// Ellipses approximant les continents (centre lat, lon, rayon lat, rayon lon).
const LAND_ELLIPSES = [
  [60, -105, 10, 30], [65, -150, 6, 14], [48, -120, 8, 10], [42, -92, 9, 15],   // Amérique du Nord
  [30, -100, 6, 8], [22, -102, 6, 7], [13, -85, 4, 6], [28, -81, 3, 2.5],       // Mexique, Am. centrale, Floride
  [73, -40, 8, 11],                                                             // Groenland
  [0, -62, 10, 10], [-12, -60, 10, 11], [-10, -74, 10, 5], [-30, -63, 10, 7], [-42, -68, 8, 5], [-8, -40, 8, 6], // Amérique du Sud
  [47, 5, 6, 12], [62, 16, 7, 9], [53, 35, 8, 16], [41, -4, 4, 5], [42, 14, 4, 4], [54, -3, 3, 3], [45, 25, 5, 8], // Europe
  [30, 10, 7, 18], [18, 5, 9, 15], [5, 18, 10, 14], [-5, 22, 9, 12], [-26, 24, 9, 10], [10, 42, 6, 6], [-20, 47, 5, 2.5], // Afrique + Madagascar
  [65, 95, 10, 60], [50, 70, 10, 28], [35, 100, 9, 16], [28, 108, 7, 8], [22, 80, 9, 9], [15, 100, 6, 6], // Asie
  [26, 45, 8, 10], [35, 48, 6, 10], [38, 135, 5, 4], [-2, 115, 5, 14], [13, 122, 3, 3], [62, 160, 6, 18], // Arabie, M-Orient, Japon, Indonésie, Philippines, NE Sibérie
  [-25, 134, 7, 14], [-42, 172, 4, 4],                                          // Australie, Nouvelle-Zélande
];
function inLand(lat, lon) {
  for (const [cl, co, rl, ro] of LAND_ELLIPSES) {
    let dlon = ((lon - co + 540) % 360) - 180;
    const a = (lat - cl) / rl, b = dlon / ro;
    if (a * a + b * b <= 1) return true;
  }
  return false;
}
let _landDots = null;
function landDots() {
  if (_landDots) return _landDots;
  const out = [];
  const dLat = 1.3;
  let row = 0;
  for (let lat = -88; lat <= 88; lat += dLat, row++) {
    const base = Math.max(1.3, 1.3 / Math.max(0.1, Math.cos(lat * Math.PI / 180)));
    const off = (row % 2) * base / 2;
    for (let lon = -180; lon < 180; lon += base) {
      const L = lon + off;
      if (!inLand(lat, L)) continue;
      const edge = !inLand(lat + dLat, L) || !inLand(lat - dLat, L) || !inLand(lat, L + base) || !inLand(lat, L - base);
      out.push([lat, L, (lat + 88) / 176, edge]);
    }
  }
  _landDots = out;
  return out;
}
const _lerpHex = (c1, c2, t) => {
  const p = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const a = p(c1), b = p(c2);
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
};
let _globeRaf = null;
function stopGlobe() { if (_globeRaf) { cancelAnimationFrame(_globeRaf); _globeRaf = null; } }
function startGlobe(salesMarkers, snipeMarkers) {
  stopGlobe();
  const cv = $('#live-globe');
  if (!cv) return;
  cv._sm = salesMarkers || []; cv._pm = snipeMarkers || [];
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3b82f6';
  const dark = !/light/.test(currentTheme());
  const NORTH = '#2dd4bf', SOUTH = '#3b82f6';
  const dots = landDots();
  const rad = Math.PI / 180;
  const proj = (lat, lon, spin, tilt) => {
    const la = lat * rad, lo = lon * rad;
    let x = Math.cos(la) * Math.sin(lo), y = Math.sin(la), z = Math.cos(la) * Math.cos(lo);
    const sy = Math.sin(spin * rad), cyr = Math.cos(spin * rad);
    let x1 = x * cyr + z * sy, z1 = -x * sy + z * cyr;
    const sx = Math.sin(tilt * rad), cxr = Math.cos(tilt * rad);
    let y2 = y * cxr - z1 * sx, z2 = y * sx + z1 * cxr;
    return [x1, y2, z2];
  };
  const st = cv._gst || (cv._gst = { spin: 20, tilt: -12, vel: -0.16, drag: false, px: 0, py: 0, idle: 0, panX: 0, panY: 0 });
  const zoom = 0.95;
  cv.style.clipPath = 'circle(50%)';
  if (!cv._dragBound) {
    cv._dragBound = true;
    cv.style.cursor = 'grab';
    const down = e => { st.drag = true; st.idle = 0; cv.style.cursor = 'grabbing'; const p = e.touches ? e.touches[0] : e; st.px = p.clientX; st.py = p.clientY; };
    const move = e => {
      if (!st.drag) return;
      const p = e.touches ? e.touches[0] : e;
      const dx = p.clientX - st.px, dy = p.clientY - st.py;
      st.px = p.clientX; st.py = p.clientY;
      st.spin += dx * 0.4; st.vel = dx * 0.4;
      st.tilt = clamp(st.tilt + dy * 0.4, -78, 78);
      if (e.cancelable) e.preventDefault();
    };
    const up = () => { st.drag = false; cv.style.cursor = 'grab'; st.idle = 0; };
    cv.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    cv.addEventListener('touchstart', down, { passive: true });
    cv.addEventListener('touchmove', move, { passive: false });
    cv.addEventListener('touchend', up);
    cv.addEventListener('mousemove', e => {
      const rect = cv.getBoundingClientRect();
      cv._mx = e.clientX - rect.left; cv._my = e.clientY - rect.top;
      if (st.drag || !cv._hit) { return; }
      const mx = cv._mx, my = cv._my;
      let best = null;
      for (const h of cv._hit) { const d = Math.hypot(mx - h.px, my - h.py); if (d <= h.r + 3 && (!best || d < best.d)) best = { ...h, d }; }
      if (best) {
        const det = best.kind === 'deals' ? `${plural(best.n, 'deal', 'deals')} en direct` : `${plural(best.n, 'vente', 'ventes')} · ${eur(best.ca || 0)}`;
        tip.innerHTML = `<div style="font-weight:600;color:#fff">${esc(best.country)}</div><div style="color:rgba(255,255,255,0.72);font-size:12px">${det}</div>`;
        tip.hidden = false;
        tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 8, e.clientX + 14) + 'px';
        tip.style.top = (e.clientY - tip.offsetHeight - 10) + 'px';
        cv.style.cursor = 'pointer';
      } else { tip.hidden = true; cv.style.cursor = 'grab'; }
    });
    cv.addEventListener('mouseleave', () => { tip.hidden = true; });
    cv.addEventListener('wheel', e => { e.preventDefault(); }, { passive: false });
  }
  const drawHex = (ctx, hx, hy, r) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      i === 0 ? ctx.moveTo(hx + r * Math.cos(a), hy + r * Math.sin(a))
              : ctx.lineTo(hx + r * Math.cos(a), hy + r * Math.sin(a));
    }
    ctx.closePath();
    ctx.fill();
  };
  const draw = () => {
    const rect = cv.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const S = Math.max(220, Math.round(Math.min(rect.width, rect.height)));
    if (cv.width !== S * dpr) { cv.width = S * dpr; cv.height = S * dpr; }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, S, S);
    const cx = S / 2, cy = S / 2;
    const gcx = cx + st.panX, gcy = cy + st.panY;
    const R = S * 0.455 * zoom;
    const aura = ctx.createRadialGradient(gcx, gcy, R * 0.88, gcx, gcy, R * 1.22);
    aura.addColorStop(0, 'rgba(45,212,191,0)');
    aura.addColorStop(0.5, dark ? 'rgba(45,212,191,0.03)' : 'rgba(45,212,191,0.022)');
    aura.addColorStop(0.8, dark ? 'rgba(59,130,246,0.018)' : 'rgba(59,130,246,0.013)');
    aura.addColorStop(1, 'rgba(45,212,191,0)');
    ctx.fillStyle = aura; ctx.beginPath(); ctx.arc(gcx, gcy, R * 1.22, 0, 7); ctx.fill();
    const grad = ctx.createRadialGradient(gcx - R * 0.3, gcy - R * 0.35, R * 0.1, gcx, gcy, R * 1.0);
    if (dark) {
      grad.addColorStop(0, 'rgba(20,38,70,0.92)');
      grad.addColorStop(0.5, 'rgba(12,26,54,0.96)');
      grad.addColorStop(1, 'rgba(6,14,32,0.98)');
    } else {
      grad.addColorStop(0, 'rgba(220,244,248,0.96)');
      grad.addColorStop(0.55, 'rgba(210,236,248,0.92)');
      grad.addColorStop(1, 'rgba(195,220,244,0.86)');
    }
    ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(gcx, gcy, R, 0, 7); ctx.fill();
    const dr = R * 0.013;
    const edgeCol = dark ? '#a5f3fc' : '#67e8f9';
    const frontCol = dark ? '#2dd4bf' : '#0d9488';
    for (const [lat, lon] of dots) {
      const [x, y, z] = proj(lat, lon, st.spin, st.tilt);
      if (z < 0.012) continue;
      ctx.globalAlpha = 0.28 + z * 0.72;
      ctx.fillStyle = _lerpHex(edgeCol, frontCol, Math.pow(z, 0.5));
      drawHex(ctx, gcx + x * R, gcy - y * R, dr);
    }
    const hit = [];
    const drawMarks = (list, color, label) => {
      for (const m of list) {
        const g = COUNTRY_GEO[m.country]; if (!g) continue;
        const [x, y, z] = proj(g[0], g[1], st.spin, st.tilt);
        if (z < 0.02) continue;
        const px = gcx + x * R, py = gcy - y * R, r = (3 + Math.min(7, m.n) * 0.8) * zoom;
        ctx.globalAlpha = 0.3 * (0.5 + 0.5 * Math.sin(Date.now() / 380));
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(px, py, r + 6, 0, 7); ctx.fill();
        ctx.globalAlpha = 0.95;
        ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill();
        hit.push({ px, py, r: r + 6, country: m.country, n: m.n, ca: m.ca, kind: label });
      }
    };
    drawMarks(cv._sm || [], accent, 'ventes');
    drawMarks(cv._pm || [], '#2dd4bf', 'deals');
    cv._hit = hit;
    ctx.globalAlpha = 1;
    _globeRaf = requestAnimationFrame(draw);
  };
  draw();
}
const COUNTRY_ID_NAME = { 7: 'France', 13: 'Belgique', 16: 'Suisse', 12: 'Allemagne', 4: 'Espagne', 5: 'Italie', 8: 'Pays-Bas', 21: 'Pologne', 2: 'Royaume-Uni' };
let _liveUpdatedAt = Date.now();
let _liveTimer = null;
function stopLive() { if (_liveTimer) { clearInterval(_liveTimer); _liveTimer = null; } stopGlobe(); }
function startLive() {
  if (_liveTimer) clearInterval(_liveTimer);
  _liveTimer = setInterval(() => {
    if (UI.page !== 'live') { stopLive(); return; }
    renderLive();
    const u = $('#live-updated');
    if (u) u.textContent = '· actualisé à l\'instant';
  }, 4000);
}
const _liveTabs = $('#live-tabs');
if (_liveTabs) _liveTabs.addEventListener('click', e => {
  const b = e.target.closest('[data-lp]');
  if (!b) return;
  UI.livePeriod = b.dataset.lp;
  renderLive();
});
function renderLive() {
  const r = getRange(UI.livePeriod || '30d');
  $$('[data-lp]').forEach(b => b.classList.toggle('active', b.dataset.lp === (UI.livePeriod || '30d')));
  const sales = salesIn(r.start, r.end, null).filter(s => s.status !== 'cancelled');
  const ca = sales.reduce((a, x) => a + (+x.price || 0), 0);
  const profit = sales.reduce((a, x) => a + profitOf(x), 0);
  const n = sales.length;
  const avg = n ? ca / n : 0;
  const kpis = [
    { l: 'Ventes totales', v: eur(ca), s: plural(n, 'commande', 'commandes') },
    { l: 'Commandes', v: int(n), s: 'ventes sur la période' },
    { l: 'Bénéfice', v: eur(profit), s: n ? `marge ${Math.round(ca ? profit / ca * 100 : 0)}%` : '—' },
    { l: 'Panier moyen', v: eur(avg), s: n ? 'par vente' : '—' },
  ];
  const kel = $('#live-kpis');
  if (kel) kel.innerHTML = kpis.map(k => `<div class="live-kpi"><div class="lk-l">${esc(k.l)}</div><div class="lk-v">${esc(k.v)}</div><div class="lk-s">${esc(k.s)}</div></div>`).join('');

  const items = UI.snipeItems || [];
  const deals = items.filter(i => i._profitPct > 0);
  const snipeByCountry = {};
  for (const it of deals) { const id = (it.langCountries || [])[0]; const c = COUNTRY_ID_NAME[id]; if (c) (snipeByCountry[c] = snipeByCountry[c] || { n: 0 }).n++; }
  const active = !!ST.snipeAutoEnabled;
  const strip = $('#live-strip');
  if (strip) strip.innerHTML = `<span class="${active ? 'ls-live' : ''}">${active ? '● Snipe actif' : '○ Snipe en pause'}</span>`
    + `<span><b>${int(deals.length)}</b> deals en direct</span>`
    + `<span><b>${int(Object.keys(snipeByCountry).length)}</b> pays actifs</span>`
    + `<span><b>${int(items.length)}</b> articles dans le flux</span>`;

  const listings = ST.listings || [];
  const st = { online: 0, reserved: 0, sold: 0, draft: 0 };
  listings.forEach(l => { st[l.status] = (st[l.status] || 0) + 1; });
  const fmax = Math.max(1, st.online, st.reserved, st.sold, st.draft);
  const frows = [['En ligne', st.online], ['Réservé', st.reserved], ['Vendu', st.sold], ['Brouillon', st.draft]];
  const fel = $('#live-funnel');
  if (fel) fel.innerHTML = frows.map(([l, v]) => `<div class="lf-row"><span class="lf-l">${esc(l)}</span><span class="lf-bar" style="width:${Math.round(v / fmax * 100)}%"></span><span class="lf-n">${int(v)}</span></div>`).join('');

  const byAcc = {};
  sales.forEach(s => { const a = accById(s.accountId); const k = a ? a.name : 'Sans compte'; (byAcc[k] = byAcc[k] || { n: 0, ca: 0 }).n++; byAcc[k].ca += +s.price || 0; });
  const accRows = Object.entries(byAcc).sort((a, b) => b[1].ca - a[1].ca);
  const ael = $('#live-by-account');
  if (ael) ael.innerHTML = accRows.length ? accRows.map(([k, v]) => `<div class="live-list-row"><span>${esc(k)}</span><span class="llr-s">${plural(v.n, 'vente', 'ventes')}</span><span class="llr-n">${esc(eur(v.ca))}</span></div>`).join('') : '<p class="muted" style="font-size:13px">Aucune vente enregistrée.</p>';

  const byCountry = {};
  sales.forEach(s => { const a = accById(s.accountId); const c = a ? accCountry(a) : 'France'; (byCountry[c] = byCountry[c] || { n: 0, ca: 0 }).n++; byCountry[c].ca += +s.price || 0; });
  const cRows = Object.entries(byCountry).sort((a, b) => b[1].n - a[1].n);
  const cel = $('#live-by-country');
  if (cel) cel.innerHTML = cRows.length ? cRows.map(([k, v]) => `<div class="live-list-row"><span>${esc(k)}</span><span class="llr-s">${plural(v.n, 'vente', 'ventes')}</span><span class="llr-n">${esc(eur(v.ca))}</span></div>`).join('') : '<p class="muted" style="font-size:13px">Aucune vente enregistrée.</p>';

  const salesMarkers = cRows.map(([country, v]) => ({ country, n: v.n, ca: v.ca }));
  const snipeMarkers = Object.entries(snipeByCountry).map(([country, v]) => ({ country, n: v.n }));
  startGlobe(salesMarkers, snipeMarkers);
  _liveUpdatedAt = Date.now();
}
/* ---------- Finder ---------- */
let _finderBusy = false;
let _finderLastData = null;
let _finderLastQ = '';
let _finderFilters = { sort: 'pop', price: '', agent: '', cat: '' };
let _finderView = 'grid';

function finderSkeleton() {
  const card = () => `<div class="finder-skel"><div class="finder-skel-stripe"></div><div class="finder-skel-body"><div class="finder-skel-head"><div class="finder-skel-logo"></div><div class="finder-skel-lines"><div class="finder-skel-row w70"></div><div class="finder-skel-row w50"></div></div></div><div class="finder-skel-row w85"></div><div class="finder-skel-row w40"></div><div class="finder-skel-row w70"></div><div class="finder-skel-row w85"></div></div></div>`;
  return `<div class="finder-skel-grid">${Array.from({length:6},card).join('')}</div>`;
}

function renderFinder() {
  const inp = $('#finder-input');
  const btn = $('#finder-btn');
  const res = $('#finder-results');
  if (!inp || !btn || !res) return;
  const sec = $('[data-view="finder"]');
  if (sec) { sec.classList.remove('finder-entered'); requestAnimationFrame(() => requestAnimationFrame(() => sec.classList.add('finder-entered'))); }

  const tendancesDiv = $('#finder-tendances');
  if (tendancesDiv && !tendancesDiv._bound) {
    tendancesDiv._bound = true;
    tendancesDiv.addEventListener('click', e => {
      const chip = e.target.closest('.finder-tendances-chip');
      if (!chip) return;
      inp.value = chip.dataset.tend || chip.textContent.trim();
      btn.click();
    });
  }

  if (!btn._finderBound) {
    btn._finderBound = true;
    const run = async (imageB64 = null) => {
      const q = inp.value.trim();
      if ((!q && !imageB64) || _finderBusy) return;
      if (!isServer()) { res.innerHTML = '<p class="finder-status">Le Finder demande le serveur local (npm start).</p>'; return; }
      _finderBusy = true;
      btn.disabled = true;
      res.innerHTML = finderSkeleton();
      try {
        const body = { task: 'finder', input: { query: q || 'article similaire' } };
        if (imageB64) body.input.imageB64 = imageB64;
        const r = await fetch('/api/ai/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Erreur serveur');
        _finderLastData = j.result;
        _finderLastQ = q || 'image';
        renderFinderResults(j.result, q || 'image');
        try {
          if (q) { const h = JSON.parse(localStorage.getItem('fh')||'[]'); if (!h.includes(q)) { h.unshift(q); if (h.length > 8) h.pop(); localStorage.setItem('fh', JSON.stringify(h)); } }
        } catch {}
        renderHistory();
      } catch (e) {
        res.innerHTML = `<p class="finder-status">Erreur : ${esc(e.message)}</p>`;
      } finally {
        _finderBusy = false;
        btn.disabled = false;
      }
    };
    btn.addEventListener('click', () => run());
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });

    const FF_LABELS = { sort: 'Popularité', agent: 'Agent', price: 'Prix max', cat: 'Catégorie' };
    const FF_BTNS = { sort: $('#ff-sort-btn'), agent: $('#ff-agent-btn'), price: $('#ff-price-btn'), cat: $('#ff-cat-btn') };
    const FF_MENUS = { sort: $('#ff-sort-menu'), agent: $('#ff-agent-menu'), price: $('#ff-price-menu'), cat: $('#ff-cat-menu') };

    const svgClock = `<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="6" cy="6" r="4.5"/><path d="M6 3.5v2.75L7.5 8"/></svg>`;
    const renderHistory = () => {
      const hDiv = $('#finder-history');
      if (!hDiv) return;
      try {
        const hist = JSON.parse(localStorage.getItem('fh') || '[]');
        if (!hist.length) { hDiv.innerHTML = ''; return; }
        hDiv.innerHTML = `<div class="finder-row-label"><span class="finder-row-tag">Récent :</span>${hist.map(hq => `<button class="fh-chip" data-q="${esc(hq)}">${svgClock} ${esc(hq)}<button class="fh-chip-x" data-rm="${esc(hq)}" title="Supprimer">×</button></button>`).join('')}</div>`;
        hDiv.querySelectorAll('.fh-chip').forEach(c => c.addEventListener('click', e => {
          if (e.target.closest('.fh-chip-x')) return;
          inp.value = c.dataset.q; run();
        }));
        hDiv.querySelectorAll('.fh-chip-x').forEach(x => x.addEventListener('click', e => {
          e.stopPropagation();
          try {
            const updated = JSON.parse(localStorage.getItem('fh') || '[]').filter(q => q !== x.dataset.rm);
            localStorage.setItem('fh', JSON.stringify(updated));
          } catch {}
          renderHistory();
        }));
      } catch { hDiv.innerHTML = ''; }
    };
    renderHistory();

    const closeAllMenus = () => Object.values(FF_MENUS).forEach(m => m && (m.hidden = true));

    Object.entries(FF_BTNS).forEach(([key, btn]) => {
      if (!btn) return;
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const menu = FF_MENUS[key];
        const wasHidden = menu.hidden;
        closeAllMenus();
        menu.hidden = !wasHidden;
      });
    });

    document.addEventListener('click', e => {
      const item = e.target.closest('.ff-dd-item');
      if (item) {
        const key = item.dataset.key;
        const val = item.dataset.val;
        _finderFilters[key] = val;
        FF_MENUS[key].querySelectorAll('.ff-dd-item').forEach(i => i.classList.toggle('active', i.dataset.val === val));
        const label = item.textContent.trim();
        const btn = FF_BTNS[key];
        if (btn) {
          const svg = btn.querySelector('svg');
          btn.textContent = val ? label : FF_LABELS[key];
          if (svg) btn.appendChild(svg);
          btn.classList.toggle('active', !!val);
        }
        closeAllMenus();
        if (_finderLastData) renderFinderResults(_finderLastData, _finderLastQ);
        return;
      }
      if (!e.target.closest('.ff-pill-wrap')) closeAllMenus();
    });

    const camBtn = $('#finder-cam-btn');
    const imgInput = $('#finder-img-input');
    if (camBtn && imgInput) {
      camBtn.addEventListener('click', () => imgInput.click());
      imgInput.addEventListener('change', () => {
        const file = imgInput.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = e => run(e.target.result);
        reader.readAsDataURL(file);
        imgInput.value = '';
      });
    }
  }
}

function renderFinderResults(data, q) {
  const res = $('#finder-results');
  if (!res) return;

  const products = Array.isArray(data && data.products) ? data.products
    : Array.isArray(data && data.results) ? data.results.map(r => ({
        name: r.name, url: r.url,
        price_min: parseFloat((r.price_range||'').replace(/[^0-9.]/g,'')||0),
        price_max: parseFloat((r.price_range||'').split('-').pop().replace(/[^0-9.]/g,'')||0),
        rating: r.trust ? r.trust * 0.8 + 0.5 : 4.3,
      }))
    : [];

  if (!products.length) { res.innerHTML = '<p class="finder-status">Aucun résultat trouvé. Essaie un autre terme.</p>'; return; }

  const PM = {
    aliexpress:{ color:'#E62E04', domain:'aliexpress.com', icon:'🛒' },
    dhgate:    { color:'#0866C6', domain:'dhgate.com',     icon:'📦' },
    alibaba:   { color:'#FF6A00', domain:'alibaba.com',    icon:'🏭' },
    '1688':    { color:'#FF4D00', domain:'1688.com',       icon:'🇨🇳' },
    temu:      { color:'#FB5234', domain:'temu.com',       icon:'🛍️' },
    faire:     { color:'#1D3557', domain:'faire.com',      icon:'🏪' },
    amazon:    { color:'#FF9900', domain:'amazon.fr',      icon:'📦' },
    ebay:      { color:'#E53238', domain:'ebay.fr',        icon:'🔖' },
  };

  const GRADIENTS = [
    ['#667eea','#764ba2'],['#f093fb','#f5576c'],['#4facfe','#00f2fe'],
    ['#43e97b','#38f9d7'],['#fa709a','#fee140'],['#a18cd1','#fbc2eb'],
    ['#fda085','#f6d365'],['#84fab0','#8fd3f4'],['#d299c2','#fef9d7'],
    ['#89f7fe','#66a6ff'],['#fddb92','#d1fdff'],['#96fbc4','#f9f586'],
  ];

  const getPM = name => {
    const k = (name||'').toLowerCase();
    for (const [p, m] of Object.entries(PM)) if (k.includes(p)) return m;
    let h = 0; for (let i=0;i<name.length;i++) h=(h*31+name.charCodeAt(i))&0xffff;
    return { color:`hsl(${h%360},58%,42%)`, domain:null, icon:'🛒' };
  };

  const getDomain = url => { try { return new URL(url).hostname.replace(/^www\./,''); } catch { return null; } };

  const tagClass = t => {
    const v = (t||'').toLowerCase();
    if (v.includes('best')||v.includes('populaire')||v.includes('top')) return 'fp-tag-hot';
    if (v.includes('rapide')||v.includes('express')) return 'fp-tag-fast';
    if (v.includes('stock')||v.includes('rupture')) return 'fp-tag-stock';
    return 'fp-tag-default';
  };

  const { sort: fSort, price: fPrice, agent: fAgent, cat: fCat } = _finderFilters;

  let filtered = [...products];
  if (fPrice) filtered = filtered.filter(p => !p.price_min || p.price_min <= Number(fPrice));
  if (fCat) filtered = filtered.filter(p => Array.isArray(p.tags) && p.tags.some(t => (t||'').toLowerCase().includes(fCat.toLowerCase())));

  const sortFn = fSort === 'price-asc' ? (a,b) => (a.price_min||0)-(b.price_min||0)
    : fSort === 'price-desc' ? (a,b) => (b.price_min||0)-(a.price_min||0)
    : fSort === 'rating' ? (a,b) => (b.rating||4)-(a.rating||4)
    : (a,b) => (b.rating||4)-(a.rating||4);
  const sorted = filtered.sort(sortFn);

  const copySvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

  let minPriceIdx = -1, minP = Infinity;
  sorted.forEach((r, i) => { const p = Number(r.price_min)||0; if (p > 0 && p < minP) { minP = p; minPriceIdx = i; } });

  const cards = sorted.map((r, idx) => {
    const name = r.name || '';
    const url = String(r.url || '#');
    const pMin = Number(r.price_min) || 0;
    const sold = r.sold || '';
    const tags = Array.isArray(r.tags) ? r.tags.slice(0,2) : [];
    const [g1, g2] = GRADIENTS[idx % GRADIENTS.length];
    const photoUrl = r.image_url || '';
    const agents = Array.isArray(r.agentSites) ? r.agentSites : [];

    const rawRating = r.rating != null ? Number(r.rating) : null;
    const fullStars = rawRating != null ? Math.floor(rawRating) : 0;
    const halfStar = rawRating != null && rawRating - fullStars >= 0.5;
    const starsHtml = rawRating != null
      ? `<div class="fp-stars"><span>${Array.from({length:5},(_,i)=> i<fullStars?'★':(i===fullStars&&halfStar?'½':'☆')).join('')}</span><b>${rawRating.toFixed(1)}</b>${sold?`<span style="color:var(--muted)">· ${esc(sold)}</span>`:''}</div>`
      : (sold ? `<div class="fp-stars"><span style="color:var(--muted)">· ${esc(sold)} vus</span></div>` : '');

    const FP_AGENT_COLORS = {
      hipobuy:'#6C63FF',litbuy:'#3B82F6',kakobuy:'#10B981',
      usfans:'#F59E0B',oopbuy:'#EF4444',boonbuy:'#8B5CF6',
      gtbuy:'#0EA5E9',mulebuy:'#F97316',joyagoo:'#EC4899',
    };
    const fpAgentColor = n => FP_AGENT_COLORS[(n||'').toLowerCase()] || '#6C63FF';

    const platform = r.platform || '';
    const ag = agents.length ? (fAgent ? agents.find(a => a.name === fAgent) : (agents.find(a => a.name === platform) || agents[idx % agents.length])) : null;
    const cardUrl = url !== '#' ? url : (ag ? ag.url : '#');
    const viaName = ag ? ag.name : (r.seller || null);

    const KEEP_AGENTS = ['Kakobuy','Hipobuy','Litbuy','Oopbuy'];
    const sortedAgents = KEEP_AGENTS.map(n => agents.find(a => a.name === n)).filter(Boolean);
    const agentLinksHtml = sortedAgents.length ? `<div class="fp-agents-grid">${sortedAgents.map(a => { const col = fpAgentColor(a.name); const fav = `https://www.google.com/s2/favicons?domain=${new URL(a.site).hostname}&sz=32`; return `<a class="fp-agent-chip" href="${esc(a.site)}" target="_blank" rel="noopener" style="--ag:${col}" title="${esc(a.name)}"><img src="${fav}" onerror="this.style.display='none'" alt=""><span>${esc(a.name)}</span></a>`; }).join('')}</div>` : '';

    return `<div class="fp-card" style="--i:${idx}">
  <div class="fp-cover" style="cursor:${cardUrl!=='#'?'pointer':'default'}" onclick="${cardUrl!=='#'?`window.open('${cardUrl}','_blank')`:''}">
    <div class="fp-cover-gradient" style="background:linear-gradient(135deg,${g1},${g2})"></div>
    ${photoUrl ? `<img class="fp-cover-photo" src="${photoUrl}" alt="" loading="lazy" onerror="this.style.display='none'">` : ''}
    ${tags.length ? `<div class="fp-tags">${tags.map(t=>`<span class="fp-tag fp-tag-default">${esc(t)}</span>`).join('')}</div>` : ''}
  </div>
  <div class="fp-body">
    <div class="fp-name">${esc(name)}</div>
    <div class="fp-price-row">
      <span class="fp-price">${pMin ? '$' + pMin.toFixed(0) : '—'}</span>${idx === minPriceIdx ? '<span class="fp-badge-best">Meilleur prix</span>' : ''}
    </div>
    ${starsHtml}
    <div class="fp-voir-row">
      <a class="fp-voir-btn" href="${cardUrl}" target="_blank" rel="noopener">Voir →</a>
      <button class="fp-copy-btn" onclick="navigator.clipboard.writeText('${url}').then(()=>{this.style.borderColor='var(--green)';setTimeout(()=>this.style.borderColor='',1200)})" title="Copier le lien">${copySvg}</button>
    </div>
    ${agentLinksHtml}
  </div>
</div>`;
  }).join('');

  const gridSvg = `<svg viewBox="0 0 14 14" fill="currentColor"><rect x="0" y="0" width="6" height="6" rx="1"/><rect x="8" y="0" width="6" height="6" rx="1"/><rect x="0" y="8" width="6" height="6" rx="1"/><rect x="8" y="8" width="6" height="6" rx="1"/></svg>`;
  const listSvg = `<svg viewBox="0 0 14 14" fill="currentColor"><rect x="0" y="1" width="14" height="2.5" rx="1"/><rect x="0" y="5.5" width="14" height="2.5" rx="1"/><rect x="0" y="10" width="14" height="2.5" rx="1"/></svg>`;
  res.innerHTML = `<div class="fp-view-row"><p class="finder-query-label"><b>${sorted.length} résultat${sorted.length>1?'s':''}</b> pour : <b>${esc(q)}</b></p><div class="fp-view-toggle"><button class="fp-vt-btn${_finderView==='grid'?' on':''}" id="fp-vt-grid" title="Grille">${gridSvg}</button><button class="fp-vt-btn${_finderView==='list'?' on':''}" id="fp-vt-list" title="Liste">${listSvg}</button></div></div><div class="fp-grid${_finderView==='list'?' lv':''}" id="fp-results-grid">${cards}</div>`;

  const grid = res.querySelector('#fp-results-grid');
  const vtGrid = res.querySelector('#fp-vt-grid');
  const vtList = res.querySelector('#fp-vt-list');
  if (vtGrid && vtList && grid) {
    vtGrid.addEventListener('click', () => { _finderView='grid'; grid.classList.remove('lv'); vtGrid.classList.add('on'); vtList.classList.remove('on'); });
    vtList.addEventListener('click', () => { _finderView='list'; grid.classList.add('lv'); vtList.classList.add('on'); vtGrid.classList.remove('on'); });
  }

  const catMenu = $('#ff-cat-menu');
  const catWrap = $('#ff-cat-wrap');
  if (catMenu && catWrap) {
    const cats = [...new Set(sorted.flatMap(p => Array.isArray(p.tags) ? p.tags.filter(t => t && t.length > 1) : []))].slice(0,10);
    if (cats.length) {
      catWrap.hidden = false;
      catMenu.innerHTML = `<button class="ff-dd-item${!_finderFilters.cat?' active':''}" data-key="cat" data-val="">Toutes catégories</button>`
        + cats.map(c => `<button class="ff-dd-item${_finderFilters.cat===c?' active':''}" data-key="cat" data-val="${esc(c)}">${esc(c)}</button>`).join('');
    }
  }

  const agentCounts = {};
  sorted.forEach(r => { (Array.isArray(r.agentSites)?r.agentSites:[]).forEach(a => { agentCounts[a.name] = (agentCounts[a.name]||0)+1; }); });
  const agMenu = $('#ff-agent-menu');
  if (agMenu) {
    agMenu.querySelectorAll('.ff-dd-item[data-val]').forEach(item => {
      const val = item.dataset.val;
      if (val && agentCounts[val] != null) {
        const img = item.querySelector('img');
        item.textContent = `${val} (${agentCounts[val]})`;
        if (img) item.prepend(img);
      }
    });
  }
}

function render() {
  prepare();
  fillSelect($('#acc-sel'), accOptions(UI.acc, 'Tous les comptes'));
  if (UI.acc && !accById(UI.acc)) UI.acc = null;
  $('#acc-sel').value = UI.acc || '';
  $$('[data-view]').forEach(v => { v.hidden = v.dataset.view !== UI.page; });
  $$('.nav a').forEach(a => { if (a.dataset.page === UI.page) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (UI.page !== 'live') stopLive();
  if (UI.page === 'dashboard') renderDashboard();
  else if (UI.page === 'live') { renderLive(); startLive(); }
  else if (UI.page === 'ventes') renderVentes();
  else if (UI.page === 'annonces') renderAnnonces();
  else if (UI.page === 'snipe') renderSnipe();
  else if (UI.page === 'comptes') renderComptes();
  else if (UI.page === 'reglages') renderReglages();
  else if (UI.page === 'finder') renderFinder();
}
const PAGES = { '': 'dashboard', live: 'live', ventes: 'ventes', annonces: 'annonces', snipe: 'snipe', finder: 'finder', comptes: 'comptes', reglages: 'reglages', sync: 'comptes' };
function route() {
  const h = location.hash.replace('#', '');
  UI.page = PAGES[h] || 'dashboard';
  render();
  window.scrollTo(0, 0);
}

/* =====================================================================
   Fenêtres (formulaires, confirmations)
   ===================================================================== */
const modal = $('#modal'), mbox = $('#modal-box');
let lastFocus = null;
function openModal(html) {
  lastFocus = document.activeElement;
  mbox.innerHTML = html;
  modal.hidden = false;
  const f = mbox.querySelector('input,select,textarea,button');
  if (f) f.focus();
}
function closeModal() { modal.hidden = true; mbox.innerHTML = ''; mbox.classList.remove('wide'); if (lastFocus && lastFocus.focus) lastFocus.focus(); }
modal.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !modal.hidden) closeModal(); });

function quickCalcModal() {
  const fv = +ST.settings.fraisVinted || 0;
  const ff = +ST.settings.fraisFixed || 0;
  const mc = +ST.settings.margeCible || 30;
  openModal(`<h2 id="modal-t">Calculateur rapide</h2>
    <form class="form" id="qcform" novalidate>
      <label>Prix d'achat (€)<input id="qc-achat" type="number" step="0.01" min="0" placeholder="0.00" autocomplete="off"></label>
      <label>Marge cible (%)<input id="qc-marge" type="number" step="1" min="0" max="99" value="${mc}"></label>
      <label>Frais Vinted (%)<input id="qc-fv" type="number" step="0.1" min="0" value="${fv}"></label>
      <label>Frais fixes (€)<input id="qc-ff" type="number" step="0.01" min="0" value="${ff}"></label>
    </form>
    <div class="calc-result" id="qc-out">
      <div class="calc-row"><span>Prix de vente</span><b id="qc-pv">—</b></div>
      <div class="calc-row"><span>Bénéfice net</span><b id="qc-ben">—</b></div>
      <div class="calc-row"><span>Frais totaux</span><b id="qc-ftot">—</b></div>
    </div>
    <div class="form-acts"><div><button class="btn ghost" type="button" data-close>Fermer</button></div></div>`);
  const recalc = () => {
    const achat = parseFloat($('#qc-achat').value) || 0;
    const marge = parseFloat($('#qc-marge').value) / 100 || 0;
    const fvPct = parseFloat($('#qc-fv').value) / 100 || 0;
    const ffEur = parseFloat($('#qc-ff').value) || 0;
    const denom = 1 - fvPct - marge;
    if (denom <= 0 || achat <= 0) { $('#qc-pv').textContent = '—'; $('#qc-ben').textContent = '—'; $('#qc-ftot').textContent = '—'; return; }
    const pv = (achat + ffEur) / denom;
    const fraisTot = pv * fvPct + ffEur;
    const ben = pv - achat - fraisTot;
    $('#qc-pv').textContent = eur(Math.ceil(pv * 2) / 2);
    $('#qc-ben').textContent = eur(ben);
    $('#qc-ftot').textContent = eur(fraisTot);
  };
  ['#qc-achat','#qc-marge','#qc-fv','#qc-ff'].forEach(id => $(id).addEventListener('input', recalc));
  $('#qc-achat').focus();
}

function field(f) {
  const id = 'f-' + f.name;
  const full = f.full ? ' class="full"' : '';
  const req = f.required ? ' required' : '';
  let input;
  if (f.type === 'select') input = `<select id="${id}" name="${f.name}"${req}>${f.options}</select>`;
  else if (f.type === 'textarea') input = `<textarea id="${id}" name="${f.name}">${esc(f.value || '')}</textarea>`;
  else input = `<input id="${id}" name="${f.name}" type="${f.type || 'text'}"${f.step ? ` step="${f.step}"` : ''}${f.min != null ? ` min="${f.min}"` : ''} value="${esc(f.value == null ? '' : f.value)}"${req}${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''}>`;
  return `<label${full}>${esc(f.label)}${input}${f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ''}</label>`;
}
function formModal({ title, sub, fields, submit, onSubmit, onDelete, extra }) {
  openModal(`<h2 id="modal-t">${esc(title)}</h2>${sub ? `<p class="sub">${esc(sub)}</p>` : '<div style="height:10px"></div>'}
    <form class="form" id="mform" novalidate>${fields.map(field).join('')}</form>
    <p class="err-msg" id="mform-err" hidden></p>
    <div class="form-acts">${onDelete ? '<button class="btn danger" type="button" id="mform-del">Supprimer</button>' : ''}${extra ? extra.html : ''}
      <div><button class="btn ghost" type="button" data-close>Annuler</button><button class="btn primary" type="submit" form="mform">${esc(submit || 'Enregistrer')}</button></div></div>`);
  const form = $('#mform');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const err = onSubmit(data);
    if (err) { const m = $('#mform-err'); m.textContent = err; m.hidden = false; return; }
    closeModal();
  });
  if (onDelete) $('#mform-del').addEventListener('click', onDelete);
  if (extra) extra.bind();
}
function confirmModal({ title, text, ok = 'Confirmer', danger = true, typed }) {
  return new Promise(resolve => {
    openModal(`<h2 id="modal-t">${esc(title)}</h2><p class="sub">${esc(text)}</p>
      ${typed ? `<form class="form" id="cform"><label class="full">Tape « ${esc(typed)} » pour confirmer<input id="c-typed" autocomplete="off"></label></form>` : ''}
      <div class="form-acts"><div><button class="btn ghost" type="button" id="c-no">Annuler</button><button class="btn ${danger ? 'danger' : 'primary'}" type="button" id="c-yes">${esc(ok)}</button></div></div>`);
    const done = v => { closeModal(); resolve(v); };
    $('#c-no').addEventListener('click', () => done(false));
    $('#c-yes').addEventListener('click', () => {
      if (typed && $('#c-typed').value.trim().toUpperCase() !== typed) { $('#c-typed').focus(); return; }
      done(true);
    });
  });
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, 3200);
}
const needAccount = () => {
  if (ST.accounts.length) return false;
  toast("Ajoute d'abord un compte (page Comptes).");
  location.hash = '#comptes';
  return true;
};

/* ---------- comptes ---------- */
function accountForm(a) {
  const isNew = !a;
  a = a || newAccount();
  formModal({
    title: isNew ? 'Ajouter un compte' : `Modifier ${a.name}`,
    sub: isNew ? 'Le nom sert dans le tableau de bord. La synchro Vinted remplit le reste.' : null,
    fields: [
      { name: 'name', label: 'Nom', value: a.name === 'Nouveau compte' ? '' : a.name, required: true, placeholder: 'Ex. Agathe' },
      { name: 'handle', label: 'Pseudo Vinted', value: a.handle, placeholder: 'ex. agathe_vintage' },
      { name: 'status', label: 'Statut', type: 'select', options: statusOptions(ACC_STATUS, a.status) },
      { name: 'available', label: 'Porte-monnaie disponible (€)', type: 'number', step: '0.01', min: 0, value: +a.wallet.available || 0 },
      { name: 'pending', label: 'En attente de validation (€)', type: 'number', step: '0.01', min: 0, value: +a.wallet.pending || 0 },
      { name: 'note', label: 'Note', type: 'textarea', value: a.note, full: true },
    ],
    submit: isNew ? 'Ajouter' : 'Enregistrer',
    onSubmit: d => {
      const name = d.name.trim();
      if (!name) return 'Donne un nom au compte.';
      if (ST.accounts.some(x => x.id !== a.id && x.name.toLowerCase() === name.toLowerCase())) return 'Un compte porte déjà ce nom.';
      Object.assign(a, { name, handle: d.handle.trim().replace(/^@/, ''), status: d.status, note: d.note.trim() });
      a.wallet = { available: parseNum(d.available) || 0, pending: parseNum(d.pending) || 0 };
      if (isNew) ST.accounts.push(a);
      commit('account', isNew ? `Compte ajouté : ${name}` : `Compte modifié : ${name}`, a.id);
      toast(isNew ? 'Compte ajouté' : 'Compte enregistré');
    },
    onDelete: isNew ? null : () => deleteAccount(a.id),
  });
}
async function deleteAccount(id) {
  const a = accById(id);
  if (!a) return;
  const ns = ST.sales.filter(s => s.accountId === id).length, nl = ST.listings.filter(l => l.accountId === id).length;
  const ok = await confirmModal({ title: `Supprimer ${a.name} ?`, text: `Le compte, ses ${int(ns)} ventes et ses ${int(nl)} annonces seront supprimés du tableau de bord. Ton compte Vinted n'est pas touché.`, ok: 'Supprimer' });
  if (!ok) return;
  ST.accounts = ST.accounts.filter(x => x.id !== id);
  ST.sales = ST.sales.filter(s => s.accountId !== id);
  ST.listings = ST.listings.filter(l => l.accountId !== id);
  ST.views = ST.views.filter(v => v.accountId !== id);
  if (UI.acc === id) UI.acc = null;
  commit('delete', `Compte supprimé : ${a.name}`);
  toast('Compte supprimé');
}

/* ---------- ventes ---------- */
function saleForm(s, preset) {
  if (needAccount()) return;
  const isNew = !s;
  const prevStatus = s ? s.status : null;
  s = s || { id: uid(), accountId: (preset && preset.accountId) || UI.acc || ST.accounts[0].id, date: Date.now(), title: '', category: '', price: '', cost: null, fees: 0, status: 'ship', note: '', source: 'manuel', ...(preset || {}) };
  formModal({
    title: isNew ? 'Ajouter une vente' : 'Modifier la vente',
    sub: s.extId ? `Vente synchronisée depuis Vinted (n° ${s.extId}).` : null,
    fields: [
      { name: 'accountId', label: 'Compte', type: 'select', options: accOptions(s.accountId), required: true },
      { name: 'date', label: 'Date de la vente', type: 'datetime-local', value: toLocalInput(+s.date), required: true },
      { name: 'title', label: 'Article', value: s.title, required: true, full: true, placeholder: 'Ex. Jupe longue gothique dentelle noire' },
      { name: 'price', label: 'Prix de vente (€)', type: 'number', step: '0.01', min: 0, value: s.price, required: true },
      { name: 'cost', label: "Coût d'achat (€)", type: 'number', step: '0.01', min: 0, value: s.cost == null ? '' : s.cost, hint: 'Vide = coût par défaut des réglages' },
      { name: 'fees', label: 'Frais (studio, emballage…) (€)', type: 'number', step: '0.01', min: 0, value: +s.fees || 0 },
      { name: 'status', label: 'Statut', type: 'select', options: statusOptions(SALE_STATUS, s.status) },
      { name: 'category', label: 'Catégorie', type: 'select', options: `<option value="">Automatique</option>` + Object.entries(CAT).map(([k, c]) => `<option value="${k}"${k === s.category ? ' selected' : ''}>${esc(c.label)}</option>`).join('') },
      { name: 'note', label: 'Note', type: 'textarea', value: s.note, full: true },
    ],
    submit: isNew ? 'Ajouter' : 'Enregistrer',
    onSubmit: d => {
      const price = parseNum(d.price);
      if (!d.title.trim()) return "Indique le nom de l'article.";
      if (price == null || price < 0) return 'Indique un prix de vente valide.';
      const t = Date.parse(d.date);
      if (isNaN(t)) return 'Indique une date valide.';
      const cost = parseNum(d.cost);
      Object.assign(s, { accountId: d.accountId, date: t, title: d.title.trim(), price, cost, fees: parseNum(d.fees) || 0, status: d.status, category: d.category || guessCat(d.title), note: d.note.trim() });
      if (!isNew && s.status !== prevStatus) s.statusLocked = true;
      if (isNew) {
        ST.sales.push(s);
        if (s.listingId) { const l = ST.listings.find(x => x.id === s.listingId); if (l) l.status = 'sold'; }
        const _wh = ST.settings.discordWebhook;
        if (_wh) {
          const _profit = price - (parseNum(d.cost) || 0) - (parseNum(d.fees) || 0);
          fetch(_wh, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ embeds: [{ title: `🛒 Nouvelle vente — ${s.title}`, color: 0x22c55e, fields: [{ name: 'Prix', value: `${eur2(price)} €`, inline: true }, { name: 'Bénéfice', value: `${eur2(_profit)} €`, inline: true }, { name: 'Compte', value: accName(s.accountId) || '—', inline: true }], timestamp: new Date().toISOString() }] }) }).catch(() => {});
        }
      }
      commit('sale', `${isNew ? 'Vente ajoutée' : 'Vente modifiée'} : ${s.title} (${eur2(price)})`, s.accountId);
      toast(isNew ? 'Vente ajoutée' : 'Vente enregistrée');
    },
    onDelete: isNew ? null : async () => {
      const ok = await confirmModal({ title: 'Supprimer cette vente ?', text: `${s.title} · ${eur2(+s.price)}`, ok: 'Supprimer' });
      if (!ok) return;
      ST.sales = ST.sales.filter(x => x.id !== s.id);
      commit('delete', `Vente supprimée : ${s.title}`, s.accountId);
    },
  });
}

/* ---------- annonces : fiche complète, photos, IA, publication ---------- */
const CONDITIONS = ['Neuf avec étiquette', 'Neuf sans étiquette', 'Très bon état', 'Bon état', 'Satisfaisant'];
const catOptions = sel => Object.entries(CAT).map(([k, c]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(c.label)}</option>`).join('');
const isServer = () => store.mode === 'server';

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}
async function aiRun(task, input) {
  if (!isServer()) throw new Error("L'IA demande le serveur local : lance « npm start ».");
  return (await api('api/ai/run', { method: 'POST', body: JSON.stringify({ task, input }) })).result;
}

/* Photos : redimensionnement, recadrage 3:4 et correction automatique (niveaux par canal = lumière + balance des blancs).
   Le vrai article reste tel quel : aucune génération d'image. */
async function loadImage(src) {
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  await img.decode();
  return img;
}
function autoLevels(px) {
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let i = 0; i < px.length; i += 4) { hist[0][px[i]]++; hist[1][px[i + 1]]++; hist[2][px[i + 2]]++; }
  const n = px.length / 4, cut = n * 0.005;
  const lut = [0, 1, 2].map(c => {
    let acc = 0, lo = 0, hi = 255;
    for (let v = 0; v < 256; v++) { acc += hist[c][v]; if (acc > cut) { lo = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[c][v]; if (acc > cut) { hi = v; break; } }
    hi = Math.max(hi, lo + 40);
    const g = Math.min(2.2, 255 / (hi - lo));
    const t = new Float32Array(256);
    for (let v = 0; v < 256; v++) t[v] = clamp((v - lo) * g, 0, 255);
    return t;
  });
  let sl = 0, cnt = 0;
  for (let i = 0; i < px.length; i += 16) { sl += 0.299 * lut[0][px[i]] + 0.587 * lut[1][px[i + 1]] + 0.114 * lut[2][px[i + 2]]; cnt++; }
  const mean = sl / cnt / 255;
  const gamma = mean < 0.42 ? 0.8 : mean > 0.64 ? 1.1 : 1;
  const out = lut.map(t => { const o = new Uint8ClampedArray(256); for (let v = 0; v < 256; v++) o[v] = 255 * Math.pow(t[v] / 255, gamma); return o; });
  for (let i = 0; i < px.length; i += 4) { px[i] = out[0][px[i]]; px[i + 1] = out[1][px[i + 1]]; px[i + 2] = out[2][px[i + 2]]; }
}
function renderPhoto(img, { enhance, crop, max = 1600, quality = 0.88 }) {
  let sw = img.naturalWidth, sh = img.naturalHeight, sx = 0, sy = 0;
  if (crop) {
    const target = 3 / 4;
    if (sw / sh > target) { const nw = sh * target; sx = (sw - nw) / 2; sw = nw; } else { const nh = sw / target; sy = (sh - nh) / 2; sh = nh; }
  }
  const scale = Math.min(1, max / Math.max(sw, sh));
  const w = Math.round(sw * scale), h = Math.round(sh * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  if (enhance) { const d = ctx.getImageData(0, 0, w, h); autoLevels(d.data); ctx.putImageData(d, 0, 0); }
  return c.toDataURL('image/jpeg', quality);
}
async function storePhoto(dataUrl) {
  if (!isServer()) return dataUrl; // mode navigateur : photo gardée dans les données (lourd)
  return (await api('api/photos', { method: 'POST', body: JSON.stringify({ dataUrl }) })).url;
}
async function photoForAI(src) {
  const img = await loadImage(src);
  return renderPhoto(img, { enhance: false, crop: false, max: 1280, quality: 0.85 });
}

function listingForm(l) {
  if (needAccount()) return;
  const isNew = !l;
  const _defSt = (() => { try { return localStorage.getItem('vd-listing-default-status') || 'draft'; } catch { return 'draft'; } })();
  l = l || { id: uid(), accountId: UI.acc || ST.accounts[0].id, title: '', category: '', price: null, status: _defSt, publishedAt: null, views: null, favourites: null, cost: null, fees: 0, photos: [], createdAt: Date.now(), source: 'manuel' };
  const photos = [...(l.photos || [])];
  const v = x => x == null ? '' : x;
  openModal(`<h2 id="modal-t">${isNew ? 'Nouvelle annonce' : 'Fiche annonce'}</h2>
    <p class="sub">${l.extId ? `Annonce synchronisée depuis Vinted (n° ${esc(l.extId)}). ` : ''}Ajoute tes vraies photos, laisse l'IA rédiger, vérifie, puis publie.</p>
    <div class="ph-zone">
      <div class="ph-grid" id="ph-grid"></div>
      <div class="row" style="margin-top:10px">
        <label class="btn" for="ph-in">+ Ajouter des photos</label>
        <input id="ph-in" type="file" accept="image/*" multiple hidden>
        <label class="chk"><input type="checkbox" id="ph-enh" checked> Améliorer lumière et couleurs</label>
        <label class="chk"><input type="checkbox" id="ph-crop"> Recadrer en 3:4</label>
      </div>
      ${l.sourceImage ? `<p class="hint-l">Image du fournisseur (référence, à ne pas publier) : <a href="${esc(l.sourceImage)}" target="_blank" rel="noopener noreferrer">voir</a></p>` : ''}
    </div>
    <div class="row ai-row"><button class="btn ai" type="button" id="ai-fill">✦ Remplir avec l'IA</button><span class="muted" id="ai-status" style="font-size:12.5px"></span></div>
    <ul class="warn-list" id="ai-warn" hidden></ul>
    <form class="form" id="mform" novalidate>
      <label>Compte<select name="accountId">${accOptions(l.accountId)}</select></label>
      <label>Statut<select name="status">${statusOptions(LIST_STATUS, l.status)}</select></label>
      <label class="full">Titre<input name="title" value="${esc(l.title)}" maxlength="100" required placeholder="Ex. Jupe longue gothique en dentelle noire"></label>
      <label class="full">Description<textarea name="description" rows="5">${esc(v(l.description))}</textarea></label>
      <label>Marque<input name="brand" value="${esc(v(l.brand))}"></label>
      <label>Taille<input name="size" value="${esc(v(l.size))}" placeholder="Ex. M / 38"></label>
      <label>État<select name="condition"><option value="">—</option>${CONDITIONS.map(c => `<option${c === l.condition ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label>Couleur<input name="color" value="${esc(v(l.color))}"></label>
      <label>Matière<input name="material" value="${esc(v(l.material))}"></label>
      <label>Catégorie<select name="category">${catOptions(l.category || guessCat(l.title))}</select></label>
      <label>Prix de vente (€)<input name="price" type="number" step="0.01" min="0" value="${esc(v(l.price))}"><span class="hint" id="price-hint"></span></label>
      <label>Coût d'achat (€)<input name="cost" type="number" step="0.01" min="0" value="${esc(v(l.cost))}"><span class="hint">Repris dans la vente</span></label>
      <label>Frais (studio, emballage) (€)<input name="fees" type="number" step="0.01" min="0" value="${esc(v(l.fees))}"></label>
      <label>Vues<input name="views" type="number" step="1" min="0" value="${esc(v(l.views))}"></label>
      <label class="full">Lien fournisseur<input name="sourceUrl" type="url" value="${esc(v(l.sourceUrl))}" placeholder="https://…"></label>
    </form>
    <p class="err-msg" id="mform-err" hidden></p>
    <div class="form-acts">${isNew ? '' : '<button class="btn danger" type="button" id="mform-del">Supprimer</button>'}
      <button class="btn" type="button" id="mk-pub">Préparer la publication</button>${isNew ? '' : '<button class="btn" type="button" id="mk-sale">Créer la vente</button>'}${isNew ? '' : '<button class="btn" type="button" id="mk-dup">Dupliquer</button>'}
      <div><button class="btn ghost" type="button" data-close>Annuler</button><button class="btn primary" type="submit" form="mform">Enregistrer</button></div></div>`);
  mbox.classList.add('wide');
  const form = $('#mform');
  const grid = $('#ph-grid');
  const drawPhotos = () => {
    grid.innerHTML = photos.map((p, i) => `<figure class="ph"><img src="${esc(p)}" alt="Photo ${i + 1}"><figcaption>${i === 0 ? 'Couverture' : i + 1}</figcaption>
      <div class="ph-acts">${i ? `<button type="button" data-ph-left="${i}" aria-label="Avancer la photo">←</button>` : ''}<button type="button" data-ph-del="${i}" aria-label="Retirer la photo">×</button></div></figure>`).join('') ||
      '<p class="muted" style="margin:0;font-size:13px">Aucune photo. Prends l\'article en photo à la lumière du jour, sur fond neutre, de face, de dos et les détails (étiquette, matière, défauts).</p>';
  };
  drawPhotos();
  grid.addEventListener('click', e => {
    const d = e.target.closest('[data-ph-del]'), m = e.target.closest('[data-ph-left]');
    if (d) { photos.splice(+d.dataset.phDel, 1); drawPhotos(); }
    if (m) { const i = +m.dataset.phLeft; [photos[i - 1], photos[i]] = [photos[i], photos[i - 1]]; drawPhotos(); }
  });
  $('#ph-in').addEventListener('change', async e => {
    const files = [...e.target.files].slice(0, 20 - photos.length);
    e.target.value = '';
    const st = $('#ai-status');
    for (const [k, f] of files.entries()) {
      st.textContent = `Traitement des photos ${k + 1}/${files.length}…`;
      const url = URL.createObjectURL(f);
      try {
        const img = await loadImage(url);
        photos.push(await storePhoto(renderPhoto(img, { enhance: $('#ph-enh').checked, crop: $('#ph-crop').checked })));
        drawPhotos();
      } catch (err) { toast(`Photo « ${f.name} » illisible : ${err.message}`); }
      finally { URL.revokeObjectURL(url); }
    }
    st.textContent = files.length ? `${plural(files.length, 'photo ajoutée', 'photos ajoutées')}.` : '';
  });
  $('#ai-fill').addEventListener('click', async () => {
    const btn = $('#ai-fill'), st = $('#ai-status');
    if (!photos.length) { st.textContent = "Ajoute d'abord au moins une photo."; return; }
    btn.disabled = true; st.textContent = "L'IA regarde les photos…";
    try {
      const fd = Object.fromEntries(new FormData(form).entries());
      const images = await Promise.all(photos.slice(0, 6).map(photoForAI));
      const r = await aiRun('listing', { images, hints: { titre: fd.title, marque: fd.brand, taille: fd.size, notes: fd.description, cout_achat: fd.cost } });
      const set = (name, val, force) => { const el = form.elements[name]; if (el && val != null && val !== '' && (force || !el.value)) el.value = val; };
      set('title', r.title, true); set('description', r.description, true);
      set('brand', r.brand); set('size', r.size); set('color', r.color); set('material', r.material);
      if (CONDITIONS.includes(r.condition)) form.elements.condition.value = r.condition;
      if (CAT[r.category]) form.elements.category.value = r.category;
      if (parseNum(r.price_suggested) != null) {
        set('price', parseNum(r.price_suggested));
        $('#price-hint').textContent = `IA : ${eur2(parseNum(r.price_low) || 0)} – ${eur2(parseNum(r.price_high) || 0)}`;
      }
      const w = $('#ai-warn');
      const list = Array.isArray(r.warnings) ? r.warnings.filter(Boolean) : [];
      w.innerHTML = list.map(x => `<li>${esc(x)}</li>`).join('');
      w.hidden = !list.length;
      st.textContent = 'Fiche remplie : relis et corrige avant de publier.';
    } catch (err) { st.textContent = err.message; }
    finally { btn.disabled = false; }
  });
  const save = () => {
    const d = Object.fromEntries(new FormData(form).entries());
    if (!d.title.trim()) { const m = $('#mform-err'); m.textContent = "Indique le titre de l'annonce."; m.hidden = false; return null; }
    Object.assign(l, {
      accountId: d.accountId, status: d.status, title: d.title.trim(), description: d.description.trim(), brand: d.brand.trim(), size: d.size.trim(),
      condition: d.condition, color: d.color.trim(), material: d.material.trim(), category: d.category, price: parseNum(d.price), cost: parseNum(d.cost),
      fees: parseNum(d.fees) || 0, views: parseNum(d.views), sourceUrl: d.sourceUrl.trim(), photos: [...photos],
    });
    if (['online', 'reserved', 'sold'].includes(l.status) && !l.publishedAt) l.publishedAt = Date.now();
    if (!ST.listings.includes(l)) ST.listings.push(l);
    commit('listing', `${isNew ? 'Annonce ajoutée' : 'Annonce modifiée'} : ${l.title}`, l.accountId);
    return l;
  };
  form.addEventListener('submit', e => { e.preventDefault(); if (save()) { closeModal(); toast('Annonce enregistrée'); } });
  $('#mk-pub').addEventListener('click', () => { if (save()) { closeModal(); publishModal(l); } });
  if (!isNew) {
    $('#mk-sale').addEventListener('click', () => { if (!save()) return; closeModal(); saleForm(null, { accountId: l.accountId, title: l.title, price: l.price == null ? '' : l.price, cost: l.cost == null ? null : l.cost, fees: l.fees || 0, category: l.category, listingId: l.id, photo: (l.photos || [])[0] || null }); });
    $('#mform-del').addEventListener('click', async () => {
      const ok = await confirmModal({ title: 'Supprimer cette annonce ?', text: l.title, ok: 'Supprimer' });
      if (!ok) return;
      ST.listings = ST.listings.filter(x => x.id !== l.id);
      commit('delete', `Annonce supprimée : ${l.title}`, l.accountId);
    });
    $('#mk-dup').addEventListener('click', () => {
      closeModal();
      listingForm({ ...l, id: uid(), createdAt: Date.now(), publishedAt: null, status: 'draft', views: null, favourites: null });
    });
  }
}

/* Publication assistée : tout est prêt à copier-coller dans le formulaire Vinted. */
function publishModal(l) {
  const a = accById(l.accountId) || {};
  const domain = /^(www\.)?vinted\.[a-z.]+$/.test(a.domain || '') ? a.domain : 'www.vinted.fr';
  const rows = [['Titre', l.title], ['Description', l.description], ['Marque', l.brand], ['Taille', l.size], ['État', l.condition], ['Couleur', l.color], ['Matière', l.material], ['Prix', l.price != null ? NF2.format(l.price) : '']].filter(r => r[1]);
  const missing = [!l.photos || !l.photos.length ? 'photos' : '', !l.description ? 'description' : '', l.price == null ? 'prix' : '', !l.condition ? 'état' : ''].filter(Boolean);
  openModal(`<h2 id="modal-t">Publier sur Vinted</h2>
    <p class="sub">Compte : <b>${esc(a.name || '—')}</b>${a.handle ? ' (@' + esc(a.handle) + ')' : ''}. Vérifie que ce compte est bien connecté sur Vinted avant de publier.</p>
    ${missing.length ? `<p class="warn">Il manque : ${esc(missing.join(', '))}.</p>` : ''}
    <ol class="pub-steps">
      <li><b>Télécharge les photos</b> (dans l'ordre, la première sert de couverture).
        <div class="ph-grid small">${(l.photos || []).map((p, i) => `<a class="ph" href="${esc(p)}" download="${esc(slug(l.title))}-${i + 1}.jpg" title="Télécharger la photo ${i + 1}"><img src="${esc(p)}" alt="Photo ${i + 1}"><figcaption>${i + 1} ↓</figcaption></a>`).join('') || '<span class="muted">Aucune photo.</span>'}</div>
        ${(l.photos || []).length > 1 ? '<button class="btn" type="button" id="dl-all" style="margin-top:8px">Tout télécharger</button>' : ''}</li>
      <li><b>Ouvre le formulaire Vinted</b> : <a class="btn primary" href="https://${esc(domain)}/items/new" target="_blank" rel="noopener noreferrer">Ouvrir Vinted ↗</a></li>
      <li><b>Copie chaque champ</b> :
        <div class="copy-list">${rows.map(([k, val], i) => `<div class="copy-row"><span class="k">${esc(k)}</span><span class="v">${esc(val)}</span><button class="btn" type="button" data-copy="${i}">Copier</button></div>`).join('')}</div></li>
      <li><b>Publie sur Vinted</b>, puis marque l'annonce ici : <button class="btn primary" type="button" id="mark-pub">C'est publié</button></li>
    </ol>
    <div class="form-acts"><div><button class="btn ghost" type="button" data-close>Fermer</button></div></div>`);
  mbox.classList.add('wide');
  mbox.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => {
    const val = rows[+b.dataset.copy][1];
    navigator.clipboard.writeText(String(val)).then(() => { b.textContent = 'Copié ✓'; setTimeout(() => { b.textContent = 'Copier'; }, 1500); },
      () => { toast('Copie bloquée par le navigateur : sélectionne le texte à la main.'); });
  }));
  const dl = $('#dl-all');
  if (dl) dl.addEventListener('click', async () => {
    for (const [i, p] of (l.photos || []).entries()) {
      const a2 = document.createElement('a');
      a2.href = p; a2.download = `${slug(l.title)}-${i + 1}.jpg`;
      document.body.appendChild(a2); a2.click(); a2.remove();
      await new Promise(r => setTimeout(r, 350));
    }
  });
  $('#mark-pub').addEventListener('click', () => {
    l.status = 'online';
    l.publishedAt = l.publishedAt || Date.now();
    commit('listing', `Annonce publiée : ${l.title}`, l.accountId);
    closeModal();
    toast('Annonce marquée en ligne');
  });
}
const slug = s => String(s || 'article').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'article';

/* Recherche d'articles : calcul de marge avant d'acheter. */
function sourcingForm() {
  if (needAccount()) return;
  openModal(`<h2 id="modal-t">Sourcer un article</h2>
    <p class="sub">Colle le lien du produit chez ton fournisseur : l'outil calcule ta marge avant d'acheter.</p>
    <form class="form" id="mform" novalidate>
      <label class="full">Lien du produit<span class="row" style="flex-wrap:nowrap"><input name="url" type="url" placeholder="https://…" style="flex:1"><button class="btn" type="button" id="src-read">Lire la page</button></span><span class="hint" id="src-hint"></span></label>
      <div class="full src-prev" id="src-prev" hidden></div>
      <label class="full">Article<input name="title" required placeholder="Ex. Pantalon cargo parachute noir"></label>
      <label>Prix fournisseur (€)<input name="supplier" type="number" step="0.01" min="0"></label>
      <label>Livraison / frais d'achat (€)<input name="shipping" type="number" step="0.01" min="0" value="0"></label>
      <label>Frais de vente (studio, emballage) (€)<input name="fees" type="number" step="0.01" min="0" value="0"></label>
      <label>Prix de revente prévu (€)<input name="resale" type="number" step="0.01" min="0"><button class="link" type="button" id="src-ai" style="justify-self:start">✦ Estimer avec l'IA</button></label>
      <label>Compte<select name="accountId">${accOptions(UI.acc || ST.accounts[0].id)}</select></label>
      <label>Quantité<input name="qty" type="number" step="1" min="1" max="50" value="1"></label>
      <div class="full margin-box" id="src-calc"></div>
    </form>
    <p class="err-msg" id="mform-err" hidden></p>
    <div class="form-acts"><div><button class="btn ghost" type="button" data-close>Annuler</button><button class="btn primary" type="submit" form="mform">Ajouter à « À sourcer »</button></div></div>`);
  mbox.classList.add('wide');
  const form = $('#mform');
  let image = '';
  const calc = () => {
    const d = Object.fromEntries(new FormData(form).entries());
    const cost = (parseNum(d.supplier) || 0) + (parseNum(d.shipping) || 0);
    const resale = parseNum(d.resale), fees = parseNum(d.fees) || 0;
    if (resale == null || !cost) { $('#src-calc').innerHTML = '<span class="muted">Renseigne le prix fournisseur et le prix de revente pour voir la marge.</span>'; return; }
    const m = resale - cost - fees, pct = resale ? m / resale * 100 : 0, mult = cost ? resale / cost : 0;
    const cls = m <= 0 ? 'neg' : pct < 30 ? 'mid' : 'pos';
    $('#src-calc').innerHTML = `<div class="mg ${cls}"><b>${m >= 0 ? '+' : '−'}${esc(eur2(Math.abs(m)))}</b> par article · marge ${Math.round(pct)}${NB}% · ×${NF1.format(mult)}</div>
      <div class="muted" style="font-size:12.5px">Coût ${esc(eur2(cost))} + frais ${esc(eur2(fees))} · revente ${esc(eur2(resale))}${cls === 'mid' ? ' · marge faible : prévois les offres et réductions' : ''}${cls === 'neg' ? ' · article à perte' : ''}</div>`;
  };
  form.addEventListener('input', calc);
  calc();
  $('#src-read').addEventListener('click', async () => {
    const hint = $('#src-hint');
    const url = form.elements.url.value.trim();
    if (!/^https?:\/\//.test(url)) { hint.textContent = 'Colle une adresse qui commence par https://'; return; }
    if (!isServer()) { hint.textContent = 'La lecture de page demande le serveur local (npm start).'; return; }
    hint.textContent = 'Lecture de la page…';
    try {
      const m = await api('api/fetch-meta?url=' + encodeURIComponent(url));
      if (m.title && !form.elements.title.value) form.elements.title.value = m.title.replace(/\s*\|.*$/, '').slice(0, 100);
      if (m.price != null && !form.elements.supplier.value) form.elements.supplier.value = m.price;
      image = m.image || '';
      const prev = $('#src-prev');
      prev.hidden = !image && !m.title;
      prev.innerHTML = `${image ? `<img src="${esc(image)}" alt="" referrerpolicy="no-referrer">` : ''}<div><b>${esc(m.title || 'Sans titre')}</b><div class="muted">${m.price != null ? esc(eur2(m.price)) + (m.currency && m.currency !== 'EUR' ? ' ' + esc(m.currency) : '') : 'Prix non trouvé : saisis-le'}</div></div>`;
      hint.textContent = m.title ? 'Infos récupérées : vérifie-les.' : "Page lue, mais pas d'infos produit : saisis-les.";
      calc();
    } catch (err) { hint.textContent = err.message + '. Saisis les infos à la main.'; }
  });
  $('#src-ai').addEventListener('click', async () => {
    const b = $('#src-ai');
    const d = Object.fromEntries(new FormData(form).entries());
    if (!d.title.trim()) { $('#src-hint').textContent = "Indique d'abord le nom de l'article."; return; }
    b.disabled = true; b.textContent = 'Estimation…';
    try {
      const r = await aiRun('price', { article: d.title, cout: (parseNum(d.supplier) || 0) + (parseNum(d.shipping) || 0), etat: 'neuf', plateforme: 'Vinted France' });
      if (parseNum(r.price_suggested) != null) form.elements.resale.value = parseNum(r.price_suggested);
      $('#src-hint').textContent = `IA : ${eur2(parseNum(r.price_low) || 0)} – ${eur2(parseNum(r.price_high) || 0)}. ${r.reasoning || ''}`;
      calc();
    } catch (err) { $('#src-hint').textContent = err.message; }
    finally { b.disabled = false; b.textContent = "✦ Estimer avec l'IA"; }
  });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form).entries());
    if (!d.title.trim()) { const m = $('#mform-err'); m.textContent = "Indique le nom de l'article."; m.hidden = false; return; }
    const qty = clamp(Math.round(parseNum(d.qty) || 1), 1, 50);
    const cost = (parseNum(d.supplier) || 0) + (parseNum(d.shipping) || 0);
    for (let i = 0; i < qty; i++) {
      ST.listings.push({ id: uid(), accountId: d.accountId, title: d.title.trim(), category: guessCat(d.title), price: parseNum(d.resale), cost: cost || null, fees: parseNum(d.fees) || 0, status: 'sourcing', publishedAt: null, views: null, favourites: null, photos: [], sourceUrl: d.url.trim(), sourceImage: image, createdAt: Date.now(), source: 'sourcing' });
    }
    commit('listing', `À sourcer : ${d.title.trim()}${qty > 1 ? ' ×' + qty : ''}`, d.accountId);
    closeModal();
    toast(qty > 1 ? `${qty} articles ajoutés à « À sourcer »` : 'Article ajouté à « À sourcer »');
  });
}

/* Réglages de l'IA */
const PROVIDERS = { anthropic: 'Claude (Anthropic)', openai: 'ChatGPT (OpenAI)', gemini: 'Gemini (Google)' };
async function renderAISettings() {
  const box = $('#ai-settings');
  if (!isServer()) { box.innerHTML = '<p class="muted">L\'IA passe par le serveur local, qui garde tes clés en sécurité : lance « npm start » puis ouvre http://localhost:3000.</p>'; return; }
  let cfg;
  try { cfg = await api('api/ai/config'); } catch (err) { box.innerHTML = `<p class="warn">${esc(err.message)}</p>`; return; }
  box.innerHTML = `<form class="form" id="ai-form">
      <label class="full">IA utilisée<select name="provider">${Object.entries(PROVIDERS).map(([k, n]) => `<option value="${k}"${k === cfg.provider ? ' selected' : ''}>${esc(n)}${cfg.providers[k].hasKey ? '' : ' · clé manquante'}</option>`).join('')}</select></label>
      ${Object.entries(PROVIDERS).map(([k, n]) => { const p = cfg.providers[k]; return `
      <label>Clé ${esc(n)}<input name="key-${k}" type="password" autocomplete="off" placeholder="${p.hasKey ? (p.fromEnv ? 'depuis la variable d\'environnement' : 'enregistrée ' + esc(p.hint)) : 'colle ta clé API'}"><span class="hint">${p.hasKey && !p.fromEnv ? 'Laisse vide pour la garder, « - » pour l\'effacer' : 'Gardée sur ton ordinateur (data/config.json)'}</span></label>
      <label>Modèle ${esc(n)}<input name="model-${k}" value="${esc(p.model)}" placeholder="${esc(p.defaultModel)}"><span class="hint">Vide = ${esc(p.defaultModel)}</span></label>`; }).join('')}
      <div class="full" style="border-top:1px solid var(--line);padding-top:14px;margin-top:4px">
        <p style="font-size:12.5px;color:var(--muted);margin-bottom:10px"><b>Finder — Vrais produits</b> · Clé SerpApi pour des vrais produits avec vrais photos (Google Shopping). <a href="https://serpapi.com/" target="_blank" rel="noopener" style="color:var(--accent)">serpapi.com</a> · 100 recherches gratuites/mois.</p>
        ${(() => { const sp = cfg.providers.serpapi || {}; return `<label>Clé SerpApi — vrais produits<input name="key-serpapi" type="password" autocomplete="off" placeholder="${sp.hasKey ? 'enregistrée ' + esc(sp.hint||'') : 'colle ta clé SerpApi'}"><span class="hint">${sp.hasKey ? 'Laisse vide pour la garder, « - » pour l\'effacer' : 'Optionnel — sans clé, le Finder utilise l\'IA'}</span></label>`; })()}
        ${(() => { const pp = cfg.providers.pexels || {}; return `<label>Clé Pexels — vraies photos<input name="key-pexels" type="password" autocomplete="off" placeholder="${pp.hasKey ? 'enregistrée ' + esc(pp.hint||'') : 'colle ta clé Pexels'}"><span class="hint">${pp.hasKey ? 'Laisse vide pour la garder, « - » pour l\'effacer' : 'Optionnel — pexels.com/api gratuit, 200 req/heure'}</span></label>`; })()}
      </div>
      <div class="full row"><button class="btn primary" type="submit">Enregistrer</button><button class="btn" type="button" id="ai-test">Tester la connexion</button><span class="muted" id="ai-test-res" style="font-size:12.5px"></span></div>
    </form>`;
  const f = $('#ai-form');
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f).entries());
    const body = { provider: d.provider, keys: {}, models: {} };
    for (const k of Object.keys(PROVIDERS)) { body.keys[k] = d['key-' + k] || ''; body.models[k] = d['model-' + k] || ''; }
    body.keys.serpapi = d['key-serpapi'] || '';
    body.keys.pexels = d['key-pexels'] || '';
    try { await api('api/ai/config', { method: 'PUT', body: JSON.stringify(body) }); toast('Réglages IA enregistrés'); renderAISettings(); }
    catch (err) { toast(err.message); }
  });
  $('#ai-test').addEventListener('click', async () => {
    const out = $('#ai-test-res');
    out.textContent = 'Test en cours…';
    try { const r = await api('api/ai/run', { method: 'POST', body: JSON.stringify({ task: 'ping', input: {} }) }); out.textContent = `OK : ${PROVIDERS[r.provider]} répond (${r.model}).`; }
    catch (err) { out.textContent = err.message; }
  });
}

/* =====================================================================
   Import / export CSV et sauvegardes
   ===================================================================== */
function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/)[0] || '';
  const delim = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ''));
}
const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
function parseDate(v) {
  v = String(v || '').trim();
  let m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T](\d{1,2})[:h](\d{2}))?/);
  if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return new Date(y, +m[2] - 1, +m[1], +(m[4] || 12), +(m[5] || 0)).getTime(); }
  m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0)).getTime();
  const t = Date.parse(v);
  return isNaN(t) ? null : t;
}
function statusFromText(v) {
  const n = norm(v);
  if (!n) return 'done';
  for (const [k, s] of Object.entries(SALE_STATUS)) if (norm(s.label) === n || k === n) return k;
  return mapVintedStatus(v);
}
function importSalesCSV(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw new Error('Fichier vide ou sans ligne de données.');
  const head = rows[0].map(norm);
  const col = names => head.findIndex(h => names.includes(h));
  const ix = {
    date: col(['date', 'datedevente', 'vendule']), acc: col(['compte', 'account', 'vendeur']), title: col(['article', 'titre', 'title', 'produit', 'nom']),
    price: col(['prix', 'price', 'montant', 'prixdevente', 'ca']), cost: col(['cout', 'achat', 'cost', 'coutdachat', 'prixdachat']),
    fees: col(['frais', 'studio', 'fees']), status: col(['statut', 'status', 'etat']), cat: col(['categorie', 'category']),
  };
  if (ix.title < 0 || ix.price < 0) throw new Error('Colonnes « article » et « prix » introuvables dans la première ligne.');
  let added = 0, skipped = 0, created = 0;
  for (const r of rows.slice(1)) {
    const price = parseNum(r[ix.price]);
    const title = (r[ix.title] || '').trim();
    if (price == null || !title) { skipped++; continue; }
    const accName0 = ix.acc >= 0 ? (r[ix.acc] || '').trim() : '';
    let acc = accName0 ? ST.accounts.find(a => a.name.toLowerCase() === accName0.toLowerCase() || (a.handle && a.handle.toLowerCase() === accName0.toLowerCase())) : (UI.acc ? accById(UI.acc) : ST.accounts[0]);
    if (!acc) { acc = newAccount({ name: accName0 || 'Compte importé' }); ST.accounts.push(acc); created++; }
    const date = ix.date >= 0 ? parseDate(r[ix.date]) : Date.now();
    const cat = ix.cat >= 0 ? Object.keys(CAT).find(k => norm(CAT[k].label) === norm(r[ix.cat]) || k === norm(r[ix.cat])) : null;
    ST.sales.push({ id: uid(), accountId: acc.id, date: date || Date.now(), title, price, cost: ix.cost >= 0 ? parseNum(r[ix.cost]) : null, fees: ix.fees >= 0 ? parseNum(r[ix.fees]) || 0 : 0, status: ix.status >= 0 ? statusFromText(r[ix.status]) : 'done', category: cat || guessCat(title), source: 'csv' });
    added++;
  }
  commit('import', `Import CSV : ${plural(added, 'vente', 'ventes')}${created ? `, ${plural(created, 'compte créé', 'comptes créés')}` : ''}`);
  return { added, skipped, created };
}
function salesCSV(list) {
  const f2 = v => v == null || v === '' ? '' : NF2.format(+v).replace(/[\s  ]/g, '');
  const q = s => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
  const head = ['date', 'compte', 'article', 'prix', 'coût', 'frais', 'bénéfice', 'statut', 'catégorie'];
  const lines = list.map(s => [DT.format(new Date(+s.date)).replace(',', ''), q(accName(s.accountId)), q(s.title), f2(s.price), f2(s.cost), f2(s.fees || 0), s.status === 'cancelled' ? '' : f2(profitOf(s)), q(SALE_STATUS[s.status] ? SALE_STATUS[s.status].label : s.status), q((CAT[s.category] || CAT.autre).label)].join(';'));
  return '﻿' + [head.join(';'), ...lines].join('\r\n');
}
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* =====================================================================
   Synchro Vinted
   ===================================================================== */
// Statut texte renvoyé par Vinted → statut du tableau de bord (heuristique).
function mapVintedStatus(raw) {
  const s = String(raw || '').toLowerCase();
  if (/cancel|annul|refund|rembours|fail|expired|dispute|litige/.test(s)) return 'cancelled';
  if (/complet|finali|termin|success|done|closed|valid/.test(s)) return 'done';
  if (/deliver|livr|received|re[çc]u/.test(s)) return 'wait';
  if (/await|paid|pay|pending|new|attente|wait/.test(s)) return 'ship';
  if (/ship|sent|envoy|transit|label|bordereau/.test(s)) return 'sent';
  return 'wait';
}
function mergeSync(p) {
  if (!p || typeof p !== 'object') throw new Error('Données de synchro illisibles.');
  if (!p.user || !p.user.id) throw new Error("Profil Vinted introuvable dans les données : es-tu bien connecté sur Vinted ?");
  const vid = String(p.user.id), login = String(p.user.login || '');
  let acc = ST.accounts.find(a => a.vintedId === vid) || ST.accounts.find(a => login && ((a.handle || '').toLowerCase() === login.toLowerCase() || a.name.toLowerCase() === login.toLowerCase()));
  const isNew = !acc;
  if (!acc) { acc = newAccount({ name: login || 'Compte ' + vid, handle: login }); ST.accounts.push(acc); }
  Object.assign(acc, { vintedId: vid, handle: acc.handle || login, domain: p.domain || acc.domain, lastSync: Date.now(), lastErrors: Array.isArray(p.errors) ? p.errors.slice(0, 10) : [] });
  if (p.wallet && (p.wallet.available != null || p.wallet.pending != null)) {
    acc.wallet = { available: p.wallet.available != null ? +p.wallet.available : acc.wallet.available, pending: p.wallet.pending != null ? +p.wallet.pending : acc.wallet.pending };
  }
  const salesByExt = new Map(ST.sales.filter(s => s.accountId === acc.id && s.extId).map(s => [s.extId, s]));
  let ns = 0, us = 0;
  for (const o of Array.isArray(p.orders) ? p.orders : []) {
    const price = parseNum(o.price);
    if (!o.extId || price == null) continue;
    const status = mapVintedStatus(o.statusRaw);
    const ex = salesByExt.get(String(o.extId));
    if (ex) {
      if (!ex.statusLocked) ex.status = status;
      ex.statusRaw = o.statusRaw || ex.statusRaw;
      if (o.photo) ex.photo = o.photo;
      us++;
    } else {
      const s = { id: uid(), accountId: acc.id, extId: String(o.extId), date: +o.date || Date.now(), title: String(o.title || 'Article'), category: guessCat(o.title), price, cost: null, fees: 0, status, statusRaw: o.statusRaw || '', photo: o.photo || null, source: 'vinted' };
      const lst = ST.listings.find(l => l.accountId === acc.id && l.title === s.title && l.cost != null);
      if (lst) { s.cost = lst.cost; s.listingId = lst.id; }
      ST.sales.push(s); salesByExt.set(s.extId, s); ns++;
    }
  }
  const listByExt = new Map(ST.listings.filter(l => l.accountId === acc.id && l.extId).map(l => [l.extId, l]));
  const today = ymd(new Date());
  let nl = 0, ul = 0, gained = 0;
  for (const it of Array.isArray(p.items) ? p.items : []) {
    if (!it.extId) continue;
    const views = parseNum(it.views), favs = parseNum(it.favourites);
    const ex = listByExt.get(String(it.extId));
    if (ex) {
      if (views != null && ex.views != null && views > ex.views) gained += views - ex.views;
      Object.assign(ex, { title: it.title || ex.title, price: parseNum(it.price) ?? ex.price, status: it.status || ex.status, views: views ?? ex.views, favourites: favs ?? ex.favourites, photo: it.photo || ex.photo });
      if (!ex.publishedAt && it.publishedAt) ex.publishedAt = +it.publishedAt;
      ul++;
    } else {
      const l = { id: uid(), accountId: acc.id, extId: String(it.extId), title: String(it.title || 'Article'), category: guessCat(it.title), price: parseNum(it.price), status: it.status || 'online', publishedAt: +it.publishedAt || null, views, favourites: favs, photo: it.photo || null, cost: null, createdAt: Date.now(), source: 'vinted' };
      // les vues déjà accumulées servent de point de départ : seules les nouvelles vues sont comptées par jour
      ST.listings.push(l); listByExt.set(l.extId, l); nl++;
    }
  }
  if (gained) addViews(acc.id, today, gained);
  const parts = [`${plural(ns, 'nouvelle vente', 'nouvelles ventes')}`, `${plural(nl, 'nouvelle annonce', 'nouvelles annonces')}`];
  if (us + ul) parts.push(`${int(us + ul)} mises à jour`);
  if (gained) parts.push(`+${int(gained)} vues`);
  addLog(acc.lastErrors.length ? 'error' : 'sync', `Synchro ${acc.name}${isNew ? ' (nouveau compte)' : ''} : ${parts.join(', ')}`, acc.id);
  store.save();
  render();
  return { account: acc.name, sales: ns, listings: nl, updated: us + ul, errors: acc.lastErrors };
}
function addViews(accountId, date, views) {
  const e = ST.views.find(v => v.accountId === accountId && v.date === date);
  if (e) e.views += views; else ST.views.push({ accountId, date, views });
}

/* Script exécuté sur vinted.fr (favori). Il doit rester autonome : aucune variable extérieure.
   Il utilise la session Vinted déjà ouverte dans le navigateur ; aucun mot de passe. */
async function vintedSync(APP) {
  var host = location.hostname;
  if (!/(^|\.)vinted\.[a-z.]+$/.test(host)) { alert('Ouvre d’abord www.vinted.fr (connecté au compte à synchroniser), puis reclique sur le favori.'); return; }
  var win = APP ? window.open(APP + '#sync', 'vinted-dashboard') : null;
  var box = document.createElement('div');
  box.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;width:340px;max-width:calc(100% - 32px);background:#1c1b2a;color:#e9e8f4;font:13px/1.45 system-ui,sans-serif;padding:14px 16px;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.45);border:1px solid #34334c';
  var msg = document.createElement('div');
  box.appendChild(msg);
  document.body.appendChild(box);
  var say = function (t) { msg.textContent = 'Synchro tableau de bord : ' + t; };
  say('démarrage…');
  var meta = document.querySelector('meta[name="csrf-token"]');
  var headers = { accept: 'application/json, text/plain, */*' };
  if (meta && meta.content) headers['x-csrf-token'] = meta.content;
  var get = async function (p) {
    var r = await fetch(location.origin + p, { credentials: 'include', headers: headers });
    if (!r.ok) throw new Error(p.split('?')[0] + ' : HTTP ' + r.status);
    return r.json();
  };
  var num = function (v) { if (v == null) return null; if (typeof v === 'object') v = v.amount != null ? v.amount : (v.value != null ? v.value : v.price); var n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
  var ms = function (v) { if (v == null || v === '') return null; if (typeof v === 'number') return v < 1e12 ? v * 1000 : v; var n = Date.parse(v); return isNaN(n) ? null : n; };
  var pic = function (o) { if (!o) return null; var p = o.photo || (o.photos && o.photos[0]) || (o.item && (o.item.photo || (o.item.photos && o.item.photos[0]))); if (!p) return null; return p.url || p.full_size_url || (p.thumbnails && p.thumbnails[0] && p.thumbnails[0].url) || null; };
  var errors = [];
  var user = null;
  try { var j = await get('/api/v2/users/current'); user = j.user || j; } catch (e) { errors.push(e.message); }
  if (!user || !user.id) {
    say('impossible de lire ton profil. Vérifie que tu es connecté à Vinted, puis réessaie.');
    if (win) win.close();
    return;
  }
  var orders = [];
  for (var page = 1; page <= 80; page++) {
    say('ventes, page ' + page + '…');
    var jo;
    try { jo = await get('/api/v2/my_orders?type=sold&status=all&per_page=100&page=' + page); } catch (e) { errors.push(e.message); break; }
    var lo = jo.my_orders || jo.orders || jo.transactions || [];
    lo.forEach(function (o) {
      var it = o.item || {};
      orders.push({ extId: String(o.transaction_id != null ? o.transaction_id : (o.id != null ? o.id : it.id)), title: o.title || o.item_title || it.title || 'Article', price: num(o.price != null ? o.price : (o.total_amount != null ? o.total_amount : (o.item_price != null ? o.item_price : it.price))), date: ms(o.date || o.created_at || o.updated_at || o.status_updated_at), statusRaw: String(o.status || o.transaction_status || o.status_title || ''), photo: pic(o) });
    });
    var tp = jo.pagination && (jo.pagination.total_pages || jo.pagination.totalPages);
    if (!lo.length || (tp && page >= tp)) break;
  }
  var items = [];
  for (var pg = 1; pg <= 80; pg++) {
    say('annonces, page ' + pg + '…');
    var ji;
    try { ji = await get('/api/v2/wardrobe/' + user.id + '/items?page=' + pg + '&per_page=96&order=newest_first'); } catch (e) { errors.push(e.message); break; }
    var li = ji.items || [];
    li.forEach(function (i) {
      var hr = i.photo && i.photo.high_resolution;
      items.push({ extId: String(i.id), title: i.title || 'Article', price: num(i.price != null ? i.price : i.price_numeric), publishedAt: ms(i.created_at_ts || i.created_at || (hr && hr.timestamp)), views: i.view_count != null ? i.view_count : null, favourites: i.favourite_count != null ? i.favourite_count : null, status: (i.is_closed || i.is_sold) ? 'sold' : (i.is_reserved ? 'reserved' : ((i.is_hidden || i.is_draft) ? 'draft' : 'online')), photo: pic(i) });
    });
    var tpi = ji.pagination && (ji.pagination.total_pages || ji.pagination.totalPages);
    if (!li.length || (tpi && pg >= tpi)) break;
  }
  var wallet = null;
  var wp = ['/api/v2/wallet/balance', '/api/v2/users/' + user.id + '/balance', '/api/v2/wallets/current'];
  for (var k = 0; k < wp.length && !wallet; k++) {
    try {
      var jw = await get(wp[k]);
      var b = jw.balance || jw.wallet || jw.user_balance || jw;
      var av = num(b.available_amount != null ? b.available_amount : b.available);
      var pe = num(b.pending_amount != null ? b.pending_amount : (b.escrow_amount != null ? b.escrow_amount : b.pending));
      if (av != null || pe != null) wallet = { available: av, pending: pe };
    } catch (e) { }
  }
  if (!wallet) errors.push('porte-monnaie non lu (à saisir dans Comptes)');
  var payload = { domain: host, fetchedAt: Date.now(), user: { id: String(user.id), login: user.login || user.username || '' }, orders: orders, items: items, wallet: wallet, errors: errors };
  say(orders.length + ' ventes et ' + items.length + ' annonces lues, envoi…');
  var acked = false;
  window.addEventListener('message', function (e) {
    if (e.data && e.data.type === 'vinted-sync-ack') {
      acked = true;
      say(e.data.ok ? ('terminé pour ' + e.data.account + ' : ' + e.data.sales + ' nouvelles ventes, ' + e.data.listings + ' nouvelles annonces.' + (errors.length ? ' (Avertissements : ' + errors.length + ')' : '')) : ('erreur : ' + e.data.error));
      setTimeout(function () { box.remove(); }, 9000);
    }
  });
  var target = /^https?:/.test(APP || '') ? new URL(APP).origin : '*';
  var tries = 0;
  var showCopy = function () {
    say('la fenêtre du tableau de bord ne répond pas. Copie les données et colle-les dans Comptes > « Coller des données de synchro ».');
    var btn = document.createElement('button');
    btn.textContent = 'Copier les données';
    btn.style.cssText = 'margin-top:10px;background:#34c48b;color:#05150e;border:0;border-radius:8px;padding:7px 12px;font:600 13px system-ui;cursor:pointer';
    btn.onclick = function () {
      var txt = JSON.stringify(payload);
      navigator.clipboard.writeText(txt).then(function () { btn.textContent = 'Copié ✓'; }, function () {
        var ta = document.createElement('textarea'); ta.value = txt; ta.style.cssText = 'width:100%;height:90px;margin-top:8px'; box.appendChild(ta); ta.select();
        btn.textContent = 'Copie bloquée : sélectionne le texte';
      });
    };
    box.appendChild(btn);
  };
  var iv = setInterval(function () {
    if (acked) { clearInterval(iv); return; }
    if (++tries > 24 || !win || win.closed) { clearInterval(iv); showCopy(); return; }
    try { win.postMessage({ type: 'vinted-sync', payload: payload }, target); } catch (e) { }
  }, 500);
}
function appUrl() { return location.origin + location.pathname; }
function syncCode() {
  const src = vintedSync.toString().replace(/\n\s*/g, ' ');
  return `(${src})(${JSON.stringify(store.mode === 'server' ? appUrl() : '')})`;
}
function bookmarkletHref() { return 'javascript:' + encodeURIComponent(syncCode() + ';void 0'); }

// réception des données envoyées par le favori
const VINTED_ORIGIN = /^https:\/\/([a-z0-9-]+\.)*vinted\.[a-z.]+$/;
let READY = false;
const pendingMsgs = [];
function handleSyncMessage(e) {
  if (!VINTED_ORIGIN.test(e.origin) || !e.data || e.data.type !== 'vinted-sync') return;
  if (!READY) { pendingMsgs.push(e); return; }
  if (handleSyncMessage.seen === e.data.payload.fetchedAt) { e.source && e.source.postMessage({ type: 'vinted-sync-ack', ok: true, ...handleSyncMessage.last }, e.origin); return; }
  try {
    const res = mergeSync(e.data.payload);
    handleSyncMessage.seen = e.data.payload.fetchedAt;
    handleSyncMessage.last = { account: res.account, sales: res.sales, listings: res.listings };
    e.source && e.source.postMessage({ type: 'vinted-sync-ack', ok: true, account: res.account, sales: res.sales, listings: res.listings }, e.origin);
    toast(`Synchro ${res.account} : ${plural(res.sales, 'nouvelle vente', 'nouvelles ventes')}, ${plural(res.listings, 'nouvelle annonce', 'nouvelles annonces')}`);
  } catch (err) {
    e.source && e.source.postMessage({ type: 'vinted-sync-ack', ok: false, error: err.message }, e.origin);
    toast(err.message);
  }
}
window.addEventListener('message', handleSyncMessage);

/* =====================================================================
   Événements
   ===================================================================== */
window.addEventListener('hashchange', route);
$('#tabs').addEventListener('click', e => {
  const b = e.target.closest('.tab');
  if (!b) return;
  UI.period = b.dataset.p;
  try { localStorage.setItem('vd-period', UI.period); } catch (err) { /* ignoré */ }
  render();
});
const setAcc = id => { UI.acc = id || null; render(); };
$('#acc-sel').addEventListener('change', e => setAcc(e.target.value));
$('#board').addEventListener('click', e => { const row = e.target.closest('.brow'); if (row) setAcc(UI.acc === row.dataset.acc ? null : row.dataset.acc); });
$('#board').addEventListener('keydown', e => { const row = e.target.closest('.brow'); if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setAcc(UI.acc === row.dataset.acc ? null : row.dataset.acc); } });
$('#sort').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { UI.sort = b.dataset.k; renderBoard(); } });
$('#board-more').addEventListener('click', () => { UI.showAll = !UI.showAll; renderBoard(); });

document.addEventListener('click', e => {
  if (!e.target.closest('.vt-filter-bar')) {
    $$('.vt-panel').forEach(p => { p.hidden = true; });
    $$('[data-vt-panel]').forEach(b => b.setAttribute('aria-expanded', 'false'));
  }
  const act = e.target.closest('[data-act]');
  if (act) {
    const a = act.dataset.act;
    if (a === 'new-sale') saleForm();
    else if (a === 'new-listing') listingForm();
    else if (a === 'new-account') accountForm();
    else if (a === 'source') sourcingForm();
    else if (a === 'publish') { const l = ST.listings.find(x => x.id === act.dataset.id); if (l) publishModal(l); }
    return;
  }

  if (e.target.id === 'snipe-scan-btn' || e.target.closest('#snipe-scan-btn')) { runSnipeScan(); return; }
  if (e.target.id === 'snipe-start-btn' || e.target.closest('#snipe-start-btn')) {
    if (!!_snipeRollIv) {
      ST.snipeAutoEnabled = false; store.save(); stopSnipeAuto();
    } else {
      const hasUserQ = (ST.snipeQueries || []).filter(x => x).length > 0 || ((ST.snipeFilters || {}).brands || []).length > 0;
      _snipeAllIn = !hasUserQ;
      ST.snipeAutoEnabled = true; store.save();
      startSnipeAuto();
    }
    _syncStartBtn();
    return;
  }


  if (e.target.id === 'snipe-particular-btn') {
    ST.snipeFilters.particularOnly = !ST.snipeFilters.particularOnly;
    store.save();
    e.target.classList.toggle('active', ST.snipeFilters.particularOnly);
    return;
  }

  if (e.target.id === 'snipe-brandonly-btn') {
    ST.snipeFilters.brandOnly = !ST.snipeFilters.brandOnly;
    store.save();
    e.target.classList.toggle('active', ST.snipeFilters.brandOnly);
    return;
  }


  if (e.target.id === 'snipe-q-add-btn' || e.target.closest('#snipe-q-add-btn')) {
    const inp = $('#snipe-q-input');
    const val = (inp ? inp.value : '').trim();
    if (!val) return;
    ST.snipeQueries = ST.snipeQueries || [];
    if (!ST.snipeQueries.includes(val)) { ST.snipeQueries.push(val); store.save(); }
    if (inp) inp.value = '';
    renderSnipeQueries();
    return;
  }

  const delQ = e.target.closest('[data-snipe-del-q]');
  if (delQ) {
    const idx = +delQ.dataset.snipeDelQ;
    (ST.snipeQueries = ST.snipeQueries || []).splice(idx, 1);
    store.save();
    const hasQ = ST.snipeQueries.filter(x => x).length > 0 || ((ST.snipeFilters || {}).brands || []).length > 0;
    _snipeAllIn = !hasQ;
    renderSnipeQueries();
    if (_snipeRollIv) _snipeFreshScan();
    return;
  }

  const favBtn = e.target.closest('[data-snipe-fav]');
  if (favBtn) { snipeToggleFav(favBtn.dataset.snipeFav); return; }

  const qbBtn = e.target.closest('[data-snipe-quickbuy]');
  if (qbBtn) {
    const key = qbBtn.dataset.snipeQuickbuy;
    const item = [...UI.snipeItems, ...(ST.snipeFavorites || [])].find(i => snipeItemKey(i) === key);
    const itemUrl = item ? (item.url || key) : key;
    const urlM = itemUrl.match(/\/(\d{6,})/);
    if (!urlM) { window.open(itemUrl, '_blank'); return; }
    qbBtn.disabled = true; qbBtn.textContent = '…';
    fetch('/api/buyer/init', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ itemId: urlM[1] }) })
      .then(r => r.json())
      .then(d => {
        if (d.checkoutUrl) window.open(d.checkoutUrl, '_blank');
        else if (d.error && d.error.includes('Non connecté'))
          toast('Non connecté — configure ton compte dans Réglages → Achat rapide');
        else toast('Erreur : ' + (d.error || 'inconnu'));
      })
      .catch(err => toast('Erreur réseau : ' + err.message))
      .finally(() => { qbBtn.disabled = false; qbBtn.textContent = '⚡ Acheter'; });
    return;
  }

  const snipeTabBtn = e.target.closest('[data-snipe-tab]');
  if (snipeTabBtn) { switchSnipeTab(snipeTabBtn.dataset.snipeTab); return; }

  const speedWinBtn = e.target.closest('[data-act-speed-win]');
  if (speedWinBtn) { _actSpeedWin = Number(speedWinBtn.dataset.actSpeedWin); renderSnipeActivity(); return; }

  if (e.target.id === 'snipe-clear-feed') {
    UI.snipeItems = []; UI.snipeSeenUrls = new Set(); UI.snipeSeenTitles = new Set(); _snipeEverSeen.clear();
    _snipeDripQueue = []; _snipeFilterSig = null; clearInterval(_snipeDripIv); _snipeDripIv = null;
    const grid = $('#snipe-feed-grid');
    if (grid) grid.innerHTML = '';
    if (UI.page === 'snipe') { renderSnipeFeed(); switchSnipeTab('live'); }
    return;
  }
  if (e.target.id === 'snipe-clear-favs') {
    ST.snipeFavorites = [];
    store.save();
    if (UI.page === 'snipe') { renderSnipeFavs(); switchSnipeTab('favs'); }
    return;
  }

  // filter chips / color circles
  const sfOrder = e.target.closest('[data-sf-order]');
  if (sfOrder) {
    ST.snipeFilters = { ...(ST.snipeFilters || {}), order: sfOrder.dataset.sfOrder };
    store.save();
    if (UI.page === 'snipe') renderSnipeFilters();
    return;
  }
  const sfBrand = e.target.closest('[data-sf-brand]');
  if (sfBrand) {
    const f = ST.snipeFilters = ST.snipeFilters || {};
    f.brands = f.brands || [];
    const val = sfBrand.dataset.sfBrand;
    const idx = f.brands.findIndex(b => b.toLowerCase() === val.toLowerCase());
    if (idx >= 0) f.brands.splice(idx, 1); else f.brands.push(val);
    const hasUserQ = (ST.snipeQueries || []).filter(x => x).length > 0;
    if (!hasUserQ && f.brands.length === 0) _snipeAllIn = true;
    else if (f.brands.length > 0) _snipeAllIn = false;
    store.save();
    if (UI.page === 'snipe') { renderSnipeFilters(); renderSnipeFeed(); _snipeFreshScan(); }
    return;
  }
  const sfCountry = e.target.closest('[data-sf-country]');
  if (sfCountry) {
    const f = ST.snipeFilters = ST.snipeFilters || {};
    f.countryIds = f.countryIds || [];
    const id = Number(sfCountry.dataset.sfCountry);
    const idx = f.countryIds.indexOf(id);
    if (idx >= 0) f.countryIds.splice(idx, 1); else f.countryIds.push(id);
    store.save();
    // Le pays est filtré côté serveur (langue du titre), pas dans le deals client :
    // vider le feed pour ne pas garder les cartes d'avant le changement de pays.
    UI.snipeItems = []; UI.snipeSeenUrls = new Set(); UI.snipeSeenTitles = new Set();
    _snipeEverSeen.clear(); _snipeDripQueue = []; _snipeFilterSig = null;
    clearInterval(_snipeDripIv); _snipeDripIv = null;
    const _g = $('#snipe-feed-grid'); if (_g) _g.innerHTML = SNIPE_LOADING;
    if (UI.page === 'snipe') { renderSnipeFilters(); _snipeFreshScan(); }
    return;
  }
  const sfSize = e.target.closest('[data-sf-size]');
  if (sfSize) {
    const f = ST.snipeFilters = ST.snipeFilters || {};
    const val = sfSize.dataset.sfSize;
    f.size = f.size === val ? '' : val;
    store.save();
    if (UI.page === 'snipe') renderSnipeFilters();
    return;
  }
  const sfStatus = e.target.closest('[data-sf-status]');
  if (sfStatus) {
    const f = ST.snipeFilters = ST.snipeFilters || {};
    f.statusIds = f.statusIds || [];
    const id = Number(sfStatus.dataset.sfStatus);
    const idx = f.statusIds.indexOf(id);
    if (idx >= 0) f.statusIds.splice(idx, 1); else f.statusIds.push(id);
    store.save();
    if (UI.page === 'snipe') { renderSnipeFilters(); renderSnipeFeed(); if (_snipeRollIv) _snipeFreshScan(); }
    return;
  }
  const sfColor = e.target.closest('[data-sf-color]');
  if (sfColor) {
    const f = ST.snipeFilters = ST.snipeFilters || {};
    f.colorIds = f.colorIds || [];
    const id = Number(sfColor.dataset.sfColor);
    const idx = f.colorIds.indexOf(id);
    if (idx >= 0) f.colorIds.splice(idx, 1); else f.colorIds.push(id);
    store.save();
    if (UI.page === 'snipe') renderSnipeFilters();
    return;
  }
  if (e.target.id === 'snipe-reset-filters') {
    ST.snipeFilters = { order: 'newest_first', brands: [], size: '', statusIds: [], colorIds: [], catalogIds: [], countryIds: [], clothing: '', priceFrom: null, particularOnly: true, brandOnly: false };
    ST.snipeMaxPrice = null;
    if (!(ST.snipeQueries || []).filter(x => x).length) _snipeAllIn = true;
    store.save();
    const mp = $('#snipe-max-price');
    if (mp) mp.value = '';
    const mpP = $('#snipe-max-price-panel');
    if (mpP) mpP.value = '';
    if (UI.page === 'snipe') { renderSnipeFilters(); if (_snipeRollIv) _snipeFreshScan(); }
    return;
  }

  const vtPill = e.target.closest('[data-vt-panel]');
  if (vtPill) {
    const panelId = 'vt-panel-' + vtPill.dataset.vtPanel;
    const panel = $('#' + panelId);
    if (!panel) return;
    const wasOpen = !panel.hidden;
    $$('.vt-panel').forEach(p => { p.hidden = true; });
    $$('[data-vt-panel]').forEach(b => b.setAttribute('aria-expanded', 'false'));
    if (!wasOpen) { panel.hidden = false; vtPill.setAttribute('aria-expanded', 'true'); }
    return;
  }
  const sfCat = e.target.closest('[data-sf-cat]');
  if (sfCat) {
    const f = ST.snipeFilters = ST.snipeFilters || {};
    f.catalogIds = f.catalogIds || [];
    const id = Number(sfCat.dataset.sfCat);
    const idx = f.catalogIds.indexOf(id);
    if (idx >= 0) f.catalogIds.splice(idx, 1); else f.catalogIds.push(id);
    store.save();
    if (UI.page === 'snipe') renderSnipeFilters();
    return;
  }
  const sfClothing = e.target.closest('[data-sf-clothing]');
  if (sfClothing) {
    const f = ST.snipeFilters = ST.snipeFilters || {};
    const val = sfClothing.dataset.sfClothing;
    const _TECH_TYPES = new Set(['console','jeu vidéo','téléphone','informatique','électroménager','livre','sport']);
    const wasVal = f.clothing;
    f.clothing = wasVal === val ? '' : val;
    if (_TECH_TYPES.has(f.clothing)) {
      if (!(f.catalogIds || []).includes(139)) f.catalogIds = [...(f.catalogIds || []).filter(x => x !== 139), 139];
    } else if (_TECH_TYPES.has(wasVal)) {
      f.catalogIds = (f.catalogIds || []).filter(x => x !== 139);
    }
    store.save();
    if (UI.page === 'snipe') {
      renderSnipeFilters();
      if (_snipeRollIv) {
        UI.snipeItems = []; UI.snipeSeenUrls = new Set(); UI.snipeSeenTitles = new Set();
        _snipeDripQueue = []; clearInterval(_snipeDripIv); _snipeDripIv = null;
        const g = $('#snipe-feed-grid'); if (g) g.innerHTML = '';
        _snipeFreshScan();
      } else {
        renderSnipeFeed();
      }
    }
    return;
  }
  if (e.target.id === 'snipe-price-panel-apply') {
    const panel = $('#vt-panel-price');
    if (panel) { panel.hidden = true; }
    $$('[data-vt-panel="price"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
    if (UI.page === 'snipe') renderSnipeFilters();
    return;
  }

  const sale = e.target.closest('[data-sale]');
  if (sale && !e.target.closest('select')) { const s = ST.sales.find(x => x.id === sale.dataset.sale); if (s) saleForm(s); return; }
  const lst = e.target.closest('[data-listing]');
  if (lst && !e.target.closest('select')) { const l = ST.listings.find(x => x.id === lst.dataset.listing); if (l) listingForm(l); return; }
  const ed = e.target.closest('[data-edit-acc]');
  if (ed) { accountForm(accById(ed.dataset.editAcc)); return; }
  const del = e.target.closest('[data-del-acc]');
  if (del) { deleteAccount(del.dataset.delAcc); return; }
  const fa = e.target.closest('[data-filter-acc]');
  if (fa) { UI.acc = fa.dataset.filterAcc; location.hash = ''; route(); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'c' && !e.ctrlKey && !e.metaKey && !e.altKey && modal.hidden && !['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)) {
    e.preventDefault(); quickCalcModal(); return;
  }
  if (e.key === 'Enter') {
    if (e.target.id === 'snipe-q-input') {
      e.preventDefault();
      const val = e.target.value.trim();
      if (!val) return;
      ST.snipeQueries = ST.snipeQueries || [];
      if (!ST.snipeQueries.includes(val)) { ST.snipeQueries.push(val); store.save(); }
      e.target.value = '';
      _snipeAllIn = false;
      renderSnipeQueries();
      if (_snipeRollIv) _snipeFreshScan();
      return;
    }
    const sale = e.target.closest && e.target.closest('li[data-sale]');
    if (sale) { const s = ST.sales.find(x => x.id === sale.dataset.sale); if (s) saleForm(s); }
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.saleStatus) {
    const s = ST.sales.find(x => x.id === t.dataset.saleStatus);
    if (s) { s.status = t.value; s.statusLocked = true; commit('sale', `Statut « ${SALE_STATUS[t.value].label} » : ${s.title}`, s.accountId); }
  } else if (t.dataset.listingStatus) {
    const l = ST.listings.find(x => x.id === t.dataset.listingStatus);
    if (l) {
      l.status = t.value;
      if (['online', 'reserved', 'sold'].includes(l.status) && !l.publishedAt) l.publishedAt = Date.now();
      commit('listing', `Annonce « ${LIST_STATUS[t.value].label} » : ${l.title}`, l.accountId);
    }
  } else if (t.dataset.accStatus) {
    const a = accById(t.dataset.accStatus);
    if (a) { a.status = t.value; commit('account', `${a.name} : ${ACC_STATUS[t.value].label}`, a.id); }
  } else if (t.id === 'snipe-auto-cb') {
    if (t.checked) { ST.snipeAutoEnabled = true; store.save(); startSnipeAuto(); }
    else { ST.snipeAutoEnabled = false; store.save(); stopSnipeAuto(); }
  } else if (t.id === 'snipe-speed-sel') {
    const v = +t.value;
    if ([200, 333, 500, 1000].includes(v)) {
      ST.snipeSpeed = v; store.save();
      if (_snipeDripIv) { clearInterval(_snipeDripIv); _snipeDripIv = setInterval(_snipeDrainOne, v); }
    }
  } else if (t.id === 'snipe-max-price' || t.id === 'snipe-max-price-panel') {
    const v = parseNum(t.value);
    ST.snipeMaxPrice = isFinite(v) && v > 0 ? v : null;
    store.save();
  } else if (t.id === 'snipe-brand') {
    const q = t.value.toLowerCase();
    $$('[data-sf-brand]').forEach(c => { c.hidden = !!(q && !c.dataset.sfBrand.toLowerCase().includes(q)); });
  } else if (t.id === 'snipe-price-from') {
    const f = ST.snipeFilters = ST.snipeFilters || {};
    const v = parseNum(t.value);
    f.priceFrom = isFinite(v) && v > 0 ? v : null;
    store.save();
    if (UI.page === 'snipe') renderSnipeFilters();
  }
});
['#v-q', '#v-acc', '#v-st', '#v-per'].forEach(s => $(s).addEventListener('input', () => { UI.vLimit = 200; renderVentes(); }));
['#a-q', '#a-acc', '#a-st'].forEach(s => $(s).addEventListener('input', () => { UI.aLimit = 200; renderAnnonces(); }));
$('#v-more').addEventListener('click', () => { UI.vLimit += 300; renderVentes(); });
$('#a-more').addEventListener('click', () => { UI.aLimit += 300; renderAnnonces(); });

$('#csv-file').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try { const r = importSalesCSV(await f.text()); toast(`${plural(r.added, 'vente importée', 'ventes importées')}${r.skipped ? `, ${int(r.skipped)} lignes ignorées` : ''}`); }
  catch (err) { toast('Import impossible : ' + err.message); }
});
$('#csv-export').addEventListener('click', () => {
  const list = filteredSales();
  download(`ventes-${ymd(new Date())}.csv`, salesCSV(list), 'text/csv;charset=utf-8');
  toast(`${plural(list.length, 'vente exportée', 'ventes exportées')}`);
});
const _themeGrid = $('#theme-grid');
if (_themeGrid) _themeGrid.addEventListener('click', e => {
  const b = e.target.closest('[data-theme-set]');
  if (!b) return;
  // fondu fluide entre deux thèmes (API View Transitions, sinon bascule directe)
  const set = () => { applyTheme(b.dataset.themeSet); store.save(); }; // sauvegarde après application : le callback du fondu est asynchrone
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(set);
  else set();
});
let _regCat = (() => { try { return localStorage.getItem('vd-reg-cat') || 'apparence'; } catch { return 'apparence'; } })();
let _regShown = null;
function applyRegCat(cat) {
  _regCat = cat || 'apparence';
  try { localStorage.setItem('vd-reg-cat', _regCat); } catch { /* ignoré */ }
  $$('[data-reg-tab]').forEach(t => t.classList.toggle('active', t.dataset.regTab === _regCat));
  const changed = _regShown !== _regCat;
  let i = 0;
  $$('[data-reg-cat]').forEach(p => {
    const on = p.dataset.regCat === _regCat;
    p.classList.toggle('reg-hidden', !on);
    if (on && changed) { p.classList.remove('reg-in'); void p.offsetWidth; p.style.setProperty('--i', i++); p.classList.add('reg-in'); } // entrée en cascade, seulement au changement d'onglet
  });
  _regShown = _regCat;
  regInk(!changed);
  regSync();
}
/* soulignement animé qui glisse vers l'onglet actif */
function regInk(still) {
  const bar = $('#reg-tabs'), ink = bar && bar.querySelector('.reg-ink'), t = bar && bar.querySelector('.reg-tab.active');
  if (!ink || !t || !t.offsetWidth) { if (bar) bar.classList.remove('has-ink'); return; }
  bar.classList.toggle('ink-still', !!still || !bar.classList.contains('has-ink'));
  ink.style.width = t.offsetWidth + 'px';
  ink.style.transform = 'translateX(' + t.offsetLeft + 'px)';
  bar.classList.add('has-ink');
  if (bar.classList.contains('ink-still')) requestAnimationFrame(() => bar.classList.remove('ink-still'));
}
addEventListener('resize', () => regInk(true));
/* badges « thème / style actif » + aperçu du style de graphique */
function regSync() {
  const th = document.querySelector('[data-theme-set].active'), ch = document.querySelector('[data-chart-set].active');
  const tb = document.getElementById('reg-theme-badge'), cb = document.getElementById('reg-chart-badge'), sp = document.getElementById('reg-spark');
  if (tb) tb.textContent = th ? th.textContent.trim() : '';
  if (cb) cb.textContent = ch ? ch.textContent.trim() : '';
  if (sp && ch && sp.dataset.k !== ch.dataset.chartSet) { sp.dataset.k = ch.dataset.chartSet; sp.innerHTML = ch.querySelector('svg').outerHTML; }
}
const _regTabs = $('#reg-tabs');
if (_regTabs) _regTabs.addEventListener('click', e => {
  const b = e.target.closest('[data-reg-tab]');
  if (b) applyRegCat(b.dataset.regTab);
});
const _scrollAnim = $('#set-scroll-anim');
if (_scrollAnim) _scrollAnim.addEventListener('change', () => {
  ST.settings = ST.settings || {};
  ST.settings.scrollAnim = _scrollAnim.checked;
  store.save();
  srUpdate();
});
const _chartGrid = $('#chart-style-grid');
if (_chartGrid) _chartGrid.addEventListener('click', e => {
  const b = e.target.closest('[data-chart-set]');
  if (!b) return;
  ST.settings = ST.settings || {};
  ST.settings.chartStyle = b.dataset.chartSet;
  store.save();
  $$('[data-chart-set]').forEach(x => x.classList.toggle('active', x.dataset.chartSet === b.dataset.chartSet));
  regSync();
  render();
});
$('#settings-form').addEventListener('submit', e => {
  e.preventDefault();
  ST.settings.goal = Math.max(0, parseNum($('#set-goal').value) || 0);
  ST.settings.defaultCostPct = clamp(parseNum($('#set-cost').value) || 0, 0, 100);
  ST.settings.fraisVinted = clamp(parseNum($('#set-frais').value) || 0, 0, 30);
  ST.settings.fraisFixed = clamp(parseNum($('#set-frais-fixed').value) || 0, 0, 10);
  ST.settings.margeCible = clamp(parseNum($('#set-marge').value) || 0, 0, 100);
  if (!ST.buyer) ST.buyer = {};
  ST.buyer.accountName = ($('#set-buyer-account') || {}).value || '';
  ST.buyer.deliveryType = ($('#set-buyer-delivery') || {}).value || 'relay';
  ST.buyer.zip = ($('#set-buyer-zip') || {}).value || '';
  commit('account', 'Réglages modifiés');
  toast('Réglages enregistrés');
});

const _lss = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const _fDisplay = $('#settings-form-display');
if (_fDisplay) _fDisplay.addEventListener('submit', e => {
  e.preventDefault();
  _lss('vd-devise', $('#set-devise').value);
  _lss('vd-datefmt', $('#set-datefmt').value);
  _lss('vd-arrondi', $('#set-arrondi').checked ? '1' : '0');
  _lss('vd-period-default', $('#set-period-default').value);
  _lss('vd-listing-default-status', $('#set-listing-default-status').value);
  toast('Affichage enregistré');
});

const _fDiscord = $('#settings-form-discord');
if (_fDiscord) _fDiscord.addEventListener('submit', e => {
  e.preventDefault();
  ST.settings.discordWebhook = $('#set-discord-webhook').value.trim();
  commit('account', 'Webhook Discord enregistré');
  toast('Webhook Discord enregistré');
});
const _discordTest = $('#set-discord-test');
if (_discordTest) _discordTest.addEventListener('click', () => {
  const url = $('#set-discord-webhook').value.trim();
  if (!url) { toast('Colle d\'abord l\'URL du webhook'); return; }
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ embeds: [{ title: '✅ Connexion réussie', description: 'Ton tableau de bord Vinted est bien connecté à Discord.', color: 0x22c55e }] }) })
    .then(() => toast('Message de test envoyé dans Discord'))
    .catch(() => toast('Erreur — vérifie l\'URL du webhook'));
});

const _fNotif = $('#settings-form-notif');
if (_fNotif) _fNotif.addEventListener('submit', e => {
  e.preventDefault();
  _lss('vd-alerte-marge', $('#set-alerte-marge').checked ? '1' : '0');
  _lss('vd-alerte-min', $('#set-alerte-min').value);
  toast('Alertes enregistrées');
});

const _fSyncR = $('#settings-form-sync-remind');
if (_fSyncR) _fSyncR.addEventListener('submit', e => {
  e.preventDefault();
  _lss('vd-rappel-sync', $('#set-rappel-sync').checked ? '1' : '0');
  _lss('vd-rappel-h', $('#set-rappel-h').value);
  toast('Rappel de synchro enregistré');
});

const _fBackup = $('#settings-form-backup');
if (_fBackup) _fBackup.addEventListener('submit', e => {
  e.preventDefault();
  _lss('vd-backup-count', $('#set-backup-count').value);
  toast('Nombre de sauvegardes enregistré');
});
const _fAutomations = $('#settings-form-automations');
if (_fAutomations) _fAutomations.addEventListener('submit', e => {
  e.preventDefault();
  if (!ST.automations) ST.automations = {};
  const am = ST.automations;
  am.offer.enabled     = !!$('#auto-offer-toggle')?.checked;
  am.offer.pctBelow    = clamp(+$('#auto-offer-pct')?.value || 15, 1, 80);
  am.message.enabled   = !!$('#auto-message-toggle')?.checked;
  am.message.template  = $('#auto-message-tpl')?.value || '';
  am.favourite.enabled = !!$('#auto-favourite-toggle')?.checked;
  am.bump.enabled      = !!$('#auto-bump-toggle')?.checked;
  am.bump.intervalMin  = clamp(+$('#auto-bump-interval')?.value || 60, 15, 1440);
  am.acceptOffer.enabled  = !!$('#auto-accept-toggle')?.checked;
  am.acceptOffer.minPrice = clamp(+$('#auto-accept-min')?.value || 10, 0, 9999);
  am.sellerWatch.enabled  = !!$('#auto-seller-toggle')?.checked;
  am.sellerWatch.sellers  = ($('#auto-seller-ids')?.value || '').split(',').map(s => s.trim()).filter(Boolean);
  am.feedback.enabled     = !!$('#auto-feedback-toggle')?.checked;
  am.feedback.template    = $('#auto-feedback-tpl')?.value || '';
  store.save();
  _syncAutomationPolls();
  toast('Automatisations enregistrées');
});

const _fAutoBuy = $('#settings-form-autobuy');
if (_fAutoBuy) _fAutoBuy.addEventListener('submit', e => {
  e.preventDefault();
  if (!ST.autoBuy) ST.autoBuy = {};
  ST.autoBuy.maxPrice = clamp(parseNum($('#set-autobuy-maxprice').value) || 50, 1, 9999);
  ST.autoBuy.minProfitPct = clamp(parseNum($('#set-autobuy-minprofit').value) || 0, 0, 500);
  store.save();
  toast('Auto-achat : paramètres enregistrés');
});

const _abToggle = $('#set-autobuy-toggle');
if (_abToggle) _abToggle.addEventListener('change', e => {
  if (e.target.checked) {
    e.target.checked = false;
    _showAutoBuyModal(() => {
      if (!ST.autoBuy) ST.autoBuy = {};
      ST.autoBuy.enabled = true;
      e.target.checked = true;
      store.save();
      toast('Auto-achat activé');
    });
  } else {
    if (!ST.autoBuy) ST.autoBuy = {};
    ST.autoBuy.enabled = false;
    store.save();
    toast('Auto-achat désactivé');
  }
});

function _refreshBuyerStatus() {
  const st = $('#set-buyer-status'); if (!st) return;
  const logoutBtn = $('#set-buyer-logout-btn');
  const loginBtn = $('#set-buyer-login-btn');
  fetch('/api/buyer/status').then(r => r.json()).then(d => {
    if (d.loggedIn) {
      const mins = Math.round((d.expiresAt - Date.now()) / 60000);
      st.innerHTML = `<span style="color:var(--green)">Connecté — ${esc(d.email)}</span> <span style="color:var(--muted);font-size:11px">· token valide ~${mins} min</span>`;
      if (logoutBtn) logoutBtn.hidden = false;
      if (loginBtn) loginBtn.textContent = 'Reconnecter';
    } else {
      st.innerHTML = '<span style="color:var(--muted)">Non connecté</span>';
      if (logoutBtn) logoutBtn.hidden = true;
      if (loginBtn) loginBtn.textContent = 'Se connecter';
    }
  }).catch(() => { if (st) st.textContent = 'Serveur non disponible'; });
}

const _buyerForm = $('#settings-form-buyer');
if (_buyerForm) _buyerForm.addEventListener('submit', async e => {
  e.preventDefault();
  const email = $('#set-buyer-email').value.trim();
  const password = $('#set-buyer-password').value;
  if (!email || !password) { toast('Email et mot de passe requis'); return; }
  const btn = $('#set-buyer-login-btn');
  btn.disabled = true; btn.textContent = 'Connexion…';
  try {
    const r = await fetch('/api/buyer/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const d = await r.json();
    if (d.ok) { toast(`Connecté — ${email}`); $('#set-buyer-password').value = ''; _refreshBuyerStatus(); }
    else toast('Erreur : ' + (d.error || 'inconnu'));
  } catch (err) { toast('Erreur réseau : ' + err.message); }
  btn.disabled = false;
});

const _bml = $('#bookmarklet-link');
if (_bml) {
  const origin = location.origin;
  const code = `(function(){
var t=null;
try{var nd=document.getElementById('__NEXT_DATA__');if(nd){var d=JSON.parse(nd.textContent);t=d&&d.props&&d.props.pageProps&&(d.props.pageProps.accessToken||d.props.pageProps.access_token||(d.props.pageProps.currentUser&&d.props.pageProps.currentUser.access_token));}}catch(e){}
if(!t){try{for(var k in localStorage){if(/token|auth|session/i.test(k)){try{var v=JSON.parse(localStorage[k]);if(v&&v.access_token){t=v.access_token;break;}if(v&&v.token){t=v.token;break;}}catch(e){}}}}catch(e){}}
if(!t){try{var cm=document.cookie.match(/(?:^|;\\s*)access_token_web=([^;]+)/);if(cm)t=cm[1];}catch(e){}}
if(!t){return alert('Token introuvable. Essaie : DevTools → Application → Cookies → access_token_web → copie la valeur et colle-la dans Réglages manuellement.');}
fetch('${origin}/api/buyer/capture',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:t})}).then(r=>r.json()).then(d=>alert(d.ok?'Token envoyé ! Compte : '+d.email:'Erreur : '+d.error)).catch(()=>alert('Serveur non disponible — lance node server.js'));
})();`.replace(/\n/g,'');
  _bml.href = 'javascript:' + code;
}

const _extPath = $('#ext-path');
if (_extPath) {
  fetch('/api/ext-path').then(r => r.json()).then(d => {
    if (d.path) { _extPath.textContent = d.path; _extPath.title = 'Clique pour copier'; }
  }).catch(() => {});
  _extPath.addEventListener('click', () => {
    navigator.clipboard.writeText(_extPath.textContent).then(() => toast('Chemin copié'), () => {});
  });
}
const _extCopyBtn = $('#ext-copy-path');
if (_extCopyBtn) _extCopyBtn.addEventListener('click', () => {
  const p = ($('#ext-path') || {}).textContent || '';
  navigator.clipboard.writeText(p).then(() => toast('Chemin copié'), () => {});
});

const _logoutBtn = $('#set-buyer-logout-btn');
if (_logoutBtn) _logoutBtn.addEventListener('click', async () => {
  await fetch('/api/buyer/logout', { method: 'POST' });
  toast('Déconnecté'); _refreshBuyerStatus();
});

const _tokenBtn = $('#set-buyer-token-btn');
if (_tokenBtn) _tokenBtn.addEventListener('click', async () => {
  const tk = ($('#set-buyer-token') || {}).value || '';
  if (!tk || tk.startsWith('•')) { toast('Colle un token valide'); return; }
  _tokenBtn.disabled = true; _tokenBtn.textContent = '…';
  try {
    const r = await fetch('/api/buyer/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessToken: tk }) });
    const d = await r.json();
    if (d.ok) { $('#set-buyer-token').value = ''; toast(`Connecté — ${d.email}`); _refreshBuyerStatus(); }
    else toast('Erreur : ' + (d.error || 'inconnu'));
  } catch (err) { toast('Erreur réseau : ' + err.message); }
  _tokenBtn.disabled = false; _tokenBtn.textContent = 'Utiliser ce token';
});
$('#backup-export').addEventListener('click', () => download(`sauvegarde-vinted-${ymd(new Date())}.json`, JSON.stringify(ST, null, 1), 'application/json'));
$('#backup-file').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const data = normalize(JSON.parse(await f.text()));
    const ok = await confirmModal({ title: 'Restaurer cette sauvegarde ?', text: `Elle contient ${plural(data.accounts.length, 'compte', 'comptes')} et ${plural(data.sales.length, 'vente', 'ventes')}. Les données actuelles seront remplacées.`, ok: 'Restaurer' });
    if (!ok) return;
    ST = data;
    commit('import', 'Sauvegarde restaurée');
    toast('Sauvegarde restaurée');
  } catch (err) { toast('Fichier de sauvegarde illisible.'); }
});
$('#snipe-q-add-btn').addEventListener('click', () => {
  const inp = $('#snipe-q-input');
  const val = (inp ? inp.value : '').trim();
  if (!val) return;
  ST.snipeQueries = ST.snipeQueries || [];
  if (!ST.snipeQueries.includes(val)) { ST.snipeQueries.push(val); store.save(); }
  if (inp) inp.value = '';
  _snipeAllIn = false;
  renderSnipeQueries();
  if (_snipeRollIv) _snipeFreshScan();
});

$('#reset-all').addEventListener('click', async () => {
  const ok = await confirmModal({ title: 'Effacer toutes les données ?', text: 'Comptes, ventes, annonces, vues et journal seront supprimés. Exporte une sauvegarde avant si tu veux pouvoir revenir en arrière.', ok: 'Tout effacer', typed: 'EFFACER' });
  if (!ok) return;
  ST = EMPTY();
  UI.acc = null;
  commit('delete', 'Toutes les données ont été effacées');
  toast('Données effacées');
});
$('#copy-script').addEventListener('click', () => {
  const code = syncCode();
  navigator.clipboard.writeText(code).then(() => toast('Script copié : colle-le dans la console de vinted.fr (F12 > Console)'), () => {
    $('#paste-sync').value = code; $('#paste-sync').select(); toast('Copie bloquée : le script est dans la zone de texte');
  });
});
$('#bookmarklet').addEventListener('click', e => { e.preventDefault(); toast('Fais glisser ce bouton dans ta barre de favoris, puis clique-le depuis vinted.fr.'); });
$('#paste-import').addEventListener('click', () => {
  const txt = $('#paste-sync').value.trim();
  if (!txt) { toast('Colle d\'abord les données copiées depuis Vinted.'); return; }
  try {
    const obj = JSON.parse(txt);
    const res = mergeSync(obj.payload || obj);
    $('#paste-sync').value = '';
    toast(`Synchro ${res.account} : ${plural(res.sales, 'nouvelle vente', 'nouvelles ventes')}, ${plural(res.listings, 'nouvelle annonce', 'nouvelles annonces')}`);
  } catch (err) { toast(err instanceof SyntaxError ? 'Ce texte ne ressemble pas à des données de synchro.' : err.message); }
});

const _openCalc = $('#open-calc');
if (_openCalc) _openCalc.addEventListener('click', () => quickCalcModal());

const ro = new ResizeObserver(entries => {
  for (const en of entries) {
    const el = en.target;
    const w = Math.round(en.contentRect.width);
    if (el._spec && w > 0 && Math.abs(w - el._w) > 1) renderChart(el, el._spec);
  }
});
$$('.chart').forEach(el => ro.observe(el));
setInterval(() => { if (UI.page === 'dashboard' && modal.hidden) renderJournal(); }, 60000);

/* ---------- hover guard feed ---------- */
document.addEventListener('mouseover', e => {
  if (e.target.closest('#snipe-feed-grid')) _snipeFeedHovered = true;
});
document.addEventListener('mouseout', e => {
  if (e.target.closest('#snipe-feed-grid') && !e.relatedTarget?.closest('#snipe-feed-grid')) _snipeFeedHovered = false;
});
window.addEventListener('focus', () => { _snipeFeedHovered = false; });
document.addEventListener('visibilitychange', () => { if (!document.hidden) _snipeFeedHovered = false; });

/* ---------- démarrage ---------- */
(async () => {
  setSave('Chargement…');
  ST = normalize(await store.load());
  setSave(store.mode === 'server' ? 'Connecté au serveur local' : 'Mode navigateur');
  applyTheme(currentTheme());
  READY = true;
  route();
  while (pendingMsgs.length) handleSyncMessage(pendingMsgs.shift());
  _syncAutomationPolls();
  if (ST.snipeAutoEnabled && isServer()) {
    const hasQ = (ST.snipeQueries || []).filter(x => x).length > 0 || ((ST.snipeFilters || {}).brands || []).length > 0;
    _snipeAllIn = !hasQ;
    startSnipeAuto();
    _syncStartBtn();
  }
  window.__dashboard = { get state() { return ST; }, mergeSync, importSalesCSV, store, syncCode };

  document.querySelectorAll('.tog-track').forEach(track => {
    track.addEventListener('click', e => {
      e.stopPropagation();
      const inp = track.closest('.tog')?.querySelector('.tog-inp');
      if (inp) { inp.checked = !inp.checked; inp.dispatchEvent(new Event('change', { bubbles: true })); }
    });
  });
})();
})();
