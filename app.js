'use strict';

/* =========================================================
   Parle – مساعد الترجمة الفورية
   عربي (مصري) ⇄ فرنسي احترافي.

   المرحلة الحالية: الواجهة + محرك الترجمة النصية.
   الصوت اللايف (gpt-realtime-translate) مش مفعّل: محتاج مفتاح
   OpenAI مدفوع وموافقة صاحب الحساب. مفيش أي حاجة هنا بتدّعي
   إنها لايف وهي مش لايف.
   ========================================================= */

const BUILD = 'v1.0.3';
const BUILD_DATE = '2026-12-23';
const PROXY = 'https://script.google.com/macros/s/AKfycbwhAVrpC5hGrrKgtbGhG7oSsQjY8jIibtGP6VZTBenHXDrKT4lQQKIE8FOrpdyVI0Lz3w/exec';

const LANGS = {
  ar: { code: 'ar-EG', label: 'عربي', other: 'fr', name: 'العربية' },
  fr: { code: 'fr-FR', label: 'فرنسي', other: 'ar', name: 'Français' }
};

const STORE = {
  settings: 'parle.settings.v1',
  turns: 'parle.turns.v1',
  phrases: 'parle.phrases.v1'
};

const DEFAULTS = { mode: 'ar', rate: 1, autoSpeak: false, glossary: true, serverVoice: false };

const state = {
  mode: 'ar',
  settings: { ...DEFAULTS },
  turns: [],
  current: null,
  busy: false,
  speak: null,
  voices: [],
  lastProvider: '',
  lastMs: 0
};

/* ---------------- small helpers ---------------- */
const $ = (id) => document.getElementById(id);
const now = () => Date.now();

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let bannerTimer = null;
function banner(message, kind) {
  const el = $('banner');
  if (!message) { el.hidden = true; el.textContent = ''; return; }
  el.textContent = message;
  el.className = 'banner' + (kind === 'info' ? ' info' : '');
  el.hidden = false;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => { el.hidden = true; }, kind === 'info' ? 4200 : 9000);
}

function store(key, value) {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(key) || 'null');
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* ignore */ }
  return null;
}

/* Arabic-Indic and Persian digits to ASCII. */
function toAsciiDigits(text) {
  return String(text || '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

function normaliseKey(text) {
  return toAsciiDigits(String(text || ''))
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\s\p{P}\p{S}]+/gu, ' ')
    .trim();
}

/* =========================================================
   1. قواعد الأسلوب والقاموس العقاري
   ========================================================= */

/* Egyptian dialect into clear MSA before the model sees it, so the model
   translates the meaning and not a literal word. Light touch: only words
   whose MSA form is unambiguous. */
const DIALECT = [
  [/النهاردة|النهارده/g, 'اليوم'],
  [/بكرة|بكره/g, 'غداً'],
  [/عايزة|عاوزة/g, 'أريد'],
  [/عايز|عاوز/g, 'أريد'],
  [/محتاجة|محتاجه/g, 'أحتاج'],
  [/محتاج/g, 'أحتاج'],
  [/دلوقتي|دلوقت/g, 'الآن'],
  [/إيه|ايه/g, 'ماذا'],
  [/فين/g, 'أين'],
  [/إزاي|ازاي/g, 'كيف'],
  [/ليه/g, 'لماذا'],
  [/عربون/g, 'تأمين'],
  [/مقدم/g, 'دفعة مقدمة'],
  [/الأسبوع الجاي|الأسبوع الجايي/g, 'الأسبوع القادم'],
  [/الشهر الجاي/g, 'الشهر القادم']
];

const SALES_PHRASES = [
  ['عايز أشوف الشقة', 'أرغب في زيارة الشقة'],
  ['عاوز أشوف الشقة', 'أرغب في زيارة الشقة'],
  ['عايز أشوف', 'أرغب في زيارة'],
  ['عاوز أشوف', 'أرغب في زيارة'],
  ['عايز أستأجر', 'أرغب في استئجار'],
  ['عاوز أستأجر', 'أرغب في استئجار'],
  ['عايز أعرف', 'أرغب في معرفة'],
  ['عاوز أعرف', 'أرغب في معرفة'],
  ['ممكن أعرف', 'هل يمكنني معرفة'],
  ['ممكن نتكلم', 'هل يمكننا التحدث'],
  ['ممكن نعمل معاينة', 'هل يمكننا ترتيب زيارة'],
  ['الشقة فين', 'أين تقع الشقة'],
  ['فين الشقة', 'أين تقع الشقة'],
  ['الشقة بكام', 'ما هو سعر الشقة'],
  ['بكام الشقة', 'ما هو سعر الشقة'],
  ['الإيجار كام', 'ما هو مبلغ الإيجار'],
  ['المقدم كام', 'ما هو مبلغ الدفعة المقدمة'],
  ['السعر كام', 'ما هو السعر'],
  ['الدفعة الأولى', 'الدفعة الأولى']
];

const PLACE_NAMES = [
  [/بوينت\s*(إي|أي|اي|E)/g, 'Point E'],
  [/ألمادي(ز)?|المادي(ز)?/g, 'Almadies'],
  [/أوكام|واكام/g, 'Ouakam'],
  [/نغور/g, 'Ngor'],
  [/يوف/g, 'Yoff'],
  [/ميرمو/g, 'Mermoz'],
  [/ساكري\s*كور|ساكري\s*كير/g, 'Sacré-Cœur'],
  [/كور\s*جورجي/g, 'Keur Gorgui'],
  [/ماميل/g, 'Mamelles'],
  [/البلاتو|بلاتو/g, 'Plateau'],
  [/داكار/g, 'Dakar'],
  [/السنغال|سينغال/g, 'Sénégal']
];

