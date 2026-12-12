'use strict';
// خمّن الدولة — guess the country from its flag, or from its capital.
// Players type the answer in the channel; the first correct one takes the round.

const { EmbedBuilder } = require('discord.js');
const cfg = require('./config.js');
const { FLAGGABLE, COUNTRIES, matches, pick } = require('./countries.js');

const g = cfg.guess;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function questions(mode, rounds, rng = Math.random) {
  // Capital mode skips countries whose capital is shared (القدس, فيكتوريا).
  const capCount = new Map();
  for (const c of COUNTRIES) capCount.set(c.capEn, (capCount.get(c.capEn) || 0) + 1);
  const pool = (mode === 'capital' ? COUNTRIES.filter(c => capCount.get(c.capEn) === 1) : FLAGGABLE);
  const easy = pool.filter(c => c.easy);
  const hard = pool.filter(c => !c.easy);
  // Mostly well-known countries, a few harder ones near the end.
  const nHard = Math.floor(rounds / 3);
  const picked = [...pick(easy, rounds - nHard, rng), ...pick(hard, nHard, rng)];
  return pick(picked, picked.length, rng);   // shuffle together
}

const maskOf = (name) => [...name].map(ch => (ch === ' ' ? '   ' : '﹏')).join(' ');
const { CONTINENTS_EN } = require('./countries.js');
/** «مصر · Egypt» — the answer always shows both names, the game's language first. */
const bothNames = (s, c) => (s.lang === 'en' ? `${c.en} · ${c.ar}` : `${c.ar} · ${c.en}`);
const firstOf = (name, lang) => (lang === 'ar' && name.startsWith('ال') ? name.slice(2, 3) : [...name][0]);

function promptEmbed(s, q, n, total, hint) {
  const c = q.country;
  const T = (en, ar) => s.T(en, ar);
  const e = new EmbedBuilder().setColor(0xFEE75C).setTitle(T(`🌍 Round ${n}/${total}`, `🌍 الجولة ${n}/${total}`));
  if (s.options.mode === 'capital') {
    e.setDescription(T(`🏛️ **${c.capEn}** is the capital of which country?\n\nType the country in the chat (English or Arabic)!`, `🏛️ **${c.capAr}** هي عاصمة أي دولة؟\n\nاكتب اسم الدولة في الشات (عربي أو إنجليزي)!`));
  } else {
    e.setDescription(T(`# ${c.flag}\nWhich country is this? Type it in the chat (English or Arabic)!`, `# ${c.flag}\nما اسم هذه الدولة؟ اكتبها في الشات (عربي أو إنجليزي)!`));
  }
  if (hint) {
    const name = s.lang === 'en' ? c.en : c.ar;
    const letters = [...name].filter(x => x !== ' ').length;
    e.addFields({ name: T('💡 Hint', '💡 تلميح'), value: T(
      `Continent: **${CONTINENTS_EN[c.continent]}**\nName: ${maskOf(name)}  (${letters} letters)\nStarts with **${firstOf(name, 'en')}**`,
      `القارة: **${c.continentAr}**\nالاسم: ${maskOf(name)}  (${letters} حروف)\nيبدأ بحرف **${firstOf(name, 'ar')}**`) });
  }
  e.setFooter({ text: T(`You have ${Math.round(g.roundMs / 1000)} seconds`, `لديك ${Math.round(g.roundMs / 1000)} ثانية`) });
  return e;
}

function scoreboard(s) {
  const rows = s.ids.map(id => ({ id, pts: s.data.scores.get(id) || 0 })).sort((a, b) => b.pts - a.pts);
  return rows.map((r, i) => `${['🥇', '🥈', '🥉'][i] || '▫️'} ${s.mention(r.id)} — **${r.pts}**`).join('\n');
}

