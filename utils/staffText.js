'use strict';
// How staff messages and logs look: always real text (never a picture), always English, so they stay searchable.
//
//   card({ title, color, lines: [['Member', '<@…>'], …], text, footer }) → an embed
//   ok(...) / fail('…') → a ready reply payload

const { EmbedBuilder } = require('discord.js');

const COLORS = { red: 0xE74C3C, green: 0x2ECC71, orange: 0xE67E22, blue: 0x3498DB, purple: 0x9B59B6, grey: 0x95A5A6, yellow: 0xF1C40F };
const clip = (v, max = 1000) => { const s = String(v == null ? '' : v); return s.length > max ? s.slice(0, max - 1) + '…' : s; };
/** "<@id> `id`": clickable, and the ID stays findable after the member leaves. */
const who = (id) => `<@${id}> \`${id}\``;

function card({ title, color = COLORS.blue, lines = [], text = '', footer = '', time = true }) {
  const body = lines.filter((l) => l && l[1] !== '' && l[1] != null).map(([k, v]) => `**${k}** · ${clip(v)}`);
  const embed = new EmbedBuilder().setColor(color).setTitle(clip(title, 256))
    .setDescription([text, body.join('\n')].filter(Boolean).join('\n\n').slice(0, 4096) || '\u200b');
  if (footer) embed.setFooter({ text: clip(footer, 2048) });
  if (time) embed.setTimestamp();
  return embed;
}

const reply = (opts) => ({ content: null, embeds: [card({ time: false, ...opts })], allowedMentions: { parse: [] } });
const fail = (content) => ({ content: `❌ ${content}`, allowedMentions: { parse: [] } });

/** Log fields ({ name, value }) → the same "Label · value" lines. */
const fromFields = (fields) => fields.map((f) => [f.name, f.value]);

module.exports = { COLORS, card, reply, fail, who, clip, fromFields };
