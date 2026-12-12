'use strict';
// Member language (English / العربية).
//
//   const i18n = require('./utils/i18n');
//   const lang = i18n.of(interaction);          // or i18n.of(userId) / i18n.of(message)
//   const T = i18n.T(lang);                     // T('English text', 'النص العربي')
//
// The choice is made per member with /settings and stored in the user_settings table (economy.db).
// Members who never chose get DEFAULT below. Discord itself has no Arabic client language, so the
// bot cannot guess it from the app: /settings is the only switch.
//
// Group messages (a game lobby, a duel, a party game) use the language of the member who STARTED it;
// private replies (only you can see this) use the language of the member who clicked.
// Staff/admin commands are NOT translated on purpose.

const LANGS = ['en', 'ar'];
// The language for members who never used /settings. 'ar' keeps the party games Arabic as before.
const DEFAULT = (() => {
  if (LANGS.includes(process.env.BL_DEFAULT_LANG)) return process.env.BL_DEFAULT_LANG;   // tests / hosting override
  try { const c = require('../config.js'); if (c && LANGS.includes(c.defaultLanguage)) return c.defaultLanguage; } catch (_) { /* no config */ }
  return 'ar';
})();

const chosen = new Map();     // userId → 'en' | 'ar' (only members who picked one)
const hinted = new Set();     // members already told once how to switch language
let ready = null;

function dbx() { return require('./economy/engine/dbx.js'); }

/** Creates the table and loads every saved choice into memory. Safe to call many times. */
function init() {
  if (!ready) {
    ready = (async () => {
      const d = dbx();
      await d.run(`CREATE TABLE IF NOT EXISTS user_settings (
        userId TEXT PRIMARY KEY,
        lang TEXT,
        hinted INTEGER DEFAULT 0,
        updatedAt INTEGER
      )`);
      const rows = await d.all('SELECT userId, lang, hinted FROM user_settings');
      for (const r of rows) {
        if (LANGS.includes(r.lang)) chosen.set(r.userId, r.lang);
        if (r.hinted) hinted.add(r.userId);
      }
    })().catch((err) => { console.error('[i18n] could not load language settings:', err.message); ready = null; });
  }
  return ready;
}

const idOf = (x) => {
  if (!x) return null;
  if (typeof x === 'string') return x;
  if (x.user && x.user.id) return x.user.id;        // interaction
  if (x.author && x.author.id) return x.author.id;  // message
  if (x.id) return x.id;                             // user / member
  return null;
};

/** 'en' | 'ar' for a member (id, user, interaction or message). Synchronous: reads the in-memory copy. */
function of(x, fallback) {
  const id = idOf(x);
  if (id && chosen.has(id)) return chosen.get(id);
  return LANGS.includes(fallback) ? fallback : DEFAULT;
}

/** Did the member pick a language themselves? */
const hasChosen = (x) => chosen.has(idOf(x));

/** Saves a member's language. lang null/'auto' = forget the choice (back to the server default). */
async function set(userId, lang) {
  await init();
  const d = dbx();
  if (!LANGS.includes(lang)) {
    chosen.delete(userId);
    await d.run('INSERT INTO user_settings (userId, lang, hinted, updatedAt) VALUES (?, NULL, 1, ?) ON CONFLICT(userId) DO UPDATE SET lang = NULL, hinted = 1, updatedAt = excluded.updatedAt', [userId, Date.now()]);
  } else {
    chosen.set(userId, lang);
    await d.run('INSERT INTO user_settings (userId, lang, hinted, updatedAt) VALUES (?, ?, 1, ?) ON CONFLICT(userId) DO UPDATE SET lang = excluded.lang, hinted = 1, updatedAt = excluded.updatedAt', [userId, lang, Date.now()]);
  }
  hinted.add(userId);
  return of(userId);
}

/**
 * A one-time line for members who never chose a language: tells them how to switch.
 * Returns '' after the first time (remembered in the database).
 */
function firstTimeHint(x) {
  const id = idOf(x);
  if (!id || chosen.has(id) || hinted.has(id)) return '';
  hinted.add(id);
  init().then(() => dbx().run('INSERT INTO user_settings (userId, lang, hinted, updatedAt) VALUES (?, NULL, 1, ?) ON CONFLICT(userId) DO UPDATE SET hinted = 1', [id, Date.now()])).catch(() => {});
  return of(id) === 'ar'
    ? '\n-# 🌐 تريد البوت بالإنجليزية؟ استخدم **/settings** · Want English? Use **/settings**'
    : '\n-# 🌐 تريد البوت بالعربية؟ استخدم **/settings** · Want Arabic? Use **/settings**';
}

/** T(lang)('English', 'عربي') → the text in that language. */
const T = (lang) => (en, ar) => (lang === 'ar' && ar != null ? ar : en);
const tr = (lang, en, ar) => T(lang)(en, ar);

/** Short Arabic/English list join: "a, b and c" / "a، b و c". */
function list(lang, items) {
  const a = items.filter((x) => x != null && x !== '');
  if (a.length <= 1) return a.join('');
  return lang === 'ar' ? `${a.slice(0, -1).join('، ')} و${a[a.length - 1]}` : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

/** Plural helper for the few places that need it: plural('ar', 3, 'player', 'players', 'لاعب', 'لاعبين'). */
function plural(lang, n, en1, enN, ar1, arN) {
  if (lang === 'ar') return n === 1 ? ar1 : (arN || ar1);
  return n === 1 ? en1 : enN;
}

const NAMES = { en: 'English', ar: 'العربية' };

/** "❌ This command can only be used in #a or #b." in the member's language. */
function orList(lang, items) {
  const a = items.filter(Boolean);
  if (a.length <= 1) return a.join('');
  return lang === 'ar' ? `${a.slice(0, -1).join('، ')} أو ${a[a.length - 1]}` : `${a.slice(0, -1).join(', ')} or ${a[a.length - 1]}`;
}
function onlyIn(lang, ids) {
  const where = orList(lang, (ids || []).map((id) => `<#${id}>`));
  return lang === 'ar' ? `❌ هذا الأمر يعمل فقط في ${where}.` : `❌ This command can only be used in ${where}.`;
}
/** "❌ Games can only be played in …". */
function gamesOnlyIn(lang) {
  const mention = orList(lang, require('./gameChannels.js').IDS.map((id) => `<#${id}>`));
  return lang === 'ar' ? `❌ الألعاب تعمل فقط في ${mention}.` : `❌ Games can only be played in ${mention}.`;
}

// Load early (the database module creates the file; dbx waits until it is ready).
setImmediate(() => { init(); });

module.exports = { LANGS, DEFAULT, NAMES, onlyIn, gamesOnlyIn, init, of, set, hasChosen, firstTimeHint, T, tr, list, plural, _chosen: chosen };