/* French register: vouvoiement first, then business wording. */
const TU_TO_VOUS = [
  [/\btu es\b/gi, 'vous êtes'],
  [/\btu as\b/gi, 'vous avez'],
  [/\btu veux\b/gi, 'vous souhaitez'],
  [/\btu peux\b/gi, 'vous pouvez'],
  [/\btu vas\b/gi, 'vous allez'],
  [/\btu fais\b/gi, 'vous faites'],
  [/\btu sais\b/gi, 'vous savez'],
  [/\btu viens\b/gi, 'vous venez'],
  [/\btu dois\b/gi, 'vous devez'],
  [/\btu cherches\b/gi, 'vous cherchez'],
  [/\btu souhaites\b/gi, 'vous souhaitez'],
  [/\btu aimes\b/gi, 'vous aimez'],
  [/\btu habites\b/gi, 'vous habitez'],
  [/\btu travailles\b/gi, 'vous travaillez'],
  [/\btu parles\b/gi, 'vous parlez'],
  [/\btu\b/gi, 'vous'],
  [/\bton\b/gi, 'votre'],
  [/\bta\b/gi, 'votre'],
  [/\btes\b/gi, 'vos'],
  [/\btoi\b/gi, 'vous'],
  [/\bte\b/gi, 'vous']
];

