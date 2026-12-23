'use strict';
// Embed maker: turns a list of blocks into a Discord message.
//
// Discord has two kinds of message and neither does everything:
//   'card'   (Components V2)  pictures and spacing anywhere, but no side-by-side columns
//   'embed'  (classic embeds) up to 3 columns per row, but only ONE full picture per embed, always at its bottom
// A post with columns is sent as classic embeds, and a new embed starts whenever the order of the blocks needs it.
// Everything else is sent as one card.
const { MessageFlags } = require('discord.js');
const images = require('./images.js');
const store = require('./store.js');
const { hasSizes, direction, title, body: bodyText, heading, column } = require('./text.js');

const BLANK = '\u200b';
const RULE = '─'.repeat(24);
const LIMITS = { card: { components: 40, chars: 4000 }, embed: { embeds: 10, chars: 6000 }, files: 10 };

const modeOf = (blocks) => (blocks.some(b => b.type === 'column') ? 'embed' : 'card');
const small = (text) => direction(text).split('\n').map(l => (l.trim() ? `-# ${l}` : BLANK)).join('\n');
const length = (s) => (s ? s.length : 0);

/** Every component in a tree counts towards Discord's limit of 40. */
const countComponents = (list) => list.reduce((n, c) => n + 1 + countComponents(c.components || []) + (c.accessory ? 1 : 0), 0);

async function pictureOf(b) {
  return b.type === 'side' ? b.files[0] : images.layout(b.files, b.size, b.align);
}

async function card(blocks, color, use) {
  const inner = [];
  for (const b of blocks) {
    if (b.type === 'text') inner.push({ type: 10, content: heading(b) });
    else if (b.type === 'footer') inner.push({ type: 10, content: small(b.text) });
    else if (b.type === 'space') inner.push({ type: 14, divider: false, spacing: b.big ? 2 : 1 });
    else if (b.type === 'line') inner.push({ type: 14, divider: true, spacing: 1 });
    else if (b.type === 'image') inner.push({ type: 12, items: [{ media: { url: use(await pictureOf(b)) } }] });
    else if (b.type === 'side') inner.push({ type: 9, components: [{ type: 10, content: heading(b) }], accessory: { type: 11, media: { url: use(await pictureOf(b)) } } });
  }
  const container = { type: 17, components: inner };
  if (color != null) container.accent_color = color;
  return { components: inner.length ? [container] : [] };
}

async function embeds(blocks, color, use) {
  const list = [];
  let cur = null, stage = 0;            // 0 = text, 1 = columns, 2 = picture, 3 = footer: an embed can only move forward
  const fresh = () => { cur = color != null ? { color } : {}; list.push(cur); stage = 0; };
  const field = (name, value, inline) => { (cur.fields = cur.fields || []).push({ name: name || BLANK, value: value || BLANK, inline }); stage = 1; };
  const room = () => (cur && cur.fields ? cur.fields.length : 0) < 25;
  const describe = (text) => {
    if (!cur || stage > 0 || length(cur.description) + text.length + 1 > 4096) fresh();
    cur.description = cur.description ? `${cur.description}\n${text}` : text;
  };

  for (const b of blocks) {
    if (b.type === 'text') {
      if (cur && stage === 1 && room() && !hasSizes(b) && heading(b).length <= 1024) field(BLANK, heading(b), false);   // with sizes: a new embed
      else describe(heading(b));
    } else if (b.type === 'column') {
      if (!cur || stage > 1 || !room()) fresh();
      if (b.icon) field(b.icon, column(b), true);
      else field(b.title && title(b.title), b.text && bodyText(b.text, true), true);
    } else if (b.type === 'space') {
      const n = b.big ? 2 : 1;
      if (cur && stage === 0) describe(Array(n).fill(BLANK).join('\n'));
      else if (cur && stage === 1 && room()) field(BLANK, Array(n).fill(BLANK).join('\n'), false);
      // after a picture or a footer the next embed already leaves a gap
    } else if (b.type === 'line') {
      if (cur && stage === 1 && room()) field(BLANK, RULE, false); else describe(RULE);
    } else if (b.type === 'image') {
      if (!cur || stage > 1) fresh();
      cur.image = { url: use(await pictureOf(b)) };
      stage = 2;
    } else if (b.type === 'side') {
      fresh();
      cur.description = heading(b);
      cur.thumbnail = { url: use(await pictureOf(b)) };
    } else if (b.type === 'footer') {
      if (cur && stage < 3) { cur.footer = { text: direction(b.text) }; stage = 3; } else describe(small(b.text));
    }
  }
  return { embeds: list };
}

/** { mode, body, files, chars } for a list of blocks. `body` is { components } or { embeds }. */
async function compile(blocks, color) {
  const mode = modeOf(blocks);
  const names = new Set();
  const use = (name) => { names.add(name); return `attachment://${name}`; };   // the same picture used twice is sent once
  const body = await (mode === 'card' ? card : embeds)(blocks, color, use);
  // Boxes under each other must have the same width, and only a picture sets the width of a box.
  if (mode === 'embed' && body.embeds.length > 1 && names.size < LIMITS.files) {
    const bare = body.embeds.filter(e => !e.image);
    if (bare.length) { const url = use(await images.spacer()); for (const e of bare) e.image = { url }; }
  }
  const files = [...names].map(name => ({ attachment: store.filePath(name), name }));
  const chars = mode === 'card'
    ? body.components.flatMap(c => c.components).flatMap(c => (c.type === 9 ? c.components : [c])).reduce((n, c) => n + length(c.content), 0)
    : body.embeds.reduce((n, e) => n + length(e.description) + length(e.footer && e.footer.text) + (e.fields || []).reduce((m, f) => m + f.name.length + f.value.length, 0), 0);
  return { mode, body, files, chars };
}

/** What stops this post from being sent, in words, or null when it is fine. */
function problem({ mode, body, files, chars }) {
  if (files.length > LIMITS.files) return `This post has ${files.length} different pictures. Discord allows ${LIMITS.files} in one message.`;
  if (mode === 'card') {
    if (chars > LIMITS.card.chars) return `The text is ${chars} characters. Discord allows ${LIMITS.card.chars} in one post.`;
    if (countComponents(body.components) > LIMITS.card.components) return 'There are too many parts for one post. Please split it into two.';
  } else {
    if (chars > LIMITS.embed.chars) return `The text is ${chars} characters. Discord allows ${LIMITS.embed.chars} in one post with columns.`;
    if (body.embeds.length > LIMITS.embed.embeds) return `This needs ${body.embeds.length} embeds. Discord allows ${LIMITS.embed.embeds} in one post.`;
  }
  return null;
}

/** The message to send. Mentions show as names but never ping. */
function toMessage({ mode, body, files }) {
  return { ...body, files, allowedMentions: { parse: [] }, ...(mode === 'card' ? { flags: MessageFlags.IsComponentsV2 } : {}) };
}

module.exports = { compile, problem, toMessage, modeOf, countComponents, small, RULE, LIMITS };
