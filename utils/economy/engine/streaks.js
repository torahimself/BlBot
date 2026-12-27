'use strict';
// Daily streaks. A "streak day" is a Riyadh calendar day (midnight → midnight) on which the member did ANYTHING
// with the bot: sent one message, sat in a voice channel, or ran one command. One is enough.
//
//   touch(userId)  → call from messageCreate / interactionCreate / the voice sampler (cheap: one DB write per member per day)
//   get(userId)    → { current, best, total, doneToday }   (current is 0 once a day was missed)
//   lost(userId)   → the streak the member can still renew in /buy, or null
//   renew(userId)  → pays RENEW.price and puts the lost days back
//
// Streak badges (titles with id "st_<days>") are granted the moment the streak reaches the number; never lost.

const dbx = require('./dbx');
const time = require('./time');

const MILESTONES = [
  { days: 3,   key: 'st_3',   name: 'Warming Up',        emoji: 'ico:st_spark' },
  { days: 7,   key: 'st_7',   name: 'On Fire',           emoji: 'ico:st_flame' },
  { days: 14,  key: 'st_14',  name: 'Fortnight Flame',   emoji: 'ico:st_comet' },
  { days: 30,  key: 'st_30',  name: 'Monthly Devotion',  emoji: 'ico:st_moon' },
  { days: 60,  key: 'st_60',  name: 'Unbroken',          emoji: 'ico:st_bolt' },
  { days: 100, key: 'st_100', name: 'Centurion',         emoji: 'ico:st_ring' },
  { days: 200, key: 'st_200', name: 'Eternal Flame',     emoji: 'ico:st_wings' },
  { days: 365, key: 'st_365', name: 'A Full Year',       emoji: 'ico:st_sun' },
];
// Renewing a lost streak (/buy): only when ONE day was missed, and only on the day right after it (until midnight, Riyadh).
const RENEW = { price: 5000 };

const byKey = new Map(MILESTONES.map(m => [m.key, m]));
const info = (titleId) => byKey.get(titleId) || null;

