'use strict';
// The Mafia vote result, shown the way Among Us does it: every player who was alive, and under
// each one the people who voted against them. Skipped votes and players who did not vote get their
// own row. Votes are secret until this is posted.
// Without canvas, or if drawing fails, the same information is sent as a text embed.

const { EmbedBuilder } = require('discord.js');
const R = require('../ui/render');
const scoreCard = require('./scoreCard.js');
const { emojiImg } = require('../ui/embedCard');

const { C, W, PAD, IN } = scoreCard;
const OUT = '#ff5a5f';
const GAP = 12, CG = 18;
const BIG = 72;                       // the player's own picture
const CELL = 78, CELL_H = 76, SMALL = 46;   // one voter: a small picture with the name under it

/**
 * votes: Map(voter → target | 'skip'); alive: everyone who could vote.
 * → { players: [{ id, voters }] most votes first, skipped: [ids], silent: [ids] }
 */
function group(alive, votes) {
  const players = alive.map(id => ({ id, voters: alive.filter(v => votes.get(v) === id) }));
  players.sort((a, b) => b.voters.length - a.voters.length);     // stable: ties keep the lobby order
  return { players, skipped: alive.filter(v => votes.get(v) === 'skip'), silent: alive.filter(v => !votes.has(v)) };
}

/** people: Map(id → { name, avatar }). → Buffer | null */
async function render({ title, subtitle, groups, out, people, lang = 'ar', labels }) {
  if (!R.available()) return null;
  const rtl = lang === 'ar';
  const dir = rtl ? -1 : 1;
  const x0 = PAD + IN, innerW = W - PAD * 2 - IN * 2;
  const cols = groups.players.length > 5 ? 2 : 1;
  const cw = (innerW - CG * (cols - 1)) / cols;
  const textX = 18 + BIG + 16;        // where the name and the voters start, from the reading side
  const perLine = (w) => Math.max(1, Math.floor((w - textX - 12) / CELL));
  const heightOf = (n, w) => (n ? 58 + Math.ceil(n / perLine(w)) * CELL_H + 8 : BIG + 24);

  // Lay everything out first, so the picture is exactly as tall as it needs to be.
  const { g: mg } = R.newCard(10, 10);
  let y = scoreCard.header(mg, { title, subtitle, rtl });
  const boxes = [];
  for (let i = 0; i < groups.players.length; i += cols) {
    const line = groups.players.slice(i, i + cols);
    const h = Math.max(...line.map(p => heightOf(p.voters.length, cw)));
    line.forEach((p, k) => boxes.push({ ...p, x: rtl ? x0 + innerW - (k + 1) * cw - k * CG : x0 + k * (cw + CG), y, w: cw, h }));
    y += h + GAP;
  }
  for (const [key, ids] of [['skip', groups.skipped], ['silent', groups.silent]]) {
    if (!ids.length) continue;
    const h = heightOf(ids.length, innerW);
    boxes.push({ key, voters: ids, x: x0, y, w: innerW, h });
    y += h + GAP;
  }
  const H = Math.ceil(y - GAP + 34 + PAD);

  const { c, g } = R.newCard(W, H);
  scoreCard.panel(g, H);
  scoreCard.header(g, { title, subtitle, rtl, emoji: await emojiImg('🗳️') });
  const icon = { skip: await emojiImg('⏭️'), silent: await emojiImg('💤') };

  for (const b of boxes) {
    const isOut = !!b.id && b.id === out;
    R.fillRR(g, b.x, b.y, b.w, b.h, 22, isOut ? R.rgba(OUT, 0.16) : C.card, isOut ? R.rgba(OUT, 0.7) : C.faint, isOut ? 3 : 1.5);
    const start = rtl ? b.x + b.w : b.x;
    const cx = start + dir * (18 + BIG / 2);
    const cy = b.y + 12 + BIG / 2;
    const align = rtl ? 'right' : 'left';
    if (b.id) R.avatar(g, people.get(b.id).avatar, cx, cy, BIG, { ring: isOut ? OUT : 'rgba(255,255,255,0.35)', ringW: 4, label: people.get(b.id).name });
    else if (icon[b.key]) R.drawEmoji(g, icon[b.key], cx - 24, cy - 24, 48);

    const nameX = start + dir * textX;
    const n = b.voters.length;
    const count = b.id && n ? String(n) : '';
    if (count) R.text(g, count, rtl ? b.x + 20 : b.x + b.w - 20, b.y + 42, { size: 32, bold: true, color: isOut ? OUT : C.accent, align: rtl ? 'left' : 'right' });
    R.text(g, b.id ? people.get(b.id).name : labels[b.key], nameX, n ? b.y + 40 : cy + 10,
      { size: 28, bold: true, color: b.id ? C.text : C.muted, align, maxW: b.w - textX - (count ? 72 : 20) });

    const per = perLine(b.w);
    b.voters.forEach((v, i) => {
      const vx = nameX + dir * ((i % per) * CELL + CELL / 2 - 4);
      const vy = b.y + 58 + Math.floor(i / per) * CELL_H + SMALL / 2;
      R.avatar(g, people.get(v).avatar, vx, vy, SMALL, { ring: 'rgba(255,255,255,0.35)', ringW: 2, label: people.get(v).name });
      R.text(g, people.get(v).name, vx, vy + SMALL / 2 + 19, { size: 16, color: C.muted, align: 'center', maxW: CELL - 8 });
    });
  }
  return c.toBuffer('image/webp', 92);
}

/** Text version (used when the picture can't be drawn). */
function textVotes(s, groups, labels) {
  const who = (ids) => ids.map(i => s.mention(i)).join(' ');
  const lines = groups.players.filter(p => p.voters.length).map(p => `${s.mention(p.id)} (**${p.voters.length}**) ← ${who(p.voters)}`);
  if (groups.skipped.length) lines.push(`⏭️ ${labels.skip}: ${who(groups.skipped)}`);
  if (groups.silent.length) lines.push(`💤 ${labels.silent}: ${who(groups.silent)}`);
  return lines.join('\n');
}

/** Posts who voted for whom. out = the player voted out, or null. */
async function sendVotes(s, { alive, votes, out, day }) {
  const groups = group(alive, votes);
  const labels = { skip: s.T('Skipped', 'تخطّوا التصويت'), silent: s.T('Did not vote', 'لم يصوّتوا') };
  const title = s.T('Voting results', 'نتائج التصويت');
  const base = { allowedMentions: { parse: [] } };
  let buf = null;
  try {
    const people = new Map((await scoreCard.rowsFor(s, alive.map(id => ({ id })))).map(p => [p.id, p]));
    buf = await render({ title, subtitle: s.T(`Day ${day}`, `النهار ${day}`), groups, out, people, lang: s.lang, labels });
  } catch (err) { console.error('[Party] vote picture failed:', err.message); }
  if (buf) return s.channel.send({ ...base, files: [{ attachment: buf, name: 'votes.webp' }] });
  return s.channel.send({ ...base, embeds: [new EmbedBuilder().setColor(0xED4245).setTitle(`🗳️ ${title}`).setDescription(textVotes(s, groups, labels))] });
}

module.exports = { group, render, textVotes, sendVotes };
