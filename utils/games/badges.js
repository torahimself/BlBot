'use strict';
// Game badges — titles earned by playing the party games. They are stored in the
// same `titles` table as every other title (category 'game', id "gb_<key>"), so
// they show on the profile card and can be picked as the featured title.
//
// Everything is computed from game_stats (plays / wins per game), so a badge can
// never be lost and can never be given twice. To add or rename one, edit BADGES.

const dbx = require('../economy/engine/dbx.js');
const stats = require('./stats.js');

// kind: 'wins' (wins in one game) · 'totalWins' · 'totalPlays' · 'special' (awarded by the game itself)
const BADGES = [
  { key: 'first_win',   nameAr: 'أول فوز', name: 'First Blood',      emoji: 'ico:g_medal', kind: 'totalWins',  n: 1,   hint: 'Win your first party game' },
  { key: 'wins_10',     nameAr: 'لاعب صاعد', name: 'Rising Player',    emoji: 'ico:g_star', kind: 'totalWins',  n: 10,  hint: 'Win 10 party games' },
  { key: 'wins_50',     nameAr: 'من رواد الساحة', name: 'Arena Regular',    emoji: 'ico:g_arena', kind: 'totalWins',  n: 50,  hint: 'Win 50 party games' },
  { key: 'wins_150',    nameAr: 'بطل السيرفر', name: 'Server Champion',  emoji: 'ico:g_trophy', kind: 'totalWins',  n: 150, hint: 'Win 150 party games' },
  { key: 'plays_25',    nameAr: 'روح الحفلة', name: 'Party Animal',     emoji: 'ico:g_party', kind: 'totalPlays', n: 25,  hint: 'Play 25 party games' },
  { key: 'plays_100',   nameAr: 'أسطورة ليالي الألعاب', name: 'Game Night Legend', emoji: 'ico:g_pad', kind: 'totalPlays', n: 100, hint: 'Play 100 party games' },
  { key: 'guess_10',    nameAr: 'صياد الأعلام', name: 'Flag Hunter',      emoji: 'ico:g_flag', kind: 'wins', game: 'guess',      n: 10, hint: 'Win 10 flag / capital games' },
  { key: 'geo_10',      nameAr: 'مستكشف الشوارع', name: 'Street Scout',     emoji: 'ico:g_compass', kind: 'wins', game: 'geo',        n: 10, hint: 'Win 10 geo games' },
  { key: 'cat_10',      nameAr: 'ساحر الكلمات', name: 'Word Wizard',      emoji: 'ico:g_quill', kind: 'wins', game: 'categories', n: 10, hint: 'Win 10 Insan-Haywan games' },
  { key: 'roulette_10', nameAr: 'الناجي من العجلة', name: 'Wheel Survivor',   emoji: 'ico:g_wheel', kind: 'wins', game: 'roulette',   n: 10, hint: 'Win 10 roulette games' },
  { key: 'mafia_10',    nameAr: 'عقل المافيا المدبر', name: 'Mafia Mastermind', emoji: 'ico:g_masks', kind: 'wins', game: 'mafia',      n: 10, hint: 'Win 10 mafia games' },
  { key: 'typing_10',   nameAr: 'سريع كالبرق', name: 'Speed Demon',      emoji: 'ico:g_bolt', kind: 'wins', game: 'typing',     n: 10, hint: 'Win 10 typing races' },
  { key: 'chain_10',    nameAr: 'سيد السلسلة', name: 'Chain Master',     emoji: 'ico:g_chain', kind: 'wins', game: 'chain',      n: 10, hint: 'Win 10 word chains' },
  { key: 'math_10',     nameAr: 'الآلة الحاسبة', name: 'Human Calculator', emoji: 'ico:g_beads', kind: 'wins', game: 'math',       n: 10, hint: 'Win 10 math races' },
  { key: 'pinpoint',    nameAr: 'إصابة دقيقة', name: 'Pinpoint',         emoji: 'ico:g_target', kind: 'special', hint: 'Name the exact country in a geo round' },
];

const idOf = (key) => `gb_${key}`;
const byId = new Map(BADGES.map(b => [idOf(b.key), b]));
const info = (titleId) => byId.get(titleId) || null;
/** The badge's name in a language ('ar' → Arabic name). */
const nameOf = (b, lang) => (lang === 'ar' && b && b.nameAr) || (b && b.name) || '';

async function owned(userId) {
  const rows = await dbx.all("SELECT titleId FROM titles WHERE userId = ? AND titleId LIKE 'gb\\_%' ESCAPE '\\'", [userId]);
  return new Set(rows.map(r => r.titleId));
}

/** Inserts the badge if it is new. → true only for the call that really gave it. */
async function grant(userId, key, now = Date.now()) {
  const r = await dbx.run(
    "INSERT OR IGNORE INTO titles (userId, titleId, category, earnedAt) VALUES (?, ?, 'game', ?)",
    [userId, idOf(key), now]
  );
  return !!(r && r.changes);
}

/** Every badge the member's stats now qualify for and does not have yet. → [badge] newly given */
async function check(userId, now = Date.now()) {
  const rows = await stats.forUser(userId);
  const have = await owned(userId);
  const wins = (g) => rows.filter(r => r.game === g).reduce((a, r) => a + r.wins, 0);
  const totalWins = rows.reduce((a, r) => a + r.wins, 0);
  const totalPlays = rows.reduce((a, r) => a + r.plays, 0);
  const fresh = [];
  for (const b of BADGES) {
    if (have.has(idOf(b.key))) continue;
    const ok = b.kind === 'wins' ? wins(b.game) >= b.n
      : b.kind === 'totalWins' ? totalWins >= b.n
      : b.kind === 'totalPlays' ? totalPlays >= b.n : false;
    if (ok && await grant(userId, b.key, now)) fresh.push(b);
  }
  return fresh;
}

module.exports = { BADGES, idOf, info, nameOf, grant, check, owned };
