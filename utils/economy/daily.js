'use strict';
// /daily: a short random adventure with five choices. The best choice pays 2,000 coins, the worst 50.
// The scenarios are in utils/economy/dailyScenarios/*.txt (format in read() below). In the files the options are
// written from best to worst; the member sees them shuffled.
//
// One scenario per calendar day (a new one from midnight, Riyadh time, like the streaks). The one shown is saved: closing
// Discord, a restart or running /daily again brings the same one back, so nobody can skip one they don't like. (users.lastWorkTime is the old
// /work clock, kept so nobody gets paid twice on the day of the change.)

const fs = require('fs');
const path = require('path');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const dbx = require('./engine/dbx.js');
const time = require('./engine/time.js');
const i18n = require('../i18n.js');

const PRIZES = [2000, 800, 400, 150, 50];
const PREFIX = 'daily:';
const DIR = path.join(__dirname, 'dailyScenarios');

/**
 * One scenario, blank line between scenarios:
 *   🕳️ English text | النص العربي
 *   > English choice | الخيار | what happened | ما حدث        (5 lines, best first)
 */
function read(text) {
  return text.split(/\n\s*\n/).map((b) => b.trim()).filter((b) => b && !b.startsWith('#')).map((block) => {
    const [head, ...rows] = block.split('\n').map((l) => l.trim());
    const [first, ar] = head.split('|').map((s) => s.trim());
    const [, emoji, en] = /^(\S+)\s+(.+)$/.exec(first) || [];
    const options = rows.map((r) => { const [e, a, oe, oa] = r.replace(/^>\s*/, '').split('|').map((s) => s.trim()); return { en: e, ar: a, outEn: oe, outAr: oa }; });
    return { emoji, en, ar, options };
  });
}

let list = null;
function scenarios() {
  if (!list) list = fs.readdirSync(DIR).filter((f) => f.endsWith('.txt')).sort().flatMap((f) => read(fs.readFileSync(path.join(DIR, f), 'utf8')));
  return list;
}

let ready = null;
function ensure() {
  if (!ready) {
    ready = dbx.run(`CREATE TABLE IF NOT EXISTS daily_state (
      userId TEXT PRIMARY KEY, plays INTEGER NOT NULL DEFAULT 0, scenario INTEGER, ord TEXT)`).catch((err) => { ready = null; throw err; });
  }
  return ready;
}

