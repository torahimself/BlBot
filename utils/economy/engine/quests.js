'use strict';
// One small quest per member per day (Riyadh time): type some letters, spend time in voice, finish or win games.
// Which one is picked from the member and the date, so it stays the same all day. The reward is paid by itself, once,
// when the goal is reached. /quest shows it. Progress comes from the same places that already count activity:
// activity.js (letters, voice minutes) and games/credit.js (games).

const dbx = require('./dbx');
const time = require('./time');
const notify = require('./notify');

const REWARD = 500;
const QUESTS = [
  { kind: 'chars', goal: 300 }, { kind: 'chars', goal: 500 }, { kind: 'chars', goal: 800 },
  { kind: 'voice', goal: 20 }, { kind: 'voice', goal: 40 },
  { kind: 'games', goal: 2 }, { kind: 'games', goal: 4 },
  { kind: 'wins', goal: 1 }, { kind: 'wins', goal: 2 },
];
const EMOJI = { chars: '💬', voice: '🎙️', games: '🎮', wins: '🏆' };

let ready = null;
function ensure() {
  if (!ready) {
    ready = dbx.run(`CREATE TABLE IF NOT EXISTS quest_days (
      userId TEXT NOT NULL, day TEXT NOT NULL, progress INTEGER NOT NULL DEFAULT 0, paid INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (userId, day))`).catch((err) => { ready = null; throw err; });
  }
  return ready;
}

function hash(s) {                             // FNV-1a
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
  return h >>> 0;
}
const questOf = (userId, day) => QUESTS[hash(`${userId}:${day}`) % QUESTS.length];

const AR_GOAL = {
  chars: (n) => `اكتب ${n} حرفًا في الشات`,
  voice: (n) => `اجلس ${n} دقيقة في الصوت`,
  games: (n) => (n === 2 ? 'أكمل لعبتين' : `أكمل ${n} ألعاب`),
  wins: (n) => (n === 1 ? 'فز بلعبة واحدة' : 'فز بلعبتين'),
};
const EN_GOAL = {
  chars: (n) => `Type ${n} letters in chat`,
  voice: (n) => `Spend ${n} minutes in voice`,
  games: (n) => `Finish ${n} games`,
  wins: (n) => (n === 1 ? 'Win a game' : `Win ${n} games`),
};
const describe = (q, lang) => (lang === 'ar' ? AR_GOAL : EN_GOAL)[q.kind](q.goal);

/** Adds progress of one kind. Pays and tells the member when the goal is reached. */
async function add(userId, kind, amount, { now = Date.now(), client = null } = {}) {
  const day = time.dayKey(now), q = questOf(userId, day);
  if (q.kind !== kind || !(amount > 0)) return false;
  if (require('../../blocklist.js').isBlocked(userId)) return false;
  await ensure();
  await dbx.run(`INSERT INTO quest_days (userId, day, progress) VALUES (?, ?, ?)
    ON CONFLICT(userId, day) DO UPDATE SET progress = progress + excluded.progress WHERE paid = 0`, [userId, day, Math.floor(amount)]);
  return dbx.exclusive('quest:' + userId, async () => {
    const row = await dbx.get('SELECT progress, paid FROM quest_days WHERE userId = ? AND day = ?', [userId, day]);
    if (!row || row.paid || row.progress < q.goal) return false;
    const u = dbx.lit(userId);
    await dbx.atomic(`UPDATE quest_days SET paid = 1 WHERE userId = ${u} AND day = ${dbx.lit(day)};
      INSERT INTO users (userId, balance) VALUES (${u}, ${REWARD}) ON CONFLICT(userId) DO UPDATE SET balance = balance + ${REWARD};`);
    tell(userId, q, client).catch(() => {});
    return true;
  });
}

async function tell(userId, q, client) {
  if (!(await require('./drops').getDmPref(userId))) return;       // the same switch as the drop messages in /settings
  const lang = require('../../i18n.js').of(userId);
  await notify.dm(client, userId, lang === 'ar'
    ? `${EMOJI[q.kind]} **أكملت مهمة اليوم:** ${describe(q, lang)}\nحصلت على **${REWARD}** عملة. مهمة جديدة غدًا.\n-# أوقف هذه الرسائل من /settings`
    : `${EMOJI[q.kind]} **Daily quest done:** ${describe(q, lang)}\nYou got **${REWARD}** coins. There is a new quest tomorrow.\n-# Turn these messages off in /settings`);
}

/** A finished game: everyone who played, and who won. */
async function onGame(ids, winners, client) {
  for (const id of ids) {
    await add(id, 'games', 1, { client });
    if (winners.includes(id)) await add(id, 'wins', 1, { client });
  }
}

/** Today's quest for /quest: { kind, goal, progress, done, reward, endsAt } */
async function today(userId, now = Date.now()) {
  await ensure();
  const day = time.dayKey(now), q = questOf(userId, day);
  const row = await dbx.get('SELECT progress, paid FROM quest_days WHERE userId = ? AND day = ?', [userId, day]);
  return { ...q, progress: Math.min(q.goal, row ? row.progress : 0), done: !!(row && row.paid), reward: REWARD, endsAt: time.startOfDayTs(time.addDays(day, 1)) };
}

const pruneOld = async (now = Date.now()) => { await ensure(); await dbx.run('DELETE FROM quest_days WHERE day < ?', [time.addDays(time.dayKey(now), -2)]); };

module.exports = { REWARD, QUESTS, EMOJI, questOf, describe, add, onGame, today, pruneOld };
