'use strict';
// Shared engine for the "first correct answer wins the round" games (typing race, math race).
// A game supplies makeRound(index) → { prompt (embed description), accept(text, elapsedMs) → bool, reveal (text shown when nobody wins) }.

const { EmbedBuilder } = require('discord.js');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const scoreCard = require('./scoreCard.js');
const standings = (s) => s.ids.map(id => ({ id, points: s.data.scores.get(id) || 0 })).sort((a, b) => b.points - a.points);
function scoreboard(s) { return scoreCard.textBoard(s, standings(s)); }

// makeRound(index, total, session) — the session is passed so a game never shares state between two channels.
function makeRace({ type, title, titleEn, emoji, color, blurb, blurbEn, c, intro, introEn, makeRound }) {
  async function start(s) {
    const rounds = s.options.rounds || c.rounds;
    s.data.scores = new Map(s.ids.map(id => [id, 0]));
    s.data.current = null;
    await s.channel.send({ content: s.T(`${emoji} **${titleEn || title}** — ${rounds} rounds · ${introEn || intro}`, `${emoji} **${title}** — ${rounds} جولات · ${intro}`), allowedMentions: { parse: [] } });
    await sleep(c.introMs || 2500);

    for (let i = 0; i < rounds; i++) {
      if (s.status !== 'running') return;
      const q = makeRound(i, rounds, s);
      const cur = { q, startedAt: 0, resolved: false, winner: null, done: null };
      const finished = new Promise(res => { cur.done = res; });
      const sent = await s.channel.send({ embeds: [new EmbedBuilder().setColor(color).setTitle(s.T(`${emoji} Round ${i + 1}/${rounds}`, `${emoji} الجولة ${i + 1}/${rounds}`)).setDescription(q.prompt).setFooter({ text: s.T(`You have ${Math.round(c.roundMs / 1000)} seconds`, `لديك ${Math.round(c.roundMs / 1000)} ثانية`) })] }).catch(() => null);
      if (!sent) { await sleep(1500); continue; }        // the prompt never showed: nobody can answer it
      cur.startedAt = Date.now();
      s.data.current = cur;
      const t = setTimeout(() => cur.done(), c.roundMs);
      s.timers.add(t);
      await finished;
      clearTimeout(t); s.timers.delete(t);
      s.data.current = null;
      if (s.status !== 'running') return;

      if (cur.winner) {
        s.data.scores.set(cur.winner, (s.data.scores.get(cur.winner) || 0) + 1);
        const secs = ((cur.at - cur.startedAt) / 1000).toFixed(1);
        await s.channel.send({ content: s.T(`✅ ${s.mention(cur.winner)} was fastest! (${secs} s) (+1)`, `✅ ${s.mention(cur.winner)} الأسرع! (${secs} ثانية) (+1)`), allowedMentions: { parse: [] } });
      } else {
        await s.channel.send({ content: `${s.T("⌛ Time's up!", '⌛ انتهى الوقت!')} ${q.reveal}`, allowedMentions: { parse: [] } });
      }
      await sleep(c.pauseMs || 2000);
    }

    const top = Math.max(0, ...s.data.scores.values());
    const winners = top > 0 ? s.ids.filter(id => (s.data.scores.get(id) || 0) === top) : [];
    const list = standings(s);
    const fin = await s.finish({ winners, active: s.ids.filter(id => s.players.get(id).active) });
    if (!fin) return;
    await scoreCard.sendScores(s, { title: s.T('Game over', 'انتهت اللعبة'), subtitle: s.title, emoji: '🏁', list, content: `${scoreCard.winnersLine(s, winners)}${fin.noteText}` });
  }

  // Synchronous on purpose: two answers in the same instant are handled strictly in arrival order.
  function onMessage(s, message) {
    const cur = s.data.current;
    if (!cur || cur.resolved || s.status !== 'running') return;
    if (!s.players.has(message.author.id)) return;
    const text = String(message.content || '').trim();
    if (!text || text.length > 200) return;
    const now = Date.now();
    s.markActive(message.author.id);                    // trying counts as taking part (the event credit), even when wrong
    if (!cur.q.accept(text, now - cur.startedAt)) return;
    cur.resolved = true; cur.winner = message.author.id; cur.at = now;
    message.react('✅').catch(() => {});
    cur.done();
  }

  return { type, title, titleEn, emoji, min: c.min, max: c.max, blurb, blurbEn, start, onMessage };
}

module.exports = { makeRace, scoreboard };