function shuffled(rng = Math.random) {
  const a = [0, 1, 2, 3, 4];
  for (let i = 4; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.join('');
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
/** The member's n-th scenario: a walk through the whole list from their own starting point, so none repeats before all were seen. */
function pick(userId, plays, count = scenarios().length) {
  let seed = 7;
  for (const ch of String(userId)) seed = (seed * 31 + ch.charCodeAt(0)) % 1000003;
  let step = 1 + (seed % Math.max(1, count - 1));
  while (gcd(step, count) !== 1) step++;
  return (seed + plays * step) % count;
}

/**
 * The member's scenario for now.
 * → { state: 'wait', until } | { state: 'play', scenario, ord }
 */
function begin(userId, { noWait = false, now = Date.now() } = {}) {
  return dbx.exclusive('daily:' + userId, async () => {
    await ensure();
    const saved = await dbx.get('SELECT plays, scenario, ord FROM daily_state WHERE userId = ?', [userId]);
    if (saved && saved.scenario !== null && scenarios()[saved.scenario]) return { state: 'play', scenario: saved.scenario, ord: saved.ord };

    await dbx.run('INSERT OR IGNORE INTO users (userId, balance, lastWorkTime) VALUES (?, 0, 0)', [userId]);
    const user = await dbx.get('SELECT lastWorkTime FROM users WHERE userId = ?', [userId]);
    const today = time.dayKey(now);
    if (!noWait && time.dayKey(user.lastWorkTime || 0) === today) return { state: 'wait', until: time.startOfDayTs(time.addDays(today, 1)) };

    const plays = saved ? saved.plays : 0, scenario = pick(userId, plays), ord = shuffled(), u = dbx.lit(userId);
    await dbx.atomic(`UPDATE users SET lastWorkTime = ${now} WHERE userId = ${u};
      INSERT INTO daily_state (userId, plays, scenario, ord) VALUES (${u}, ${plays + 1}, ${scenario}, ${dbx.lit(ord)})
      ON CONFLICT(userId) DO UPDATE SET plays = excluded.plays, scenario = excluded.scenario, ord = excluded.ord;`);
    return { state: 'play', scenario, ord };
  });
}

/** The member pressed button `slot`. → { option, prize, best, scenario } or null (already answered / an old message). */
function answer(userId, scenario, slot) {
  return dbx.exclusive('daily:' + userId, async () => {
    await ensure();
    const saved = await dbx.get('SELECT scenario, ord FROM daily_state WHERE userId = ?', [userId]);
    if (!saved || saved.scenario !== scenario || !scenarios()[scenario]) return null;
    const rank = Number(saved.ord[slot]);
    if (!(rank >= 0 && rank < PRIZES.length)) return null;
    const u = dbx.lit(userId);
    await dbx.atomic(`UPDATE daily_state SET scenario = NULL, ord = NULL WHERE userId = ${u};
      UPDATE users SET balance = balance + ${PRIZES[rank]} WHERE userId = ${u};`);
    return { rank, prize: PRIZES[rank], scenario };
  });
}

const n = (v) => v.toLocaleString('en-US');

function question(userId, { scenario, ord }, lang) {
  const s = scenarios()[scenario], T = i18n.T(lang);
  // One button per row: the choices are short sentences and read best at full width.
  const rows = [...ord].map((rank, slot) => new ActionRowBuilder().addComponents(new ButtonBuilder()
    .setCustomId(`${PREFIX}${userId}:${scenario}:${slot}`).setLabel(s.options[rank][lang === 'en' ? 'en' : 'ar']).setStyle(ButtonStyle.Secondary)));
  return {
    embeds: [new EmbedBuilder().setColor(0x8E44AD).setTitle(`${s.emoji} ${T('Today\'s adventure', 'مغامرة اليوم')}`)
      .setDescription(`${lang === 'en' ? s.en : s.ar}\n\n**${T('What do you do?', 'ماذا تفعل؟')}**`)
      .setFooter({ text: T(`The best choice pays ${n(PRIZES[0])} coins`, `أفضل خيار يعطيك ${n(PRIZES[0])} عملة`) })],
    components: rows,
    allowedMentions: { parse: [] },
  };
}

function result({ rank, prize, scenario }, lang) {
  const s = scenarios()[scenario], T = i18n.T(lang), en = lang === 'en', o = s.options[rank], best = s.options[0];
  const medal = ['🏆', '✨', '👌', '😬', '💀'][rank];
  return {
    embeds: [new EmbedBuilder().setColor([0xF1C40F, 0x2ECC71, 0x3498DB, 0xE67E22, 0xE74C3C][rank])
      .setTitle(`${medal} ${T(`+${n(prize)} coins`, `+${n(prize)} عملة`)}`)
      .setDescription([
        en ? s.en : s.ar, '',
        `**${T('You chose:', 'اخترت:')}** ${en ? o.en : o.ar}`,
        en ? o.outEn : o.outAr,
        ...(rank ? ['', `-# ${T('The best choice was:', 'أفضل خيار كان:')} ${en ? best.en : best.ar}`] : []),
      ].join('\n'))
      .setFooter({ text: T('Come back tomorrow for a new one', 'عد غدًا لمغامرة جديدة') })],
    components: [],
    allowedMentions: { parse: [] },
  };
}

/** Buttons "daily:<userId>:<scenario>:<slot>". */
async function handleButton(interaction) {
  const [, owner, scenario, slot] = interaction.customId.split(':');
  const lang = i18n.of(interaction), T = i18n.T(lang);
  if (interaction.user.id !== owner) {
    return interaction.reply({ content: T('❌ This adventure belongs to someone else. Use /daily for yours.', '❌ هذه المغامرة لعضو آخر. استخدم /daily لمغامرتك.'), flags: 64 });
  }
  await interaction.deferUpdate();
  const r = await answer(owner, Number(scenario), Number(slot));
  if (!r) return interaction.followUp({ content: T('⌛ You already answered this one.', '⌛ أجبت على هذه من قبل.'), flags: 64 });
  return interaction.editReply(result(r, lang));
}

module.exports = { PRIZES, PREFIX, scenarios, read, pick, begin, answer, question, result, handleButton };
