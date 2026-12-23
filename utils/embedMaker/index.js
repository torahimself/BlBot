'use strict';
// The embed maker (/embed): an admin builds a post in a private panel and then posts it once. The panel shows the post
// with a ✏️ button beside every part: clicking it opens a form to change, move or remove that part.
// Posts are remembered so they can be edited later; nothing is ever posted at start-up.
//
// customId "emb:<action>:<draftKey>[:<extra>]". A draft key is "n<userId>-<random>" (a new post, one per channel) or
// "e<messageId>-<random>" (editing one). The random part changes every time a panel is opened, so an older panel of the
// same embed stops working instead of showing or changing something else.
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, ChannelSelectMenuBuilder,
  ModalBuilder, LabelBuilder, TextInputBuilder, TextInputStyle, FileUploadBuilder, ChannelType, MessageFlags, PermissionFlagsBits,
} = require('discord.js');
const store = require('./store.js');
const images = require('./images.js');
const { heading, column } = require('./text.js');
const { compile, problem, toMessage, countComponents, small, RULE, LIMITS } = require('./compile.js');

const PREFIX = 'emb:';
const MAX_BLOCKS = 24;                    // the "Place" menu in a form lists them all, and a Discord menu holds 25 lines
const CHANNELS = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread];
const DEFAULT_COLOR = 0xff8a1f;
const V2 = MessageFlags.IsComponentsV2;
const { UserError } = images;

// `about` is shown under each choice in the + Add menu (100 characters at most).
const TYPES = {
  text: { emoji: '📝', name: 'Text', about: 'A title and text across the full width.' },
  image: { emoji: '🖼️', name: 'Image', about: 'Its own row, above or below anything. You choose the size and side.' },
  column: { emoji: '📊', name: 'Column', about: 'A narrow text box. Add 2 or 3 in a row and they sit side by side.' },
  side: { emoji: '📎', name: 'Text + small image', about: 'Text on the left, a small picture on its right.' },
  space: { emoji: '↕️', name: 'Space', about: 'An empty gap between two parts.' },
  line: { emoji: '➖', name: 'Line', about: 'A thin line between two parts.' },
  footer: { emoji: '🔻', name: 'Footer', about: 'Small text at the bottom of the same embed. It is not a separate message.' },
};
const SIZES = [
  ['full', 'center', 'Full width'], ['original', 'center', 'Original shape, no blurred sides'],
  ['medium', 'left', 'Medium, left'], ['medium', 'center', 'Medium, centre'], ['medium', 'right', 'Medium, right'],
  ['small', 'left', 'Small, left'], ['small', 'center', 'Small, centre'], ['small', 'right', 'Small, right'],
];

const isAdmin = (interaction) => !!(interaction.guild && interaction.memberPermissions && interaction.memberPermissions.has(PermissionFlagsBits.Administrator));

// ── drafts ───────────────────────────────────────────────────────────────────
const drafts = () => store.load().drafts;
const token = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
/** Finds the saved draft a panel is opened for and gives it a new key: [key, draft or null]. */
function claim(prefix, fits) {
  const all = drafts(), next = `${prefix}-${token()}`;
  // Before drafts had one per channel, the key had no random part. Such a draft goes to the first panel opened.
  const mine = Object.keys(all).filter(k => k === prefix || (k.startsWith(`${prefix}-`) && fits(all[k])));
  const found = mine.find(k => k !== prefix) || mine[0];
  if (!found) return [next, null];
  const d = all[found];
  delete all[found];
  all[next] = d;
  return [next, d];
}

function emptyDraft(interaction, channelId) {
  return { guildId: interaction.guild.id, channelId, messageId: null, blocks: [], color: DEFAULT_COLOR, nextId: 1 };
}

/** Puts a block where the form's "Place" menu says: "end", "keep", "top", or "after-<block id>". */
function place(d, block, where) {
  const from = d.blocks.findIndex(b => b.id === block.id);
  if (from >= 0) d.blocks.splice(from, 1);
  const after = where.startsWith('after-') ? d.blocks.findIndex(b => b.id === Number(where.slice(6))) : -1;
  const at = after >= 0 ? after + 1 : where === 'top' ? 0 : where === 'keep' && from >= 0 ? from : d.blocks.length;
  d.blocks.splice(at, 0, block);
}

const SPACED = /(?<!<a?):([a-z0-9_](?:[\w ~-]{0,38})[a-z0-9_]):(?!\d)/gi;
/** Emote names in a part that match no emote of the server. */
const unknownEmotes = (b) => (b.type === 'footer' ? [] : [...`${b.title || ''}\n${b.text || ''}`.matchAll(SPACED)].map(m => m[1]).filter(n => /[a-z]/i.test(n)));