const REGISTER = [
  [/\bje veux\b/gi, 'je souhaiterais'],
  [/\bje voudrais\b/gi, 'je souhaiterais'],
  [/\bj'aimerais\b/gi, 'je souhaiterais'],
  [/\bc'est combien\b/gi, 'quel est le montant'],
  [/\bcombien ça coûte\b/gi, 'quel est le montant'],
  [/\bsalut\b/gi, 'bonjour'],
  [/\bça\b/gi, 'cela'],
  [/\bou pas\b/gi, 'ou non']
];

/* Real-estate terminology for Senegal. The "when" guard means a rule only
   fires when the Arabic source is actually about property. */
const PROPERTY = /شقة|شقّة|عقار|إيجار|ايجار|عمارة|شاليه|فيلا|أرض|متر|دور|طابق|معاين|زيار|بيع|شرا|سعر|ثمن|دفع|مقدم|تسليم|عقد|موثق|شهر|سنة/;

const FRENCH_TERMS = [
  { find: /\bapplication\b/gi, replace: 'appartement', when: PROPERTY },
  { find: /\bcandidature\b/gi, replace: 'appartement', when: PROPERTY },
  { find: /\binspections?\b/gi, replace: 'visite', when: PROPERTY },
  { find: /\bavant-premi[eè]res?\b/gi, replace: 'visite', when: PROPERTY },
  { find: /\baperçus?\b/gi, replace: 'visite', when: PROPERTY },
  { find: /\bprix par mois\b/gi, replace: 'loyer mensuel' },
  { find: /\bprix mensuel\b/gi, replace: 'loyer mensuel' },
  { find: /\bdépôts? de garantie\b/gi, replace: 'caution' },
  { find: /\bchambres? à coucher\b/gi, replace: 'chambre' },
  { find: /\bun visite\b/gi, replace: 'une visite' },
  { find: /\bdes visite\b/gi, replace: 'des visites' },
  { find: /\bcette superficie\b/gi, replace: 'la superficie' },
  { find: /\bfrancs?\s+(FCFA|CFA)\b/gi, replace: 'FCFA' },
  { find: /\bpremi[èe]re mensualit[ée]\b/gi, replace: 'premier versement' },
  { find: /\bmensualit[ée] initiale\b/gi, replace: 'premier versement' },
  { find: /\bpremier paiement\b/gi, replace: 'premier versement' },
  { find: /\bcette appartement\b/gi, replace: 'cet appartement' },
  { find: /\bce appartement\b/gi, replace: 'cet appartement' },
  { find: /\bcette immeuble\b/gi, replace: 'cet immeuble' },
  { find: /\ble appartement\b/gi, replace: "l'appartement" },
  { find: /\bde le\b/gi, replace: 'du' },
  { find: /\bde les\b/gi, replace: 'des' },
  { find: /\bà le\b/gi, replace: 'au' },
  { find: /\bm2\b/g, replace: 'm²' },
  { find: /\bmètres? carrés?\b/gi, replace: 'm²' },
  { find: /\bfcfa\b/gi, replace: 'FCFA' },
  { find: /\bcfa\b/gi, replace: 'FCFA' }
];

const FRENCH_FIXES = [
  [/\bplus mieux\b/gi, 'mieux'],
  [/\bvous pouvez vous\b/gi, 'vous pouvez'],
  [/\bnous pouvons nous\b/gi, 'nous pouvons'],
  [/\bje peux je\b/gi, 'je peux'],
  [/\bde mieux adapté\b/gi, 'la plus adaptée'],
  [/\bEst-ce que c'est\b/g, 'Est-ce'],
  [/\best-ce que c'est\b/g, 'est-ce'],
  [/\bvoici la traduction\s*:?\s*/gi, ''],
  [/\bvoici\b\s*:?\s*/gi, '']
];

const AR_EGYPTIAN = [
  [/\bأريد\b/g, 'عايز'],
  [/\bأحتاج\b/g, 'محتاج'],
  [/\bالآن\b/g, 'دلوقتي'],
  [/\bماذا\b/g, 'إيه'],
  [/\bأين\b/g, 'فين'],
  [/\bكيف\b/g, 'إزاي'],
  [/\bلماذا\b/g, 'ليه'],
  [/\bغداً\b|\bغدا\b/g, 'بكرة'],
  [/\bهذا\b/g, 'ده'],
  [/\bهذه\b/g, 'دي'],
  [/\bليس\b/g, 'مش'],
  [/\bليست\b/g, 'مش'],
  [/\bجيد\b|\bحسناً\b|\bحسنا\b/g, 'تمام'],
  [/\bسوف\b/g, 'هـ'],
  [/\bلكن\b/g, 'بس'],
  [/\bأيضاً\b/g, 'كمان']
];

function applyRules(text, rules) {
  let out = text;
  rules.forEach(([find, replace]) => { out = out.replace(find, replace); });
  return out;
}

function prepareArabic(text) {
  let out = text;
  SALES_PHRASES.forEach(([from, to]) => {
    const pattern = new RegExp('(^|[\\s،.؟!])' + from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=[\\s،.؟!]|$)', 'g');
    out = out.replace(pattern, (m, before) => before + to);
  });
  out = applyRules(out, DIALECT);
  PLACE_NAMES.forEach(([find, name]) => { out = out.replace(find, name); });
  return out;
}

function polishFrench(text, source) {
  if (!text) return text;
  let out = String(text).trim();
  out = out.replace(/(\d)['’](\d{3})(?!\d)/g, '$1 $2');
  out = applyRules(out, TU_TO_VOUS);
  out = applyRules(out, REGISTER);
  out = applyRules(out, FRENCH_FIXES);
  FRENCH_TERMS.forEach((rule) => {
    if (rule.when && !rule.when.test(source || '')) return;
    out = out.replace(rule.find, rule.replace);
  });
  out = out.replace(/(^|[.!?]\s+)je souhaiterais/g, (m, p) => p + 'Je souhaiterais');
  out = out.replace(/\s{2,}/g, ' ').replace(/\s+([.,;!?])/g, '$1').trim();
  return out;
}

function polishArabic(text) {
  if (!text) return text;
  let out = String(text).trim();
  out = applyRules(out, AR_EGYPTIAN);
  out = out.replace(/\s{2,}/g, ' ').replace(/\s+([.,;!?،؟])/g, '$1').trim();
  return out;
}

/* =========================================================
   2. حارس الأرقام: رقم في الأصل لازم يظهر في الترجمة
   ========================================================= */

const AR_MULT = [
  { re: /(ألف|الف|آلاف|الاف)/, mult: 1000 },
  { re: /(مليون|ملايين|مليوناً)/, mult: 1e6 },
  { re: /(مليار|مليارات)/, mult: 1e9 }
];
const FR_MULT = [
  { re: /(mille|milliers?)/i, mult: 1000 },
  { re: /(millions?)/i, mult: 1e6 },
  { re: /(milliards?)/i, mult: 1e9 }
];

function numbersIn(text, lang) {
  const src = toAsciiDigits(text);
  const mults = lang === 'ar' ? AR_MULT : FR_MULT;
  const values = [];
  const re = /(\d[\d\s.,\u00A0]*)\s*([^\s\d]{0,14})/g;
  let match;
  while ((match = re.exec(src)) !== null) {
    const raw = match[1].replace(/[\s\u00A0]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(/,/g, '.');
    const value = parseFloat(raw);
    if (!isFinite(value)) continue;
    let total = value;
    const tail = match[2] || '';
    for (const m of mults) {
      if (m.re.test(tail)) { total = value * m.mult; break; }
    }
    values.push({ value, total });
  }
  return values;
}

/* French number to words, 0 .. 999 999 999, enough for prices and surfaces. */
const UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix',
  'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'];

function under100(n) {
  if (n < 20) return UNITS[n];
  const t = Math.floor(n / 10);
  const u = n % 10;
  if (t === 7 || t === 9) {
    const base = t === 7 ? 'soixante' : 'quatre-vingt';
    const rest = 10 + u;
    return base + '-' + UNITS[rest];
  }
  if (u === 0) return TENS[t];
  if (u === 1 && (t === 2 || t === 3 || t === 4 || t === 5 || t === 6)) return TENS[t] + '-et-un';
  return TENS[t] + '-' + UNITS[u];
}

function under1000(n) {
  if (n < 100) return under100(n);
  const h = Math.floor(n / 100);
  const rest = n % 100;
  const head = h === 1 ? 'cent' : UNITS[h] + ' cent';
  return rest ? head + ' ' + under100(rest) : head;
}

function frWords(n) {
  n = Math.round(n);
  if (n === 0) return 'zéro';
  if (n < 0) return 'moins ' + frWords(-n);
  const parts = [];
  const millions = Math.floor(n / 1e6);
  const thousands = Math.floor((n % 1e6) / 1000);
  const rest = n % 1000;
  if (millions) parts.push(millions === 1 ? 'un million' : under1000(millions) + ' millions');
  if (thousands) parts.push(thousands === 1 ? 'mille' : under1000(thousands) + ' mille');
  if (rest) parts.push(under1000(rest));
  return parts.join(' ');
}

function normaliseWords(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u2019']/g, ' ')
    .replace(/[^a-zàâäéèêëîïôöùûüç0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* Which numbers from the source are missing from the translation. */
function missingNumbers(source, target, toLang) {
  const nums = numbersIn(source, toLang === 'fr' ? 'ar' : 'fr');
  if (!nums.length) return [];
  const targetDigits = toAsciiDigits(target).replace(/[\s\u00A0.,]/g, '');
  const targetWords = normaliseWords(target);
  const missing = [];
  const seen = new Set();
  nums.forEach(({ value, total }) => {
    const candidates = [value, total].filter((v, i, arr) => arr.indexOf(v) === i && v >= 10);
    const found = candidates.some((v) => {
      const digits = String(Math.round(v));
      if (targetDigits.indexOf(digits) !== -1) return true;
      if (toLang === 'fr') {
        const words = normaliseWords(frWords(v));
        if (words && targetWords.indexOf(words) !== -1) return true;
        /* "quatre cent cinquante mille" may appear without the final figure */
        const head = words.split(' ').slice(0, 3).join(' ');
        if (head.length > 6 && targetWords.indexOf(head) !== -1) return true;
      }
      return false;
    });
    if (!found && !seen.has(total)) {
      seen.add(total);
      missing.push(total);
    }
  });
  return missing;
}

/* =========================================================
   3. محرك الترجمة النصية
   ========================================================= */

const phraseCache = new Map();
const pending = new Map();
let queue = Promise.resolve();

function loadCache() {
  const saved = store(STORE.phrases);
  if (!saved) return;
  Object.keys(saved).slice(-400).forEach((key) => phraseCache.set(key, saved[key]));
}
function saveCache() {
  const out = {};
  [...phraseCache.entries()].slice(-400).forEach(([key, value]) => { out[key] = value; });
  store(STORE.phrases, out);
}
function phraseKey(text, from, to) {
  return from + '>' + to + '|' + normaliseKey(text);
}

function withTimeout(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

/* The model engine: a server-side proxy that holds the key, never this page. */
async function proxyTranslate(text, from, to, context) {
  const request = withTimeout(14000);
  try {
    const response = await fetch(PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ text, from, to, mode: 'translate', context: context || [] }),
      signal: request.signal
    });
    if (!response.ok) throw new Error('http ' + response.status);
    const data = await response.json();
    if (data && data.error) throw new Error(String(data.error));
    const out = String((data && (data.text || data.translation)) || '').trim();
    if (!out) throw new Error('empty');
    return { text: out, provider: 'model', model: String(data.model || '') };
  } finally {
    request.done();
  }
}

function flattenSegments(data) {
  if (typeof data === 'string') return data;
  if (Array.isArray(data)) {
    if (data.every((item) => typeof item === 'string')) return data.join(' ');
    return data.map(flattenSegments).filter(Boolean).join(' ');
  }
  return '';
}

async function machineClients5(text, from, to) {
  const request = withTimeout(8000);
  try {
    const url = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=' + from + '&tl=' + to + '&q=' + encodeURIComponent(text);
    const response = await fetch(url, { signal: request.signal, mode: 'cors' });
    if (!response.ok) throw new Error('http ' + response.status);
    const out = flattenSegments(await response.json()).trim();
    if (!out) throw new Error('empty');
    return out;
  } finally { request.done(); }
}

async function machineGtx(text, from, to) {
  const request = withTimeout(8000);
  try {
    const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=' + from + '&tl=' + to + '&dt=t&q=' + encodeURIComponent(text);
    const response = await fetch(url, { signal: request.signal, mode: 'cors' });
    if (!response.ok) throw new Error('http ' + response.status);
    const data = await response.json();
    if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error('shape');
    const out = data[0].map((seg) => (Array.isArray(seg) ? seg[0] : '')).filter(Boolean).join('').trim();
    if (!out) throw new Error('empty');
    return out;
  } finally { request.done(); }
}

function serialise(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

async function translateRaw(text, from, to, context) {
  const key = phraseKey(text, from, to);
  if (phraseCache.has(key)) return { ...phraseCache.get(key), cached: true };
  if (pending.has(key)) return pending.get(key);
  const task = serialise(async () => {
    let result = null;
    try {
      result = await proxyTranslate(text, from, to, context);
    } catch (err) {
      result = null;
    }
    if (!result) {
      const chain = [machineClients5, machineGtx];
      for (const fn of chain) {
        try {
          const out = await fn(text, from, to);
          result = { text: out, provider: 'machine' };
          break;
        } catch (err) { /* try the next one */ }
      }
    }
    if (!result) throw new Error('engine');
    phraseCache.set(key, { text: result.text, provider: result.provider, model: result.model || '' });
    saveCache();
    return result;
  });
  pending.set(key, task);
  try { return await task; } finally { pending.delete(key); }
}

/* =========================================================
   4. الحالة والواجهة
   ========================================================= */

function setMode(mode) {
  state.mode = mode === 'fr' ? 'fr' : 'ar';
  state.settings.mode = state.mode;
  store(STORE.settings, state.settings);
  document.querySelectorAll('.mode').forEach((btn) => {
    const on = btn.dataset.mode === state.mode;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const input = $('input');
  if (state.mode === 'ar') {
    input.placeholder = 'مثال: الشقة مساحتها ١٢٠ متر، الدور الثالث، والدفعة الأولى ٤٥٠ ألف فرنك';
    input.dir = 'rtl';
  } else {
    input.placeholder = 'Exemple : Le prix est de 45 millions FCFA, payable en trois versements.';
    input.dir = 'ltr';
  }
  renderReplies(null);
  updateMicNote();
}

function updateMicNote() {
  const note = $('micNote');
  note.textContent = 'الصوت اللايف محتاج مفتاح OpenAI مدفوع (حوالي ٢٠ فرنك للدقيقة). لحد ما توافق، Parle بيترجم بالكتابة.';
}

function setText(id, value, emptyText) {
  const el = $(id);
  const has = !!String(value || '').trim();
  el.textContent = has ? value : emptyText;
  el.classList.toggle('empty', !has);
  el.setAttribute('dir', id === 'dstText' && state.current && state.current.to === 'fr' ? 'ltr' : 'auto');
}

function renderChips(chips) {
  const box = $('chips');
  box.innerHTML = '';
  (chips || []).forEach((chip) => {
    const span = document.createElement('span');
    span.className = 'chip' + (chip.warn ? ' warn' : chip.quiet ? ' quiet' : '');
    span.textContent = chip.label;
    box.appendChild(span);
  });
}

function showTurn(turn) {
  state.current = turn;
  if (!turn) {
    setText('srcText', '', 'لسه مفيش كلام');
    setText('dstText', '', 'هتظهر هنا أول ما تترجم');
    renderChips([]);
    ['btnCopySrc', 'btnCopyDst', 'btnPlay', 'btnSpeakSrc'].forEach((id) => { $(id).disabled = true; });
    return;
  }
  const fromName = LANGS[turn.from].label;
  setText('srcText', turn.src, 'لسه مفيش كلام');
  setText('dstText', turn.dst, 'هتظهر هنا أول ما تترجم');
  $('srcText').setAttribute('dir', turn.from === 'fr' ? 'ltr' : 'rtl');
  $('dstText').setAttribute('dir', turn.to === 'fr' ? 'ltr' : 'rtl');
  ['btnCopySrc', 'btnCopyDst', 'btnPlay', 'btnSpeakSrc'].forEach((id) => { $(id).disabled = false; });
  const chips = [];
  if (turn.provider === 'machine') chips.push({ label: 'ترجمة آلية بدون ضبط الأسلوب', warn: true });
  if (turn.numbers && turn.numbers.length) {
    chips.push({ label: 'الأرقام: ' + turn.numbers.map((v) => v.toLocaleString('en-US')).join(' · '), quiet: true });
  }
  if (turn.to === 'fr') chips.push({ label: 'صيغة رسمية (vous)', quiet: false });
  if (turn.missing && turn.missing.length) chips.push({ label: 'راجع الأرقام', warn: true });
  else if (turn.checked) chips.push({ label: 'الأرقام سليمة' });
  if (turn.ms) chips.push({ label: (turn.ms / 1000).toFixed(1).replace('.', '٫') + ' ث', quiet: true });
  if (turn.cached) chips.push({ label: 'من الكاش', quiet: true });
  renderChips(chips);
  $('voiceNote').textContent = 'الصوت: صوت الجهاز (' + LANGS[turn.to].name + ')';
}

function renderTurns() {
  const box = $('turns');
  box.innerHTML = '';
  $('turnsEmpty').hidden = state.turns.length > 0;
  state.turns.slice().reverse().forEach((turn) => {
    const div = document.createElement('div');
    div.className = 'turn-item';
    div.innerHTML =
      '<div class="row"><span class="who">' + esc(LANGS[turn.from].label) + '</span>' +
      '<p dir="' + (turn.from === 'fr' ? 'ltr' : 'rtl') + '">' + esc(turn.src) + '</p></div>' +
      '<div class="row"><span class="who fr">' + esc(LANGS[turn.to].label) + '</span>' +
      '<p class="out" dir="' + (turn.to === 'fr' ? 'ltr' : 'rtl') + '">' + esc(turn.dst) + '</p></div>' +
      '<p class="t">' + esc(new Date(turn.at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })) + '</p>';
    box.appendChild(div);
  });
}

function saveTurns() {
  store(STORE.turns, state.turns.slice(-40));
}

/* =========================================================
   5. الترجمة
   ========================================================= */

async function doTranslate() {
  if (state.busy) return;
  const input = $('input');
  const raw = input.value.trim();
  if (!raw) { banner('اكتب حاجة الأول أو استنى الصوت اللايف.'); input.focus(); return; }

  const from = state.mode;
  const to = LANGS[from].other;
  const prepared = from === 'ar' && state.settings.glossary ? prepareArabic(raw) : raw;

  state.busy = true;
  const button = $('btnTranslate');
  button.disabled = true;
  const started = performance.now();
  let ticker = setInterval(() => {
    button.textContent = 'بيترجم… ' + ((performance.now() - started) / 1000).toFixed(1) + ' ث';
  }, 200);
  button.textContent = 'بيترجم…';

  const context = state.turns.slice(-2).map((t) => ({ src: t.src, dst: t.dst }));

  try {
    const result = await translateRaw(prepared, from, to, context);
    let dst = result.text;
    if (to === 'fr') dst = polishFrench(dst, raw);
    else dst = polishArabic(dst);

    const missing = missingNumbers(raw, dst, to);
    const numbers = numbersIn(raw, from).map((n) => n.total).filter((v, i, arr) => v >= 10 && arr.indexOf(v) === i);
    const ms = Math.round(performance.now() - started);
    const turn = {
      id: 't' + now(),
      at: now(),
      from, to,
      src: raw,
      prepared,
      dst,
      provider: result.provider,
      model: result.model || '',
      cached: !!result.cached,
      missing,
      numbers,
      checked: true,
      ms
    };
    state.turns.push(turn);
    saveTurns();
    showTurn(turn);
    renderTurns();
    renderReplies(to === 'ar' ? turn : null);
    $('voiceNote').textContent = 'الصوت: صوت الجهاز (' + LANGS[to].name + ')';
    if (state.settings.autoSpeak) speak(turn.dst, to);
    if (missing.length) banner('اتحوّل، بس راجع الأرقام: ' + missing.map((v) => v.toLocaleString('en-US')).join(' · '));
    else banner('');
    input.value = '';
  } catch (err) {
    banner('الترجمة مش راضية تشتغل دلوقتي. جرّب تاني بعد شوية.');
  } finally {
    clearInterval(ticker);
    state.busy = false;
    button.disabled = false;
    button.textContent = 'ترجم';
  }
}

/* =========================================================
   6. الصوت (صوت الجهاز)
   ========================================================= */

function loadVoices() {
  if (!('speechSynthesis' in window)) return;
  state.voices = window.speechSynthesis.getVoices() || [];
}
if ('speechSynthesis' in window) {
  loadVoices();
  window.speechSynthesis.onvoiceschanged = loadVoices;
}

function pickVoice(code) {
  const prefix = code.split('-')[0];
  const voices = state.voices.length ? state.voices : (window.speechSynthesis ? window.speechSynthesis.getVoices() : []);
  const exact = voices.filter((v) => v.lang && v.lang.toLowerCase() === code.toLowerCase());
  const family = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith(prefix));
  const pool = exact.length ? exact : family;
  if (!pool.length) return null;
  const google = pool.find((v) => /google/i.test(v.name));
  return google || pool[0];
}

function speak(text, lang) {
  if (!text) return;
  if (!('speechSynthesis' in window)) { banner('الجهاز ده مش بيدعم النطق.'); return; }
  try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
  const utter = new SpeechSynthesisUtterance(text);
  const voice = pickVoice(LANGS[lang].code);
  if (voice) utter.voice = voice;
  utter.lang = LANGS[lang].code;
  utter.rate = state.settings.rate;
  utter.pitch = 1;
  utter.onerror = () => { banner('الصوت مش راضي ينطق. جرّب تاني.'); };
  try { window.speechSynthesis.speak(utter); } catch { banner('الصوت مش راضي ينطق.'); }
}

/* =========================================================
   7. اقتراح رد
   ========================================================= */

const REPLIES = {
  price: [
    { fr: 'Je vous prépare volontiers le détail du prix, poste par poste, afin que tout soit parfaitement clair pour vous.',
      ar: 'أجهّزلك تفصيل السعر بند بند عشان كل حاجة تبقى واضحة قدامك.' },
    { fr: 'Le montant dépend de l’étage et de l’orientation. Puis-je vous proposer deux appartements comparables ?',
      ar: 'السعر بيختلف حسب الدور والاتجاه. أرشّحلك شقتين قريبين للمقارنة؟' },
    { fr: 'Souhaitez-vous que nous fixions un rendez-vous pour revoir le prix et les conditions ensemble ?',
      ar: 'تحب نحدد ميعاد نراجع فيه السعر والشروط مع بعض؟' }
  ],
  payment: [
    { fr: 'Nous pouvons organiser un paiement échelonné, avec un premier versement et des mensualités fixes.',
      ar: 'ممكن نعمل دفع على دفعات: دفعة أولى وأقساط شهرية ثابتة.' },
    { fr: 'Je vous transmets l’échéancier complet, avec les dates et le montant de chaque versement.',
      ar: 'هبعتلك جدول الدفعات كامل بالتواريخ ومبلغ كل دفعة.' },
    { fr: 'Le solde peut être réglé à la livraison, après signature du contrat chez le notaire.',
      ar: 'الباقي ممكن يتدفع وقت التسليم، بعد توقيع العقد عند الموثق.' }
  ],
  visit: [
    { fr: 'Je vous propose une visite samedi matin ou dimanche après-midi, selon votre disponibilité.',
      ar: 'أقدر أوريك الشقة السبت الصبح أو الأحد بعد الضهر، حسب اللي يناسبك.' },
    { fr: 'Je peux vous faire visiter l’appartement et deux autres biens comparables dans le même quartier.',
      ar: 'أقدر أوريك الشقة وشقتين تانيين في نفس الحي للمقارنة.' },
    { fr: 'Dites-moi le jour qui vous convient et je vous envoie l’adresse exacte et l’heure du rendez-vous.',
      ar: 'قوللي اليوم اللي يناسبك وأبعتلك العنوان بالظبط وميعاد المقابلة.' }
  ],
  availability: [
    { fr: 'L’appartement est toujours disponible. Je peux vous le réserver vingt-quatre heures le temps de votre décision.',
      ar: 'الشقة لسه متاحة. أقدر أحجزها ليك ٢٤ ساعة لحد ما تقرر.' },
    { fr: 'Il reste quelques appartements dans cet immeuble, aux étages supérieurs.',
      ar: 'فاضل كام شقة في العمارة دي، في الأدوار العليا.' },
    { fr: 'Je vous confirme la disponibilité demain matin et je vous envoie les photos actualisées.',
      ar: 'أأكدلك الإتاحة بكرة الصبح وأبعتلك صور محدّثة.' }
  ],
  delivery: [
    { fr: 'La livraison suit le calendrier du promoteur, et je vous le confirme par écrit.',
      ar: 'التسليم ماشي على جدول المطوّر، وأأكدلك المواعيد كتابةً.' },
    { fr: 'Je vous transmets le calendrier des travaux avec les dates de livraison prévues.',
      ar: 'هبعتلك جدول الأشغال بمواعيد التسليم المتوقعة.' },
    { fr: 'À la livraison, nous faisons ensemble la réception du bien, pièce par pièce.',
      ar: 'وقت التسليم نستلم الشقة مع بعض، أوضة أوضة.' }
  ],
  contract: [
    { fr: 'Le contrat est signé chez le notaire, et je vous accompagne pour toutes les pièces à fournir.',
      ar: 'العقد بيتوقّع عند الموثق، وأنا معاك في كل الأوراق المطلوبة.' },
    { fr: 'Je vous prépare la liste des documents nécessaires avant le rendez-vous chez le notaire.',
      ar: 'هجهزلك قائمة الأوراق المطلوبة قبل ميعاد الموثق.' },
    { fr: 'L’acte sera établi par le notaire de votre choix, ou par celui que nous vous recommandons.',
      ar: 'العقد هيتعمل عند الموثق اللي تختاره انت، أو اللي نرشحهولك.' }
  ],
  charges: [
    { fr: 'Les charges et les frais administratifs sont indiqués séparément du prix du bien.',
      ar: 'المصاريف والرسوم الإدارية بتتكتب منفصلة عن سعر الشقة.' },
    { fr: 'Je vous détaille les frais d’acte, d’enregistrement et de syndic avant tout engagement.',
      ar: 'أفصّللك مصاريف العقد والتسجيل والصيانة قبل أي التزام.' },
    { fr: 'Aucun frais ne s’ajoute sans vous être annoncé par écrit au préalable.',
      ar: 'مفيش أي مصاريف بتتضاف من غير ما تكون مكتوبة ليك قبلها.' }
  ],
  discount: [
    { fr: 'Je comprends votre position. Je peux en parler au promoteur et revenir vers vous avec une proposition.',
      ar: 'فاهم وجهة نظرك. هتكلم مع المطوّر وأرجعلك بعرض.' },
    { fr: 'Une remise reste possible sur un paiement comptant. Souhaitez-vous que je la demande ?',
      ar: 'في إمكانية خصم لو الدفع كاش. تحب أطلبهولك؟' },
    { fr: 'Je préfère vous proposer un bien comparable à un prix plus adapté plutôt que de réduire la qualité.',
      ar: 'أفضّل أرشّحلك شقة زيها بسعر أنسب بدل ما ننزّل الجودة.' }
  ],
  greeting: [
    { fr: 'Bonjour, je suis à votre disposition pour toute question sur nos appartements.',
      ar: 'أهلاً بيك، أنا تحت أمرك في أي سؤال عن الشقق.' },
    { fr: 'Merci de votre message. Je vous réponds en détail dans un instant.',
      ar: 'شكراً على رسالتك، هرد عليك بالتفصيل حالاً.' },
    { fr: 'Enchanté. Puis-je savoir ce que vous recherchez exactement, en surface et en budget ?',
      ar: 'تشرّفت. ممكن أعرف بتدوّر على إيه بالظبط، مساحة وميزانية؟' }
  ],
  generic: [
    { fr: 'Je vous remercie pour votre message. Je vous réponds précisément dès que j’ai l’information.',
      ar: 'شكراً على رسالتك. هرد عليك بدقة أول ما تبقى المعلومة عندي.' },
    { fr: 'Puis-je vous rappeler dans la journée pour en parler plus tranquillement ?',
      ar: 'أقدر أكلمك النهاردة عشان نتكلم براحتنا؟' },
    { fr: 'Souhaitez-vous que je vous envoie la documentation complète du bien ?',
      ar: 'تحب أبعتلك الملف الكامل للشقة؟' }
  ]
};

const INTENTS = [
  { key: 'price', re: /prix|combien|montant|tarif|co[ûu]t|cher|francs?|fcfa|millions?|mètre|m2|m²/i },
  { key: 'payment', re: /paiement|versement|[ée]chelonn|acompte|tranches?|facilit|comptant|cr[ée]dit/i },
  { key: 'visit', re: /visite|visiter|rendez-vous|voir l.appartement|disponibilit|rencontrer/i },
  { key: 'delivery', re: /livraison|livr[ée]|d[ée]lai|quand|date|travaux|chantier/i },
  { key: 'contract', re: /contrat|notaire|acte|papiers?|titre|signature|promesse/i },
  { key: 'charges', re: /charges|frais|taxes|syndic|enregistrement/i },
  { key: 'discount', re: /r[ée]duction|remise|n[ée]goci|moins cher|baisser/i },
  { key: 'greeting', re: /bonjour|bonsoir|salut|merci|enchant[ée]|bonne journ[ée]e/i }
];

function detectIntent(text) {
  const hit = INTENTS.find((intent) => intent.re.test(text || ''));
  return hit ? hit.key : 'generic';
}

function renderReplies(turn) {
  const box = $('replies');
  if (!turn || turn.to !== 'ar') { box.hidden = true; box.innerHTML = ''; return; }
  const intent = detectIntent(turn.src);
  const list = REPLIES[intent] || REPLIES.generic;
  box.hidden = false;
  box.innerHTML =
    '<div class="replies-head"><h2>اقتراح رد</h2>' +
    '<button class="mini" id="btnCloseReplies">قفل</button></div>' +
    list.map((reply, i) =>
      '<div class="reply">' +
      '<p class="fr">' + esc(reply.fr) + '</p>' +
      '<p class="ar">' + esc(reply.ar) + '</p>' +
      '<div class="tools">' +
      '<button class="mini" data-speak="' + i + '">اسمع</button>' +
      '<button class="mini" data-copy="' + i + '">نسخ الفرنسي</button>' +
      '<button class="mini" data-use="' + i + '">استخدمه</button>' +
      '</div></div>').join('');
  $('btnCloseReplies').addEventListener('click', () => { box.hidden = true; });
  box.querySelectorAll('[data-speak]').forEach((btn) => {
    btn.addEventListener('click', () => speak(list[Number(btn.dataset.speak)].fr, 'fr'));
  });
  box.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => copy(list[Number(btn.dataset.copy)].fr));
  });
  box.querySelectorAll('[data-use]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setMode('ar');
      $('input').value = list[Number(btn.dataset.use)].fr;
      banner('حطيت الرد الفرنسي في خانة الكتابة. دوس ترجم عشان تسمعه بالفرنسي.', 'info');
    });
  });
}

/* =========================================================
   8. أدوات النسخ والإعدادات
   ========================================================= */

async function copy(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    banner('اتنسخ.', 'info');
  } catch {
    banner('النسخ مش مسموح من المتصفح. اضغط مطوّل على النص وانسخه.');
  }
}

function openSheet() {
  $('engineState').textContent = state.lastProvider === 'machine' ? 'ترجمة آلية (احتياطي)' : 'محرك ذكي (مجاني)';
  $('liveState').textContent = 'مش مفعّل — محتاج مفتاح OpenAI';
  $('voiceState').textContent = 'صوت الجهاز';
  $('verState').textContent = BUILD + ' · ' + BUILD_DATE;
  $('engineNote').textContent =
    'Parle بيستخدم دلوقتي محرك نصي مجاني على سيرفر خارجي (المفتاح على السيرفر، مش في الصفحة). ' +
    'الصوت اللايف بستخدم فيه موديل OpenAI اسمه gpt-realtime-translate، وسعره ٠٫٠٣٤ دولار للدقيقة ' +
    '(حوالي ٢٠ فرنك غرب أفريقي للدقيقة)، وبيتصرف من حساب OpenAI بتاعك بعد موافقتك.';
  $('sheet').hidden = false;
}
function closeSheet() { $('sheet').hidden = true; }

function clearAll() {
  state.turns = [];
  state.current = null;
  saveTurns();
  renderTurns();
  showTurn(null);
  renderReplies(null);
  banner('المحادثة اتمسحت.', 'info');
}

/* =========================================================
   9. التشغيل
   ========================================================= */

function init() {
  const saved = store(STORE.settings);
  if (saved && typeof saved === 'object') state.settings = { ...DEFAULTS, ...saved };
  const savedTurns = store(STORE.turns);
  if (Array.isArray(savedTurns)) state.turns = savedTurns;
  loadCache();

  $('ver').textContent = 'Parle ' + BUILD + ' · بناء ' + BUILD_DATE;
  setMode(state.settings.mode || 'ar');
  $('rate').value = state.settings.rate || 1;
  $('rateVal').textContent = Number(state.settings.rate || 1).toFixed(1) + '×';
  showTurn(state.turns.length ? state.turns[state.turns.length - 1] : null);
  renderTurns();

  document.querySelectorAll('.mode').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  $('btnTranslate').addEventListener('click', doTranslate);
  $('input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) doTranslate();
  });
  $('btnClear').addEventListener('click', () => { $('input').value = ''; $('input').focus(); });
  $('btnCopySrc').addEventListener('click', () => copy(state.current && state.current.src));
  $('btnCopyDst').addEventListener('click', () => copy(state.current && state.current.dst));
  $('btnSpeakSrc').addEventListener('click', () => state.current && speak(state.current.src, state.current.from));
  $('btnPlay').addEventListener('click', () => state.current && speak(state.current.dst, state.current.to));
  $('btnCopyAll').addEventListener('click', () => {
    if (!state.turns.length) { banner('مفيش محادثة تنسخها.'); return; }
    copy(state.turns.map((t) => t.src + '\n→ ' + t.dst).join('\n\n'));
  });
  $('btnClearAll').addEventListener('click', clearAll);
  $('btnClearAll2').addEventListener('click', () => { clearAll(); closeSheet(); });
  $('btnSettings').addEventListener('click', openSheet);
  $('btnCloseSheet').addEventListener('click', closeSheet);
  $('sheet').addEventListener('click', (event) => { if (event.target === $('sheet')) closeSheet(); });

  $('rate').addEventListener('input', (event) => {
    state.settings.rate = Number(event.target.value);
    $('rateVal').textContent = state.settings.rate.toFixed(1) + '×';
    store(STORE.settings, state.settings);
  });

  $('btnMic').addEventListener('click', () => {
    banner('الصوت اللايف لسه مش مفعّل: محتاج مفتاح OpenAI مدفوع. لحد ما توافق، اكتب في الخانة تحت.', 'info');
    openSheet();
  });

  $('btnCheck').addEventListener('click', async () => {
    $('btnCheck').disabled = true;
    $('btnCheck').textContent = 'بيختبر…';
    const started = performance.now();
    try {
      const result = await proxyTranslate('الشقة في الدور الثالث', 'ar', 'fr', []);
      $('btnCheck').textContent = 'المحرك شغال · ' + Math.round(performance.now() - started) + ' مللي';
      $('engineState').textContent = 'محرك ذكي (مجاني)';
      banner('المحرك شغال: ' + result.text, 'info');
    } catch (err) {
      $('btnCheck').textContent = 'المحرك مش راضي يرد';
      $('engineState').textContent = 'الاحتياطي فقط';
      banner('المحرك الذكي مش راضي يرد دلوقتي. هتشتغل بالترجمة الآلية.');
    } finally {
      setTimeout(() => { $('btnCheck').disabled = false; $('btnCheck').textContent = 'اختبر المحرك دلوقتي'; }, 2500);
    }
  });

  if ('serviceWorker' in navigator) {
    let hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      /* A new build took over. Reload once so no tab keeps running the old copy. */
      if (!hadController) { hadController = true; return; }
      if (reloaded) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.update().catch(() => {});
      setInterval(() => { reg.update().catch(() => {}); }, 30 * 60 * 1000);
    }).catch(() => {});
  }

  window.addEventListener('online', () => banner(''));
  window.addEventListener('offline', () => banner('مفيش نت. الترجمة محتاجة اتصال.'));
}

document.addEventListener('DOMContentLoaded', init);

/* Exposed for the browser console checks. */
window.PARLE = { state, doTranslate, translateRaw, polishFrench, polishArabic, missingNumbers, frWords, prepareArabic, BUILD };