let ready = null;
function ensure() {
  if (!ready) {
    ready = dbx.run(`CREATE TABLE IF NOT EXISTS streaks (
      userId TEXT PRIMARY KEY, current INTEGER NOT NULL DEFAULT 0, best INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL DEFAULT 0, lastDay TEXT, lostCount INTEGER NOT NULL DEFAULT 0, lostDay TEXT
    )`).then(async () => {
      // Databases from before the renewal don't have its columns yet.
      const have = new Set((await dbx.all('PRAGMA table_info(streaks)')).map((c) => c.name));
      for (const [name, type] of [['lostCount', 'INTEGER NOT NULL DEFAULT 0'], ['lostDay', 'TEXT']]) {
        if (!have.has(name)) await dbx.run(`ALTER TABLE streaks ADD COLUMN ${name} ${type}`);
      }
    }).catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// The streak a row has lost and can still get back today: { count, day } (day = its last day), or null.
// Covers both cases: the member is back already (saved in lostCount) or has not done anything today yet.
function lostOf(row, day) {
  if (!row) return null;
  const l = row.lastDay === day ? { count: row.lostCount, day: row.lostDay } : { count: row.current, day: row.lastDay };
  return l.count >= 2 && l.day === time.addDays(day, -2) ? l : null;
}

async function grantBadges(userId, current, now) {
  const gained = [];
  for (const m of MILESTONES) {
    if (current < m.days) continue;
    const r = await dbx.run("INSERT OR IGNORE INTO titles (userId, titleId, category, earnedAt) VALUES (?, ?, 'streak', ?)", [userId, m.key, now]);
    if (r && r.changes) gained.push(m);
  }
  return gained;
}

const seen = new Map();   // userId → day already counted (in memory: most calls cost nothing)

/** Counts today for the member. Returns { current, best, gained:[milestones] } on the first touch of the day, else null. Never throws. */
async function touch(userId, now = Date.now()) {
  try {
    if (!userId) return null;
    if (require('../../blocklist.js').isBlocked(userId)) return null;
    const day = time.dayKey(now);
    if (seen.get(userId) === day) return null;
    if (seen.size > 60000) seen.clear();
    seen.set(userId, day);
    await ensure();
    return await dbx.exclusive('streak:' + userId, async () => {
      const row = await dbx.get('SELECT * FROM streaks WHERE userId = ?', [userId]);
      if (row && row.lastDay === day) return null;
      const gone = lostOf(row, day);
      const current = row && row.lastDay === time.addDays(day, -1) ? row.current + 1 : 1;
      const best = Math.max(row ? row.best : 0, current);
      await dbx.run(
        `INSERT INTO streaks (userId, current, best, total, lastDay, lostCount, lostDay) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(userId) DO UPDATE SET current = excluded.current, best = excluded.best, total = excluded.total, lastDay = excluded.lastDay,
           lostCount = excluded.lostCount, lostDay = excluded.lostDay`,
        [userId, current, best, (row ? row.total : 0) + 1, day, gone ? gone.count : 0, gone ? gone.day : null]
      );
      return { current, best, gained: await grantBadges(userId, current, now) };
    });
  } catch (err) {
    seen.delete(userId);
    console.error('[Streak] touch failed:', err.message);
    return null;
  }
}

async function get(userId, now = Date.now()) {
  await ensure();
  const day = time.dayKey(now);
  const row = await dbx.get('SELECT current, best, total, lastDay FROM streaks WHERE userId = ?', [userId]);
  if (!row) return { current: 0, best: 0, total: 0, doneToday: false };
  const alive = row.lastDay === day || row.lastDay === time.addDays(day, -1);
  return { current: alive ? row.current : 0, best: row.best, total: row.total, doneToday: row.lastDay === day };
}

function offerOf(row, day) {
  const l = lostOf(row, day);
  return l && { count: l.count, after: l.count + 1, price: RENEW.price, endsAt: time.startOfDayTs(time.addDays(day, 1)) };   // + 1 = today
}

/** The lost streak the member can renew: { count, after (streak once renewed), price, endsAt }, or null. */
async function lost(userId, now = Date.now()) {
  await ensure();
  return offerOf(await dbx.get('SELECT * FROM streaks WHERE userId = ?', [userId]), time.dayKey(now));
}

/** Pays and puts the lost days back. → { ok, current } or { ok: false, why: 'none' | 'coins' } */
async function renew(userId, now = Date.now()) {
  await touch(userId, now);                 // today counts first, so the renewed streak is alive
  const day = time.dayKey(now), { spendCoins, updateBalance } = require('../shopManager.js');
  return dbx.exclusive('streak:' + userId, async () => {
    const row = await dbx.get('SELECT * FROM streaks WHERE userId = ?', [userId]), o = offerOf(row, day);
    if (!o || row.lastDay !== day) return { ok: false, why: 'none' };
    if (!(await spendCoins(userId, o.price))) return { ok: false, why: 'coins' };
    try {
      await dbx.run('UPDATE streaks SET current = ?, best = MAX(best, ?), lostCount = 0, lostDay = NULL WHERE userId = ?', [o.after, o.after, userId]);
    } catch (err) {
      await updateBalance(userId, o.price);
      throw err;
    }
    await grantBadges(userId, o.after, now).catch((err) => console.error('[Streak] badges after a renewal failed:', err.message));
    return { ok: true, current: o.after };
  });
}

/** Members whose streak is still alive and longer than `n` (for the rank). */
async function rankOf(current, now = Date.now()) {
  if (!(current > 0)) return null;
  await ensure();
  const day = time.dayKey(now);
  const r = await dbx.get(
    `SELECT COUNT(*) AS n FROM streaks WHERE lastDay >= ? AND current > ?${require('../../blocklist.js').sqlExclude()}`,
    [time.addDays(day, -1), current]
  );
  return (r ? r.n : 0) + 1;
}

module.exports = { touch, get, lost, renew, RENEW, rankOf, info, MILESTONES, ensure, _forget: () => seen.clear() };