/** Names typed as text become real ones: ":emoji:", "@Role name" and "#channel". (Discord has no picker inside a form.) */
function resolveNames(text, guild) {
  const loose = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const swapEmote = (all, name) => {
    const e = guild.emojis.cache.find(x => x.name === name) || guild.emojis.cache.find(x => loose(name) && loose(x.name) === loose(name));
    return e ? `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>` : all;
  };
  // Second round: names typed with spaces, like ":glorp cheer:" for glorp_cheer.
  let out = text.replace(/(?<!<a?):(\w{2,32}):(?!\d)/g, swapEmote).replace(SPACED, swapEmote);
  const swap = (list, sign, tag) => {
    if (!out.includes(sign)) return;
    for (const x of list.sort((a, b) => b.name.length - a.name.length)) out = out.split(sign + x.name).join(`<${tag}${x.id}>`);
  };
  swap([...guild.roles.cache.values()].filter(r => r.id !== guild.id), '@', '@&');
  swap([...guild.channels.cache.values()], '#', '#');
  return out;
}

/** The way back, for the form: "<:pepe:123>" is shown as ":pepe:". Only when typing that gives the same thing again. */
function shortNames(text, guild) {
  const name = (list, id, sign) => { const x = list.get(id); return x && `${sign}${x.name}`; };
  const short = text.replace(/<a?:(\w+):\d+>/g, ':$1:')
    .replace(/<@&(\d+)>/g, (all, id) => name(guild.roles.cache, id, '@') || all)
    .replace(/<#(\d+)>/g, (all, id) => name(guild.channels.cache, id, '#') || all);
  return resolveNames(short, guild) === text ? short : text;
}

// ── emotes ───────────────────────────────────────────────────────────────────
// A form can't hold a live emoji picker, so "::" in a title or text marks a spot, and the panel then asks which
// emote goes there.
const SPOT = /(?<![\w:])::(?![\w:])/;
const PER_MENU = 25;

/** The first spot that still needs an emote: { block, field }, or null. */
function nextSpot(d) {
  for (const block of d.blocks) {
    if (block.type === 'footer') continue;                    // Discord shows no server emotes in a footer
    for (const field of ['icon', 'title', 'text']) if (block[field] && SPOT.test(block[field])) return { block, field };
  }
  return null;
}

/**
 * The emote typed for the top of a column: ":pepe:", "pepe", "::" (pick it from the list) or a normal emoji.
 * Null when it is none of these.
 */
function typedIcon(raw, guild) {
  if (raw === '::') return raw;
  for (const x of [raw, `:${raw}:`]) {
    const icon = resolveNames(x, guild);
    if (!icon.replace(/<a?:\w+:\d+>|\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[0-9#*]\ufe0f?\u20e3|[\ufe0f\u200d\s]/gu, '')) return icon;
  }
  return null;
}
const isUploaded = (icon) => /^<a?:ema?_[0-9a-f]{16}:\d+>$/.test(icon || '');

function emoteNote(b) {
  if (b.unknown) { const n = b.unknown; delete b.unknown; return `⚠️ I found no emote called **${n}** in this server, so please pick one from the list.`; }
  const names = unknownEmotes(b);
  return names.length ? `⚠️ I found no emote called ${names.map(n => `**${n}**`).join(', ')} in this server. Type \`::\` in its place to pick one from the list.`.slice(0, 500) : '';
}

/** Fills a spot with an emote ('' = none). */
function fillSpot({ block, field }, value) {
  const next = { ...block, [field]: block[field].replace(SPOT, () => value).trim() };
  if (block.type === 'column' && column(next).length > 1024) throw new UserError('That column is full, so the emote doesn\'t fit.');
  if (!value && !next.title && !next.text && !next.icon) next.text = '…';       // a part can't be empty
  Object.assign(block, next);
}

const fetched = new Map();                // new emotes don't reach the bot by themselves, so the list is refreshed here
async function refreshEmotes(guild) {
  if (Date.now() - (fetched.get(guild.id) || 0) < 60000) return;
  fetched.set(guild.id, Date.now());
  await guild.emojis.fetch().catch((err) => console.error('[EmbedMaker] could not load the emotes:', err.message));
}

/** The server's emotes that match the search, the last used ones first. */
function emotes(guild, search) {
  const recent = store.load().recent, q = (search || '').toLowerCase();
  const rank = (e) => { const i = recent.indexOf(e.id); return i < 0 ? recent.length : i; };
  return [...guild.emojis.cache.values()].filter(e => e.available !== false && e.name.toLowerCase().includes(q))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** The picker rows, shown instead of the normal controls until every spot is filled. */
function picker(key, d, guild) {
  const list = emotes(guild, d.search), pages = Math.max(1, Math.ceil(list.length / PER_MENU));
  d.emotePage = Math.max(0, Math.min(d.emotePage || 0, pages - 1));
  const shown = list.slice(d.emotePage * PER_MENU, (d.emotePage + 1) * PER_MENU);
  const rows = [];
  if (shown.length) {
    rows.push(row(new StringSelectMenuBuilder().setCustomId(`${PREFIX}emote:${key}:${++menus}`).setPlaceholder(`Choose an emote… (${list.length} in the list)`)
      .addOptions(shown.map(e => new StringSelectMenuOptionBuilder().setValue(e.id).setLabel(e.name).setEmoji({ id: e.id, name: e.name, animated: !!e.animated }))).toJSON()));
  }
  rows.push(row(
    button(key, 'emoteprev', '◀', ButtonStyle.Secondary, d.emotePage === 0),
    button(key, 'emotenext', `▶ Page ${d.emotePage + 1} of ${pages}`, ButtonStyle.Secondary, d.emotePage >= pages - 1),
    button(key, 'emotesearch', d.search ? `🔍 "${cut(d.search, 20)}"` : '🔍 Search', ButtonStyle.Primary),
    button(key, 'emoteskip', 'No emote here')));
  return rows;
}

// ── the panel ────────────────────────────────────────────────────────────────
const plain = (s) => String(s || '').replace(/<a?:\w+:\d+>/g, '').replace(/[*_`#~]/g, '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const sizeName = (b) => SIZES.find(x => x[0] === b.size && (x[0] === 'full' || x[1] === b.align))[2].toLowerCase();
function describeBlock(b, i) {
  const extra = b.type === 'image' ? sizeName(b) : b.type === 'space' ? (b.big ? 'big' : 'small') : plain(b.title || b.text);
  return cut(`${i + 1}. ${TYPES[b.type].name}${extra ? `: ${extra}` : ''}`, 80);
}

const text = (content) => ({ type: 10, content });
const button = (key, action, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(`${PREFIX}${action}:${key}`).setLabel(label).setStyle(style).setDisabled(disabled).toJSON();
const row = (...components) => ({ type: 1, components });

/** Where a column stands: [its number in the row, how many are in that row]. */
function columnSpot(blocks, i) {
  let start = i, end = i;
  while (start > 0 && blocks[start - 1].type === 'column') start--;
  while (end < blocks.length - 1 && blocks[end + 1].type === 'column') end++;
  const at = i - start, rowStart = at - (at % 3);
  return [at - rowStart + 1, Math.min(3, end - start + 1 - rowStart)];
}

const SHOWN = 700;                        // a long text is cut in the panel only, so several parts fit on a page
/** One part of the post as shown in the panel, with its ✏️ button. */
async function editable(key, blocks, i, use) {
  const b = blocks[i];
  const withButton = (content) => ({ type: 9, components: [text(content)], accessory: button(key, `edit-${b.id}`, '✏️ Edit') });
  const shown = { ...b, text: b.text && cut(b.text, SHOWN) };
  const body = heading(shown);
  if (b.type === 'text') return [withButton(body)];
  if (b.type === 'footer') return [withButton(small(cut(b.text, SHOWN)))];
  if (b.type === 'line') return [withButton(RULE)];
  if (b.type === 'space') return [withButton(`-# ↕️ ${b.big ? 'Big' : 'Small'} space`)];
  if (b.type === 'column') {
    const [at, of] = columnSpot(blocks, i);
    const spot = of > 1 ? `Column ${at} of ${of}, side by side in the post` : 'Column (add another one under it to put them side by side)';
    return [withButton([`-# 📊 ${spot}`, b.icon, column(shown)].filter(Boolean).join('\n'))];
  }
  if (b.type === 'side') {
    return [{ type: 9, components: [text(body)], accessory: { type: 11, media: { url: use(b.files[0]) } } }, withButton('-# 📎 Text + small image')];
  }
  return [{ type: 12, items: [{ media: { url: use(await images.layout(b.files, b.size, b.align)) } }] }, withButton(`-# 🖼️ Image, ${sizeName(b)}`)];
}

const charsIn = (list) => list.reduce((n, c) => n + (c.content ? c.content.length : 0) + charsIn(c.components || []), 0);

/** Splits the parts into pages, because Discord allows 40 components and 4,000 characters in one message. */
async function pagesOf(key, d) {
  const pages = [];
  let page = null;
  for (let i = 0; i < d.blocks.length; i++) {
    const files = new Set();
    const parts = await editable(key, d.blocks, i, (name) => { files.add(name); return `attachment://${name}`; });
    const n = countComponents(parts), chars = charsIn(parts);
    if (!page || page.n + n > 24 || page.chars + chars > 2800 || new Set([...page.files, ...files]).size > LIMITS.files) pages.push(page = { parts: [], files: new Set(), n: 0, chars: 0, ids: [] });
    page.parts.push(...parts); page.n += n; page.chars += chars; page.ids.push(d.blocks[i].id);
    files.forEach(f => page.files.add(f));
  }
  return pages;
}

const needsRepost = (d, mode) => !!d.messageId && d.postedMode === 'card' && mode === 'embed';
let menus = 0;                            // a new menu id on every redraw, so the same choice can be picked twice in a row

/** The private panel: a header, the post with an ✏️ button beside every part, and the controls under it. */
async function panel(key, d, note, guild) {
  const spot = nextSpot(d);
  if (spot) { await refreshEmotes(guild); d.focus = spot.block.id; }
  const made = await compile(d.blocks, d.color);
  const bad = problem(made), repost = needsRepost(d, made.mode);
  const pages = await pagesOf(key, d);
  // After adding or changing a part, show the page it is on.
  const focus = pages.findIndex(p => p.ids.includes(d.focus));
  if (focus >= 0) d.page = focus;
  delete d.focus;
  d.page = Math.max(0, Math.min(d.page || 0, pages.length - 1));
  const page = pages[d.page];

  const lines = [d.messageId ? `**Embed maker**: editing your post in <#${d.channelId}>` : `**Embed maker** for <#${d.channelId}>: only you can see this until you post it`];
  if (!d.blocks.length) lines.push('Open **+ Add a part** below and pick what you want. Each part then shows up here with an ✏️ **Edit** button beside it. Use that button to change it, move it or remove it.');
  else if (made.mode === 'embed') lines.push('-# Columns are listed one under another here. Press **Preview** to see them side by side.');
  if (repost) lines.push('ℹ️ Discord can\'t add columns to a post that was made without them, so saving will post it again and delete the old one.');
  if (bad) lines.push(`⚠️ ${bad}`);
  if (spot) {
    const [before, after] = spot.block[spot.field].split(SPOT);
    lines.push(`### 😀 Which emote goes here?\n> ${before.split('\n').pop().slice(-60)} **[ ? ]** ${(after || '').split('\n')[0].slice(0, 60)}`);
  }
  if (note) lines.push(note);

  const components = [text(lines.join('\n'))];
  if (page) components.push({ type: 17, components: page.parts, ...(d.color != null ? { accent_color: d.color } : {}) });
  if (pages.length > 1) {
    components.push(row(button(key, 'prev', '◀ Previous parts', ButtonStyle.Secondary, d.page === 0), button(key, 'next', `Next parts ▶ (page ${d.page + 1} of ${pages.length})`, ButtonStyle.Secondary, d.page === pages.length - 1)));
  }
  const files = page ? [...page.files].map(name => ({ attachment: store.filePath(name), name })) : [];
  if (spot) return { flags: V2, components: [...components, ...picker(key, d, guild)], attachments: [], allowedMentions: { parse: [] }, files };

  const full = d.blocks.length >= MAX_BLOCKS;
  components.push(row(new StringSelectMenuBuilder().setCustomId(`${PREFIX}add:${key}:${++menus}`).setDisabled(full)
    .setPlaceholder(full ? `This post is full (${MAX_BLOCKS} parts)` : '+ Add a part…')
    .addOptions(Object.entries(TYPES).map(([value, x]) => new StringSelectMenuOptionBuilder().setValue(value).setLabel(x.name).setDescription(x.about).setEmoji(x.emoji))).toJSON()));
  const empty = !d.blocks.length;
  components.push(row(
    button(key, 'preview', '👁️ Preview', ButtonStyle.Primary, empty),
    d.messageId ? button(key, 'save', repost ? '📤 Repost with changes' : '💾 Save changes', ButtonStyle.Success, empty) : button(key, 'post', '📤 Post…', ButtonStyle.Success, empty),
    button(key, 'color', '🎨 Side color'),
    button(key, 'help', '❔ Help'),
    button(key, 'reset', d.messageId ? 'Discard changes' : 'Start over', ButtonStyle.Danger, empty && !d.messageId)));
  return {
    flags: V2, components, attachments: [], allowedMentions: { parse: [] },
    files,
  };
}

const live = new Map();                   // draft key → the interaction that last drew its panel

/** Redraws the panel (the interaction must already be deferred). */
async function refresh(interaction, key, d, note) {
  const payload = await panel(key, d, note, interaction.guild);
  // A panel opened before the bot was updated is a classic message: its old text and embeds have to be cleared.
  if (interaction.message && !interaction.message.flags.has(V2)) Object.assign(payload, { content: null, embeds: [] });
  await interaction.editReply(payload);
  live.set(key, interaction);
}

/** Replaces the panel with one line of text. */
async function close(interaction, text) {
  const v2 = interaction.message.flags && interaction.message.flags.has(V2);
  await interaction.editReply(v2
    ? { flags: V2, components: [{ type: 10, content: text }], files: [], attachments: [] }
    : { content: text, embeds: [], components: [], files: [], attachments: [] });
}

// ── help ─────────────────────────────────────────────────────────────────────
const GUIDE = [
  '**What each part does** (the embed below is an example of all of them together)',
  ...Object.values(TYPES).map(t => `${t.emoji} **${t.name}**: ${t.about}`),
  '',
  '**Edit** beside a part opens it. The **Place** menu in there moves the part, for example to the top or under another part, or removes it.',
  '**Emotes:** type `::` in a title or text where you want one. After you submit, you pick it from a list.',
  '**Text sizes:** the title is always the biggest. In the text, `# ` makes a line big, `## ` medium and `-# ` small. Columns only have bold titles.',
  '**Two images with text between them:** add Image, then Text, then Image.',
  '**Rules like 4, 5, 6 side by side:** add 3 Columns in a row, each with its number as the small image, then an Image for the divider under them.',
  'Posts with columns start a new box after each Image. Posts without columns stay in one box.',
].join('\n');

async function help(interaction) {
  const picture = images.sample('Image');
  await interaction.followUp({
    content: GUIDE, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] },
    embeds: [{
      color: DEFAULT_COLOR, description: '# Text title\nThis is a **Text** part. The line below is a **Line** part.\n' + RULE,
      fields: [1, 2, 3].map(n => ({ name: `Column ${n}`, value: 'Columns in a row sit side by side.', inline: true })),
      footer: { text: 'This is the Footer.' },
      ...(picture ? { image: { url: 'attachment://example.png' } } : {}),
    }],
    files: picture ? [{ attachment: picture, name: 'example.png' }] : [],
  });
}

// ── /embed ───────────────────────────────────────────────────────────────────
async function openNew(interaction, channelId) {
  store.load();
  store.prune();
  let [key, d] = claim(`n${interaction.user.id}`, x => x.guildId === interaction.guild.id && x.channelId === channelId);
  const kept = !!(d && d.blocks.length);
  if (d) Object.assign(d, { guildId: interaction.guild.id, channelId });
  else d = drafts()[key] = emptyDraft(interaction, channelId);
  store.save();
  await refresh(interaction, key, d, kept ? `This is your unfinished embed for <#${channelId}>. Press **Start over** for an empty one.` : '');
}

async function openEdit(interaction, ref) {
  const id = (String(ref).match(/\d{15,}/g) || []).pop();
  const post = id && store.load().posts[id];
  if (!post || post.guildId !== interaction.guild.id) return interaction.editReply({ content: '❌ I can only edit posts made with **/embed create**. Run **/embed edit** without a link to see them all.', components: [] });
  const [key, kept] = claim(`e${id}`, () => true);
  const d = kept || (drafts()[key] = { ...structuredClone(post), messageId: id, postedMode: post.mode });
  store.save();
  await refresh(interaction, key, d, kept ? 'These are your unsaved changes. Press **Discard changes** to drop them.' : '');
}

/** The /embed edit list: this admin's unfinished embeds first, then everything posted, newest first. */
function listEmbeds(interaction) {
  const { guild, user } = interaction, room = (id) => { const ch = guild.channels.cache.get(id); return ch ? `#${ch.name}` : 'deleted channel'; };
  const short = (s) => { const chars = [...s]; return chars.length > 45 ? `${chars.slice(0, 44).join('')}…` : s; };     // never cuts an emoji in half
  const named = (blocks) => short(blocks.map(b => plain(b.title || b.text)).find(Boolean) || 'No text');
  const mine = Object.entries(drafts()).filter(([k, d]) => k.split('-')[0] === `n${user.id}` && d.guildId === guild.id && d.blocks.length)
    .map(([, d]) => ({ value: `d${d.channelId}`, label: named(d.blocks), description: short(`Not posted yet · ${room(d.channelId)}`), emoji: '📝' }));
  const posted = Object.entries(store.load().posts).filter(([, p]) => p.guildId === guild.id).sort((x, y) => y[1].at - x[1].at)
    .map(([id, p]) => ({ value: `p${id}`, label: named(p.blocks), description: short(`Posted ${new Date(p.at).toISOString().slice(0, 10)} · ${room(p.channelId)}`), emoji: '✅' }));
  return [...new Map([...mine, ...posted].map(o => [o.value, o])).values()];
}

/** /embed edit without a link: a menu of everything that can be edited. */
async function openList(interaction) {
  const list = listEmbeds(interaction);
  if (!list.length) return interaction.editReply('There is nothing to edit yet. Make an embed with **/embed create** first.');
  await interaction.editReply({
    content: `**Which embed do you want to edit?**${list.length > 25 ? '\n-# These are the newest 25. For an older one, use the **post** option of **/embed edit** and paste its message link.' : ''}`,
    components: [row(new StringSelectMenuBuilder().setCustomId(`${PREFIX}open:list:${++menus}`).setPlaceholder('Choose an embed…')
      .addOptions(list.slice(0, 25).map(o => new StringSelectMenuOptionBuilder().setValue(o.value).setLabel(o.label).setDescription(o.description).setEmoji(o.emoji))).toJSON())],
  });
}

// Every form gets a new id (token()): Discord remembers what was typed in a cancelled form and puts it back into the
// next form with the same id, on top of the text the bot sends.

// ── forms ────────────────────────────────────────────────────────────────────
const label = (text, hint) => { const l = new LabelBuilder().setLabel(text); return hint ? l.setDescription(hint) : l; };
function input(id, text, { long, max, required = false, value, hint, placeholder }) {
  const t = new TextInputBuilder().setCustomId(id).setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short).setMaxLength(max).setRequired(required);
  if (value) t.setValue(value);
  if (placeholder) t.setPlaceholder(placeholder);
  return label(text, hint).setTextInputComponent(t);
}
const upload = (text, { max = 1, required, hint }) => label(text, hint)
  .setFileUploadComponent(new FileUploadBuilder().setCustomId('files').setMinValues(required ? 1 : 0).setMaxValues(max).setRequired(!!required));

const pickOne = (id, name, options, hint) => label(name, hint).setStringSelectMenuComponent(new StringSelectMenuBuilder().setCustomId(id)
  .addOptions(options.map(([value, text, on]) => new StringSelectMenuOptionBuilder().setValue(value).setLabel(text).setDefault(!!on))));

/** The "Place" menu: where the part goes, or (when editing) remove it. */
function placeMenu(d, b) {
  const i = b ? d.blocks.indexOf(b) : -1;
  const options = b ? [['keep', 'Keep it where it is', true]] : [['end', 'At the bottom', true]];
  if (i !== 0 && d.blocks.length) options.push(['top', 'At the top']);
  d.blocks.forEach((x, k) => {
    if (x === b || (b ? k === i - 1 : k === d.blocks.length - 1)) return;     // that is where it already is, or the bottom
    options.push([`after-${x.id}`, `Under ${describeBlock(x, k)}`]);
  });
  if (b) options.push(['remove', '🗑️ Remove this part']);
  return pickOne('place', b ? 'Place (move or remove)' : 'Place', options);
}

const NAMES_HINT = 'Type :: where you want an emote, then pick it from a list. @Role and #channel work too.';
function form(key, d, type, b, guild) {
  const editing = !!b;
  const v = { ...b };
  // Real emotes and mentions are long codes that scramble Arabic lines in the form, so show their short names.
  if (type !== 'footer') for (const f of ['title', 'text']) if (v[f]) v[f] = shortNames(v[f], guild);
  const m = new ModalBuilder().setCustomId(`${PREFIX}${editing ? `set-${b.id}` : `new-${type}`}:${key}:${token()}`).setTitle(`${editing ? 'Edit' : 'Add'}: ${TYPES[type].name}`);
  const keep = editing ? 'Leave empty to keep the current one.' : undefined;
  if (type === 'text' || type === 'side') {
    m.addLabelComponents(input('title', 'Title (optional)', { max: 256, value: v.title }), input('text', 'Text', { long: true, max: type === 'side' ? 3000 : 3700, value: v.text, hint: NAMES_HINT }));
    if (type === 'side') m.addLabelComponents(upload('Small image, shown on the right', { required: !editing, hint: keep }));
  } else if (type === 'column') {
    m.addLabelComponents(
      upload('Small image on top (optional)', { hint: isUploaded(v.icon) ? keep : 'A picture or GIF, for example a number. It is shown at emoji size.' }),
      input('icon', 'Or an emote on top (optional)', { max: 100, value: isUploaded(v.icon) ? '' : shortNames(v.icon || '', guild), hint: 'Type its name, like :pepe:, or type :: to pick it from a list.', placeholder: isUploaded(v.icon) ? 'Now: your uploaded image' : undefined }),
      input('title', 'Title (optional)', { max: 100, value: v.title }),
      input('text', 'Text', { long: true, max: 900, value: v.text, hint: NAMES_HINT }));
  } else if (type === 'image') {
    m.addLabelComponents(
      upload('Image', { max: 5, required: !editing, hint: keep || 'Up to 5, side by side. A GIF stays animated only alone and at full width.' }),
      pickOne('size', 'Size and side', SIZES.map(([size, align, name]) => [`${size}-${align}`, name, size === (v.size || 'full') && (size === 'full' || align === v.align)]), 'At full width, a square or tall image gets blurred sides to fill the space.'));
  } else if (type === 'footer') {
    m.addLabelComponents(input('text', 'Small text at the bottom of the embed', { long: true, max: 1000, required: true, value: v.text }));
  } else if (type === 'space') {
    m.addLabelComponents(pickOne('gap', 'Height', [['small', 'Small', !v.big], ['big', 'Big', v.big]]));
  }
  return m.addLabelComponents(placeMenu(d, b));
}

/** Reads a submitted form into a copy of the block. Each type only has the fields its own form shows. */
async function readForm(interaction, b) {
  const f = interaction.fields;
  const next = { ...b };
  if (b.type !== 'line' && b.type !== 'space' && b.type !== 'image') await refreshEmotes(interaction.guild);
  const clean = (id) => resolveNames(f.getTextInputValue(id) || '', interaction.guild).trim();
  const uploads = () => [...(f.getUploadedFiles('files') || new Map()).values()];
  if (b.type === 'line') return next;
  if (b.type === 'space') { next.big = f.getStringSelectValues('gap')[0] === 'big'; return next; }
  if (b.type === 'footer') next.text = (f.getTextInputValue('text') || '').trim();
  if (b.type === 'text' || b.type === 'side' || b.type === 'column') { next.title = clean('title'); next.text = clean('text'); }
  if (b.type === 'column') {
    const ups = uploads();
    const typed = (f.getTextInputValue('icon') || '').trim();
    if (ups.length) next.icon = await images.toIcon(interaction.client, ups[0]);
    else if (typed) {
      next.icon = typedIcon(typed, interaction.guild);
      if (!next.icon) { next.icon = '::'; next.unknown = typed.replace(/[:*`]/g, '').trim(); }     // open the list instead of losing the form
    } else if (!isUploaded(b.icon)) next.icon = null;                                              // the emote was cleared
    // Real mentions are longer than the names typed in the form, and a column holds 1024 characters.
    if (column(next).length > 1024) throw new UserError('That column is too long. A column holds about 1,000 characters.');
  }
  if (b.type === 'image' || b.type === 'side') {
    const ups = uploads();
    if (ups.length) { next.files = []; for (const u of ups) next.files.push(await images.saveUpload(u)); }
  }
  if (b.type === 'image') [next.size, next.align] = f.getStringSelectValues('size')[0].split('-');
  else if (!next.title && !next.text && !next.icon) throw new UserError('That part was empty, so nothing was changed.');
  return next;
}

// ── posting ──────────────────────────────────────────────────────────────────
const NEEDS = [['ViewChannel', 'View Channel'], ['SendMessages', 'Send Messages'], ['EmbedLinks', 'Embed Links'], ['AttachFiles', 'Attach Files']];
async function channelFor(guild, id) {
  const ch = await guild.channels.fetch(id).catch(() => null);
  if (!ch) throw new UserError('I can\'t see that channel.');
  const perms = ch.permissionsFor(guild.members.me);
  const needs = ch.isThread() ? NEEDS.map(n => (n[0] === 'SendMessages' ? ['SendMessagesInThreads', 'Send Messages in Threads'] : n)) : NEEDS;
  const missing = needs.filter(([p]) => !perms || !perms.has(PermissionFlagsBits[p])).map(n => n[1]);
  if (missing.length) throw new UserError(`I'm missing these permissions in <#${id}>: ${missing.join(', ')}.`);
  return ch;
}

async function ready(d) {
  const made = await compile(d.blocks, d.color);
  const bad = problem(made);
  if (bad || !d.blocks.length) throw new UserError(bad || 'Add a part first.');
  return made;
}

function remember(msg, d, mode, userId) {
  store.load().posts[msg.id] = { guildId: d.guildId, channelId: msg.channelId, blocks: d.blocks, color: d.color, nextId: d.nextId, mode, by: userId, at: Date.now() };
}

async function post(interaction, key, d, channelId) {
  const made = await ready(d);
  const ch = await channelFor(interaction.guild, channelId);
  const msg = await ch.send(toMessage(made));
  remember(msg, d, made.mode, interaction.user.id);
  delete drafts()[key];
  store.save();
  await close(interaction, `✅ Posted in <#${ch.id}>: ${msg.url}\nTo change it later, use **/embed edit**.`);
}

async function saveEdit(interaction, key, d) {
  const made = await ready(d);
  const ch = await channelFor(interaction.guild, d.channelId);
  const old = await ch.messages.fetch(d.messageId).catch(() => null);
  if (!old) throw new UserError('That message was deleted, so it can\'t be edited.');
  let msg = old, extra = '';
  if (needsRepost(d, made.mode)) {
    msg = await ch.send(toMessage(made));
    delete store.load().posts[old.id];
    await old.delete().catch(() => { extra = '\n⚠️ I could not delete the old message, please remove it yourself.'; });
  } else {
    const body = toMessage(made);
    // Turning classic embeds into a card is allowed, but the old embeds have to be cleared in the same edit.
    await old.edit({ ...body, attachments: [], ...(made.mode === 'card' && d.postedMode === 'embed' ? { content: null, embeds: [] } : {}) });
  }
  remember(msg, d, made.mode, interaction.user.id);
  delete drafts()[key];
  store.save();
  await close(interaction, `✅ Saved: ${msg.url}${extra}`);
}

// ── clicks and forms ─────────────────────────────────────────────────────────
const busy = new Set();                    // drafts being posted right now: a double click must not post twice

async function handle(interaction) {
  if (!isAdmin(interaction)) return interaction.reply({ content: '❌ Only administrators can use the embed maker.', flags: 64 });
  const [, action, key] = interaction.customId.split(':');
  if (action === 'open') {
    await interaction.deferUpdate();
    const [kind, id] = [interaction.values[0][0], interaction.values[0].slice(1)];
    return kind === 'd' ? openNew(interaction, id) : openEdit(interaction, id);
  }
  const d = drafts()[key];
  if (!d || d.guildId !== interaction.guild.id || (key[0] === 'n' && key.slice(1).split('-')[0] !== interaction.user.id)) {
    return interaction.reply({ content: '⌛ This panel is closed, because the embed was posted or you opened it again in a newer panel. Use the newest one, or run **/embed create** or **/embed edit**.', flags: 64 });
  }
  if (busy.has(key)) return interaction.deferUpdate();

  // Clicks that open a form
  if (action === 'add' && interaction.values) {
    await interaction.showModal(form(key, d, interaction.values[0], null, interaction.guild));
    // Discord keeps the choice selected, and the same one can't be picked again: redraw the panel so the menu is empty.
    const last = live.get(key);
    if (last) await panel(key, d, '', interaction.guild).then(p => last.editReply(p)).catch(() => {});
    return;
  }
  if (interaction.isButton()) {
    const b = action.startsWith('edit-') && d.blocks.find(x => x.id === Number(action.slice(5)));
    if (b) return interaction.showModal(form(key, d, b.type, b, interaction.guild));
    if (action === 'color') {
      return interaction.showModal(new ModalBuilder().setCustomId(`${PREFIX}setcolor:${key}:${token()}`).setTitle('Side color')
        .addLabelComponents(input('color', 'Color code', { max: 7, value: d.color == null ? '' : `#${d.color.toString(16).padStart(6, '0')}`, placeholder: '#FF8A1F', hint: 'Leave empty for no color.' })));
    }
    if (action === 'emotesearch') {
      return interaction.showModal(new ModalBuilder().setCustomId(`${PREFIX}emotefind:${key}:${token()}`).setTitle('Search emotes')
        .addLabelComponents(input('name', 'Part of the emote\'s name', { max: 32, value: d.search, hint: 'Leave empty to see all of them.' })));
    }
    if (action === 'post') {
      const menu = new ChannelSelectMenuBuilder().setCustomId('channel').setChannelTypes(...CHANNELS);
      if (d.channelId) menu.setDefaultChannels(d.channelId);
      return interaction.showModal(new ModalBuilder().setCustomId(`${PREFIX}send:${key}:${token()}`).setTitle('Post the embed')
        .addLabelComponents(label('Channel', 'It is posted once, as soon as you submit.').setChannelSelectMenuComponent(menu)));
    }
  }

  const posting = action === 'send' || action === 'save';
  if (posting) busy.add(key);              // before the first await, so a second click can't slip in
  let note = '';
  try {
    await interaction.deferUpdate();
    if (action === 'prev') d.page--;
    else if (action === 'next') d.page++;
    else if (action === 'emoteprev') d.emotePage--;
    else if (action === 'emotenext') d.emotePage++;
    else if (action === 'emotefind') {
      d.search = interaction.fields.getTextInputValue('name').trim().replace(/:/g, '');
      d.emotePage = 0;
      if (!emotes(interaction.guild, d.search).length) { note = `No emote has "${d.search}" in its name, so here are all of them.`; d.search = ''; }
    } else if (action === 'emote' || action === 'emoteskip') {
      const spot = nextSpot(d), e = action === 'emote' && interaction.guild.emojis.cache.get(interaction.values[0]);
      if (action === 'emote' && !e) throw new UserError('That emote was deleted. Please pick another one.');
      if (spot) {
        fillSpot(spot, e ? `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>` : '');
        d.focus = spot.block.id; d.search = ''; d.emotePage = 0;
      }
      const all = store.load();
      if (e) all.recent = [e.id, ...all.recent.filter(id => id !== e.id)].slice(0, PER_MENU);
    } else if (action === 'help') return await help(interaction);
    else if (action.startsWith('new-')) {
      const block = await readForm(interaction, { type: action.slice(4) });
      if (d.blocks.length >= MAX_BLOCKS) throw new UserError(`A post can have up to ${MAX_BLOCKS} parts.`);
      block.id = d.focus = d.nextId++;
      place(d, block, interaction.fields.getStringSelectValues('place')[0]);
      note = emoteNote(block);
    } else if (action.startsWith('set-')) {
      const find = () => d.blocks.find(b => b.id === Number(action.slice(4)));
      const where = interaction.fields.getStringSelectValues('place')[0];
      if (!find()) throw new UserError('That part was already removed.');
      if (where === 'remove') d.blocks.splice(d.blocks.indexOf(find()), 1);
      else {
        const next = await readForm(interaction, find());
        const now = find();                // it may have been removed while the picture was downloading
        if (now) { d.blocks[d.blocks.indexOf(now)] = next; place(d, next, where); d.focus = next.id; note = emoteNote(next); }
      }
    } else if (action === 'setcolor') {
      const raw = interaction.fields.getTextInputValue('color').trim().replace(/^#/, '');
      if (raw && !/^[0-9a-f]{6}$/i.test(raw)) throw new UserError('Write the color as 6 letters and numbers, like #FF8A1F.');
      d.color = raw ? parseInt(raw, 16) : null;
    } else if (action === 'reset') {
      if (d.messageId) { delete drafts()[key]; store.save(); return await close(interaction, 'Changes discarded. The post stays as it was.'); }
      Object.assign(d, emptyDraft(interaction, d.channelId), { nextId: d.nextId, page: 0 });
    } else if (action === 'preview') {
      const made = await ready(d);
      return await interaction.followUp({ ...toMessage(made), flags: MessageFlags.Ephemeral | (made.mode === 'card' ? V2 : 0) });
    } else if (action === 'save') return await saveEdit(interaction, key, d);
    else if (action === 'send') {
      d.channelId = interaction.fields.getSelectedChannels('channel', true).first().id;
      return await post(interaction, key, d, d.channelId);
    }
  } catch (err) {
    if (!(err instanceof UserError)) console.error(`[EmbedMaker] ${action} failed:`, err);
    note = `❌ ${err instanceof UserError ? err.message : `That didn't work: ${err.message}`}`;
  } finally {
    if (posting) busy.delete(key);
  }
  store.save();
  await refresh(interaction, key, d, note);
}

module.exports = { PREFIX, isAdmin, openNew, openEdit, openList, handle, resolveNames, shortNames, CHANNELS };
