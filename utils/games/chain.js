'use strict';
// سلسلة كلمات — word chain. Each word must start with the last letter of the previous one.
// Turn by turn; a missed turn (time out) knocks the player out and the last one standing wins.
// Alone: keep the chain going as long as you can (a long enough chain counts as a win).
// The command word picks the words: .سلسلة = Arabic words, .chain = English words (s.options.words, set in index.js).

const { EmbedBuilder } = require('discord.js');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const cfg = require('./config.js');
const rules = require('./categoryRules.js');
const { foldLetters, isArabicOnly } = require('./arabic.js');

const c = cfg.chain;
const STARTERS_EN = ['ocean', 'garden', 'rocket', 'planet', 'castle', 'winter', 'dragon', 'silver', 'forest', 'mountain', 'summer', 'bridge', 'island', 'thunder', 'lantern', 'pirate'];

// English words: npm an-array-of-english-words 2.0.0 (MIT, data/ENWORDS-LICENSE.txt), read on the first English chain.
let english = null;
function isEnglishWord(w) {
  if (!english) english = new Set(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'data', 'enwords.txt.gz'))).toString().split('\n'));
  return english.has(w);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const STARTERS = ['سماء', 'كتاب', 'بحر', 'قمر', 'نهر', 'وردة', 'مدينة', 'شجرة', 'طائر', 'جبل', 'صحراء', 'مطر', 'نجمة', 'بيت', 'سفينة', 'حديقة'];

/** The word as a folded key without «ال» (what the game compares). */
const keyOf = (w) => rules.keyOf(w);

/** The letter the NEXT word must start with: the last letter, skipping a final ة / ء. */
function lastLetter(word) {
  const letters = [...String(word).replace(/ة/g, '').replace(/ء/g, '')];
  return [...foldLetters(letters.join('')).replace(/\s/g, '')].pop() || '';
}
const firstLetterOf = (word) => [...keyOf(word)][0] || '';

/** The English version of check(). */
function checkEnglish(typed, need, used) {
  const key = String(typed || '').trim().toLowerCase();
  if (!/^[a-z]{1,20}$/.test(key)) return { ok: false, why: 'ignore' };
  if (key.length < 3) return { ok: false, why: 'short' };
  if (key[0] !== need) return { ok: false, why: 'letter' };
  if (used.has(key)) return { ok: false, why: 'used' };
  if (!isEnglishWord(key)) return { ok: false, why: 'unknown' };
  return { ok: true, key };
}

/** → { ok:true, key } or { ok:false, why } for `typed` as the answer to `need` (letter) with `used` keys. */
function check(typed, need, used) {
  const text = String(typed || '').trim();
  if (!text || /\s/.test(text) || [...text].length > 20 || !isArabicOnly(text)) return { ok: false, why: 'ignore' };
  const key = keyOf(text);
  if ([...key].length < 3) return { ok: false, why: 'short' };
  if (firstLetterOf(text) !== need) return { ok: false, why: 'letter' };
  if (used.has(key)) return { ok: false, why: 'used' };
  if (!rules.isRealWord(text)) return { ok: false, why: 'unknown' };
  return { ok: true, key };
}

function turnMs(n) { return Math.max(c.minTurnMs, c.turnMs - n * c.speedUpMs); }