async function start(s) {
  const mode = s.options.mode || 'flag';
  const rounds = s.options.rounds || g.rounds;
  s.options.mode = mode;
  s.data.scores = new Map(s.ids.map(id => [id, 0]));
  s.data.current = null;
  const qs = questions(mode, rounds).map(country => ({ country }));

  await s.channel.send({ content: s.T(`🌍 **Guess the country** — ${mode === 'capital' ? 'from the capital' : 'from the flag'} · ${rounds} rounds · the first right answer takes the point! (English or Arabic)`, `🌍 **خمّن الدولة** — ${mode === 'capital' ? 'من العاصمة' : 'من العلم'} · ${rounds} جولات · أول إجابة صحيحة تأخذ النقطة! (عربي أو إنجليزي)`), allowedMentions: { parse: [] } });
  await sleep(2500);

  for (let i = 0; i < qs.length; i++) {
    if (s.status !== 'running') return;
    const q = qs[i];
    const cur = { q, resolved: false, winner: null, done: null };
    const finished = new Promise(res => { cur.done = res; });
    s.data.current = cur;

    const msg = await s.channel.send({ embeds: [promptEmbed(s, q, i + 1, qs.length, false)] });
    const hintTimer = setTimeout(() => { if (!cur.resolved) msg.edit({ embeds: [promptEmbed(s, q, i + 1, qs.length, true)] }).catch(() => {}); }, g.hintAfterMs);
    const endTimer = setTimeout(() => cur.done(), g.roundMs);
    s.timers.add(hintTimer); s.timers.add(endTimer);

    await finished;
    clearTimeout(hintTimer); clearTimeout(endTimer);
    s.timers.delete(hintTimer); s.timers.delete(endTimer);
    s.data.current = null;
    if (s.status !== 'running') return;

    if (cur.winner) {
      s.data.scores.set(cur.winner, (s.data.scores.get(cur.winner) || 0) + 1);
      const cap = s.options.mode === 'capital' ? '' : s.T(` — capital: ${q.country.capEn}`, ` — العاصمة: ${q.country.capAr}`);
      await s.channel.send({ content: s.T(`✅ ${s.mention(cur.winner)} got it: **${bothNames(s, q.country)}** ${q.country.flag}  (+1)${cap}`, `✅ ${s.mention(cur.winner)} أجاب صحيحًا: **${bothNames(s, q.country)}** ${q.country.flag}  (+1)${cap}`), allowedMentions: { parse: [] } });
    } else {
      await s.channel.send({ content: s.T(`⌛ Time's up! The answer: **${bothNames(s, q.country)}** ${q.country.flag}`, `⌛ انتهى الوقت! الجواب: **${bothNames(s, q.country)}** ${q.country.flag}`), allowedMentions: { parse: [] } });
    }
    if ((i + 1) % 4 === 0 && i + 1 < qs.length) {
      await s.channel.send({ embeds: [new EmbedBuilder().setColor(0x5865F2).setTitle(s.T('📊 Scores so far', '📊 النتائج حتى الآن')).setDescription(scoreboard(s))], allowedMentions: { parse: [] } });
    }
    await sleep(2500);
  }

  // Results
  const top = Math.max(0, ...s.data.scores.values());
  const winners = top > 0 ? s.ids.filter(id => (s.data.scores.get(id) || 0) === top) : [];
  const board = scoreboard(s);
  const fin = await s.finish({ winners, active: s.ids.filter(id => s.players.get(id).active) });
  if (!fin) return;
  await s.channel.send({
    embeds: [new EmbedBuilder().setColor(0x57F287).setTitle(s.T('🏁 Game over', '🏁 انتهت اللعبة'))
      .setDescription(`${board}\n\n${winners.length ? `🏆 ${winners.map(i => `<@${i}>`).join(s.T(' & ', ' و '))}` : s.T('No winner', 'لا يوجد فائز')}${fin.noteText}`)],
    allowedMentions: { parse: [] },
  });
}

// Every message in the channel while a round is open.
function onMessage(s, message) {
  const cur = s.data.current;
  if (!cur || cur.resolved || s.status !== 'running') return;
  if (!s.players.has(message.author.id)) return;
  const text = (message.content || '').trim();
  if (!text || text.length > 60) return;
  s.markActive(message.author.id);
  if (!matches(cur.q.country, text)) return;
  cur.resolved = true;
  cur.winner = message.author.id;
  message.react('✅').catch(() => {});
  cur.done();
}

module.exports = {
  type: 'guess', title: 'خمّن الدولة', titleEn: 'Guess the country', emoji: '🌍', min: g.min, max: g.max,
  blurb: 'تظهر أعلام (أو عواصم) وعلى اللاعبين تخمين الدولة بأسرع ما يمكن. الأكثر نقاطًا يفوز!',
  blurbEn: 'Flags (or capitals) appear and players race to name the country — in English or Arabic. Most points wins!',
  start, onMessage, questions,
};