async function start(s) {
  const en = s.options.words === 'en';
  const list = en ? STARTERS_EN : STARTERS;
  const start = list[Math.floor(Math.random() * list.length)];
  const lastOf = en ? (w) => w.toLowerCase().slice(-1) : lastLetter;
  const order = [...s.ids];
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const alive = new Set(order);
  const solo = order.length === 1;
  const used = new Set([en ? start : keyOf(start)]);
  let need = lastOf(start);
  let words = 0, turn = 0, prev = start;
  s.data.current = null;
  s.data.words = 0;

  await s.channel.send({ content: s.T(
    `🔗 **Word chain** — each word starts with the last letter of the previous one · ${solo ? 'play alone and make the chain as long as you can' : 'too slow and you are out; the last player wins'}\n-# The words are **${en ? 'English' : 'Arabic'}** (at least 3 letters, no repeats).\nFirst word: **${start}**`,
    `🔗 **سلسلة كلمات** — كل كلمة تبدأ بآخر حرف من الكلمة السابقة · ${solo ? 'العب وحدك واجعل السلسلة أطول ما يمكن' : 'من يتأخر يخرج، وآخر لاعب يفوز'}\n-# كلمات **${en ? 'إنجليزية' : 'عربية'}** من 3 حروف على الأقل، بدون تكرار.\nالكلمة الأولى: **${start}**`), allowedMentions: { parse: [] } });
  await sleep(c.introMs || 2500);

  while (s.status === 'running' && (solo || alive.size > 1) && words < c.maxWords) {
    const who = order[turn % order.length];
    turn++;
    if (!alive.has(who)) continue;
    const ms = turnMs(words);
    const cur = { player: who, need, resolved: false, word: null, done: null };
    const finished = new Promise(res => { cur.done = res; });
    s.data.current = cur;
    s.data.used = used;
    await s.channel.send({ content: s.mention(who), embeds: [new EmbedBuilder().setColor(0x5865F2).setDescription(s.T(
      `🎯 ${s.mention(who)}'s turn\nType a word that starts with **${en ? need.toUpperCase() : need}**  (after «${prev}»)\n⏱️ ${Math.round(ms / 1000)} seconds`,
      `🎯 دور ${s.mention(who)}\nاكتب كلمة تبدأ بحرف **${en ? need.toUpperCase() : need}**  (بعد «${prev}»)\n⏱️ ${Math.round(ms / 1000)} ثانية`))], allowedMentions: { users: [who] } }).catch(() => {});
    const t = setTimeout(() => cur.done(), ms);
    s.timers.add(t);
    await finished;
    clearTimeout(t); s.timers.delete(t);
    s.data.current = null;
    if (s.status !== 'running') return;

    if (cur.word) {
      words++; s.data.words = words;
      used.add(cur.key);
      prev = cur.word;
      need = lastOf(cur.word) || firstLetterOf(cur.word);
    } else {
      alive.delete(who);
      await s.channel.send({ content: s.T(`⌛ ${s.mention(who)} ran out of time and is out!${solo ? ` Your chain: **${words}** words.` : ''}`, `⌛ ${s.mention(who)} تأخر وخرج من اللعبة!${solo ? ` سلسلتك: **${words}** كلمة.` : ''}`), allowedMentions: { parse: [] } });
      if (solo) break;
      await sleep(1200);
    }
  }

  let winners;
  if (solo) winners = words >= c.soloWinAt ? order : [];
  else winners = alive.size === 1 ? [...alive] : [...alive];                     // reached the word cap: the survivors share it
  const fin = await s.finish({ winners, active: order.filter(id => s.players.get(id).active) });
  if (!fin) return;
  await s.channel.send({
    embeds: [new EmbedBuilder().setColor(0x57F287).setTitle(s.T('🏁 The chain is over', '🏁 انتهت السلسلة'))
      .setDescription(`${s.T(`🔗 Chain length: **${words}** words`, `🔗 طول السلسلة: **${words}** كلمة`)}\n\n${winners.length ? `🏆 ${winners.map(i => `<@${i}>`).join(s.T(' & ', ' و '))}` : s.T('No winner', 'لا يوجد فائز')}${solo && !winners.length ? s.T(`\n-# You need at least ${c.soloWinAt} words to win alone.`, `\n-# تحتاج ${c.soloWinAt} كلمات على الأقل لتفوز وحدك.`) : ''}${fin.noteText}`)],
    allowedMentions: { parse: [] },
  });
}

// Only the player whose turn it is matters. Valid → accepted at once; a wrong word gets a ❌ and he can try again.
function onMessage(s, message) {
  const cur = s.data.current;
  if (!cur || cur.resolved || s.status !== 'running') return;
  if (message.author.id !== cur.player) return;
  const r = (s.options.words === 'en' ? checkEnglish : check)(message.content, cur.need, s.data.used || new Set());
  if (r.ok) {
    s.markActive(cur.player);
    cur.resolved = true; cur.word = String(message.content).trim(); cur.key = r.key;
    message.react('✅').catch(() => {});
    cur.done();
  } else if (r.why !== 'ignore') {
    message.react(r.why === 'used' ? '♻️' : '❌').catch(() => {});
  }
}

module.exports = {
  type: 'chain', title: 'سلسلة كلمات', titleEn: 'Word chain', emoji: '🔗', min: c.min, max: c.max,
  blurb: 'كل كلمة تبدأ بآخر حرف من الكلمة السابقة. من يتأخر يخرج، وآخر لاعب يفوز!',
  blurbEn: 'Each word starts with the last letter of the one before. Too slow and you are out — last player wins!',
  start, onMessage, check, checkEnglish, lastLetter,
  lobbyRules: (s) => {
    const en = s.options.words === 'en';
    return s.T(
      [`${en ? 'English' : 'Arabic'} words of 3+ letters, no repeats`, 'Too slow and you are out — the last player wins'],
      [`كلمات ${en ? 'إنجليزية' : 'عربية'} من 3 حروف على الأقل، بدون تكرار`, 'من يتأخر يخرج، وآخر لاعب يفوز']);
  },
};
