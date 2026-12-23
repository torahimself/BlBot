'use strict';
// The embed maker (/embed): an admin builds a post out of blocks in a private panel that shows the real result,
// then posts it once. Posts are remembered so they can be edited later; nothing is ever posted at start-up.
//
// customId "emb:<action>:<draftKey>[:<extra>]". A draft key is "n<userId>" (a new post) or "e<messageId>" (editing one).
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, ChannelSelectMenuBuilder,
  ModalBuilder, LabelBuilder, TextInputBuilder, TextInputStyle, FileUploadBuilder, ChannelType, MessageFlags, PermissionFlagsBits,
} = require('discord.js');
const store = require('./store.js');
const images = require('./images.js');
const { compile, problem, toMessage, countComponents, LIMITS } = require('./compile.js');

const PREFIX = 'emb:';
const MAX_BLOCKS = 25;                    // what one Discord menu can list
const DEFAULT_COLOR = 0xff8a1f;
const V2 = MessageFlags.IsComponentsV2;
const { UserError } = images;

const TYPES = {
  text: { emoji: '📝', name: 'Text' },
  image: { emoji: '🖼️', name: 'Image' },
  column: { emoji: '📊', name: 'Column' },
  side: { emoji: '📎', name: 'Text + small image' },
  space: { emoji: '↕️', name: 'Space' },
  line: { emoji: '➖', name: 'Line' },
  footer: { emoji: '🔻', name: 'Footer' },
};
const SIZES = [
  ['full', 'center', 'Full width'],
  ['medium', 'left', 'Medium, left'], ['medium', 'center', 'Medium, centre'], ['medium', 'right', 'Medium, right'],
  ['small', 'left', 'Small, left'], ['small', 'center', 'Small, centre'], ['small', 'right', 'Small, right'],
];

const isAdmin = (interaction) => !!(interaction.guild && interaction.memberPermissions && interaction.memberPermissions.has(PermissionFlagsBits.Administrator));

// ── drafts ───────────────────────────────────────────────────────────────────
const drafts = () => store.load().drafts;
const selectedIndex = (d) => d.blocks.findIndex(b => b.id === d.sel);

function emptyDraft(interaction) {
  return { guildId: interaction.guild.id, channelId: interaction.channelId, messageId: null, blocks: [], color: DEFAULT_COLOR, sel: null, nextId: 1 };
}

function insert(d, block) {
  block.id = d.nextId++;
  const at = selectedIndex(d);
  d.blocks.splice(at < 0 ? d.blocks.length : at + 1, 0, block);
  d.sel = block.id;
}

/** Names typed as text become real ones: ":emoji:", "@Role name" and "#channel". (Discord has no picker inside a form.) */
function resolveNames(text, guild) {
  let out = text.replace(/(?<!<a?):(\w{2,32}):(?!\d)/g, (all, name) => {
    const e = guild.emojis.cache.find(x => x.name === name);
    return e ? `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>` : all;
  });
  const swap = (list, sign, tag) => {
    if (!out.includes(sign)) return;
    for (const x of list.sort((a, b) => b.name.length - a.name.length)) out = out.split(sign + x.name).join(`<${tag}${x.id}>`);
  };
  swap([...guild.roles.cache.values()].filter(r => r.id !== guild.id), '@', '@&');
  swap([...guild.channels.cache.values()], '#', '#');
  return out;
}

// ── the panel ────────────────────────────────────────────────────────────────
const plain = (s) => String(s || '').replace(/<a?:\w+:\d+>/g, '').replace(/[*_`#~]/g, '').replace(/\s+/g, ' ').trim();
function describeBlock(b, i) {
  const t = TYPES[b.type];
  let extra = plain(b.title || b.text);
  if (b.type === 'image') extra = `${b.files.length > 1 ? `${b.files.length} side by side, ` : ''}${SIZES.find(s => s[0] === b.size && (s[0] === 'full' || s[1] === b.align))[2].toLowerCase()}`;
  if (b.type === 'space') extra = b.big ? 'big' : 'small';
  const s = `${i + 1}. ${t.name}${extra ? `: ${extra}` : ''}`;
  return s.length > 90 ? `${s.slice(0, 89)}…` : s;
}

function controls(key, d, { switching, preview }) {
  const btn = (action, label, style = ButtonStyle.Secondary, off = false) => new ButtonBuilder().setCustomId(`${PREFIX}${action}:${key}`).setLabel(label).setStyle(style).setDisabled(off);
  const row = (...c) => new ActionRowBuilder().addComponents(...c);
  const n = d.blocks.length, i = selectedIndex(d), full = n >= MAX_BLOCKS;
  const rows = [];
  if (n) {
    rows.push(row(new StringSelectMenuBuilder().setCustomId(`${PREFIX}pick:${key}`).setPlaceholder('Pick a block to edit or move…')
      .addOptions(d.blocks.map((b, k) => new StringSelectMenuOptionBuilder().setLabel(describeBlock(b, k)).setValue(String(b.id)).setEmoji(TYPES[b.type].emoji).setDefault(b.id === d.sel)))));
  }
  const add = (type) => btn(`add-${type}`, `+ ${TYPES[type].name}`, ButtonStyle.Primary, full);
  rows.push(row(add('text'), add('image'), add('column'), add('side'), add('footer')));
  rows.push(row(add('space'), add('line'), btn('color', '🎨 Color'), btn('reset', d.messageId ? 'Discard changes' : 'Start over', ButtonStyle.Danger, !n && !d.messageId)));
  const last = [
    btn('edit', '✏️ Edit', ButtonStyle.Secondary, i < 0 || d.blocks[i].type === 'line'),
    btn('up', '⬆️', ButtonStyle.Secondary, i <= 0), btn('down', '⬇️', ButtonStyle.Secondary, i < 0 || i === n - 1),
    btn('remove', '🗑️ Remove', ButtonStyle.Secondary, i < 0),
    d.messageId ? btn('save', switching ? '📤 Repost with changes' : '💾 Save changes', ButtonStyle.Success, !n) : btn('post', '📤 Post…', ButtonStyle.Success, !n),
  ];
  rows.push(row(...last));
  if (preview) rows.push(row(btn('preview', '👁️ Show preview')));
  return rows.map(r => r.toJSON());
}

/** The private panel: a header, the post exactly as it will look, and the controls. */
async function panel(key, d, note) {
  const made = await compile(d.blocks, d.color);
  const bad = problem(made);
  const lines = [`**Embed maker** · ${d.messageId ? `editing your post in <#${d.channelId}>` : 'only you can see this until you press Post'}`];
  if (!d.blocks.length) lines.push('Add your first block below. New blocks go under the selected one, and ⬆️ ⬇️ move them anywhere.\n**Column** blocks in a row sit side by side, up to 3 across.');
  const switching = needsRepost(d, made.mode);
  if (switching) lines.push('ℹ️ Discord can\'t add columns to a post that was made without them, so saving will post it again and remove the old one.');
  if (bad) lines.push(`⚠️ ${bad}`);
  if (note) lines.push(note);
  let header = lines.join('\n');
  const opts = { switching, preview: false };

  if (made.mode === 'embed') {
    if (bad) return { mode: 'embed', payload: { content: header, embeds: [], components: controls(key, d, opts), files: [], attachments: [], allowedMentions: { parse: [] } } };
    return { mode: 'embed', payload: { ...toMessage(made), content: header, components: controls(key, d, opts), attachments: [] } };
  }
  let rows = controls(key, d, opts);
  let show = made.body.components, files = made.files;
  // The panel's own text and buttons share Discord's limits with the post, so a very long post is previewed separately.
  if (bad || made.chars + header.length > LIMITS.card.chars || countComponents([...show, ...rows]) + 1 > LIMITS.card.components) {
    if (!bad) { header += '\n-# This post is too long to show here. Press **Show preview** to see it.'; rows = controls(key, d, { ...opts, preview: true }); }
    show = []; files = [];
  }
  return { mode: 'card', payload: { flags: V2, components: [{ type: 10, content: header }, ...show, ...rows], files, attachments: [], allowedMentions: { parse: [] } } };
}

const needsRepost = (d, mode) => !!d.messageId && d.postedMode === 'card' && mode === 'embed';

/** Redraws the panel after a click or a form (the interaction must already be deferred). */
async function refresh(interaction, key, d, note) {
  const { mode, payload } = await panel(key, d, note);
  const was = interaction.message && interaction.message.flags && interaction.message.flags.has(V2) ? 'card' : 'embed';
  if (interaction.message && was === 'card' && mode === 'embed') {
    // A message can't go back from the new layout to classic embeds: open a new panel and close this one.
    const { attachments, ...rest } = payload;
    await interaction.followUp({ ...rest, flags: MessageFlags.Ephemeral });
    await interaction.deleteReply().catch(() => {});
    return;
  }
  if (mode === 'card' && interaction.message && was === 'embed') Object.assign(payload, { content: null, embeds: [] });
  await interaction.editReply(payload);
}

/** Replaces the panel with one line of text. */
async function close(interaction, text) {
  const v2 = interaction.message.flags && interaction.message.flags.has(V2);
  await interaction.editReply(v2
    ? { flags: V2, components: [{ type: 10, content: text }], files: [], attachments: [] }
    : { content: text, embeds: [], components: [], files: [], attachments: [] });
}

// ── /embed ───────────────────────────────────────────────────────────────────
async function openNew(interaction) {
  store.load();
  store.prune();
  const key = `n${interaction.user.id}`;
  const kept = drafts()[key];
  const d = kept && kept.guildId === interaction.guild.id ? kept : (drafts()[key] = emptyDraft(interaction));
  store.save();
  await refresh(interaction, key, d, d === kept && d.blocks.length ? 'This is your unfinished embed. Press **Start over** for an empty one.' : '');
}

async function openEdit(interaction, ref) {
  const id = (String(ref).match(/\d{15,}/g) || []).pop();
  const post = id && store.load().posts[id];
  if (!post || post.guildId !== interaction.guild.id) return interaction.editReply('❌ I can only edit posts made with **/embed create**. Pick one from the list, or paste its message link.');
  const key = `e${id}`;
  const kept = drafts()[key];
  const d = kept || (drafts()[key] = { ...structuredClone(post), messageId: id, postedMode: post.mode, sel: null });
  store.save();
  await refresh(interaction, key, d, kept ? 'These are your unsaved changes. Press **Discard changes** to drop them.' : '');
}

function listPosts(guild, typed) {
  const q = String(typed || '').toLowerCase();
  return Object.entries(store.load().posts)
    .filter(([, p]) => p.guildId === guild.id)
    .sort((a, b) => b[1].at - a[1].at)
    .map(([id, p]) => {
      const ch = guild.channels.cache.get(p.channelId);
      const first = p.blocks.map(b => plain(b.title || b.text)).find(Boolean) || 'picture only';
      return { name: `#${ch ? ch.name : 'deleted channel'} · ${first} · ${new Date(p.at).toISOString().slice(0, 10)}`.slice(0, 100), value: id };
    })
    .filter(o => !q || o.name.toLowerCase().includes(q) || q.includes(o.value))
    .slice(0, 25);
}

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

const NAMES_HINT = 'You can type :emoji:, @Role name and #channel.';
function form(key, type, b) {
  const editing = !!b;
  b = b || {};
  const m = new ModalBuilder().setCustomId(`${PREFIX}${editing ? `set-${b.id}` : `new-${type}`}:${key}`).setTitle(`${editing ? 'Edit' : 'Add'}: ${TYPES[type].name}`);
  const keep = editing ? 'Leave empty to keep the current one.' : undefined;
  if (type === 'text' || type === 'side') {
    m.addLabelComponents(input('title', 'Title (optional)', { max: 256, value: b.title }), input('text', 'Text', { long: true, max: type === 'side' ? 3000 : 3700, value: b.text, hint: NAMES_HINT }));
    if (type === 'side') m.addLabelComponents(upload('Small image, shown on the right', { required: !editing, hint: keep }));
  } else if (type === 'column') {
    m.addLabelComponents(
      upload('Small image on top (optional)', { hint: editing && b.icon ? keep : 'For example a number. It is shown at emoji size.' }),
      input('title', 'Title (optional)', { max: 100, value: b.title }),
      input('text', 'Text', { long: true, max: 900, value: b.text, hint: NAMES_HINT }));
  } else if (type === 'image') {
    const menu = new StringSelectMenuBuilder().setCustomId('size').addOptions(SIZES.map(([size, align, name]) => new StringSelectMenuOptionBuilder().setLabel(name).setValue(`${size}-${align}`)
      .setDefault(size === (b.size || 'full') && (size === 'full' || align === b.align))));
    m.addLabelComponents(
      upload('Image', { max: 5, required: !editing, hint: keep || 'Pick up to 5 to show them side by side.' }),
      label('Size and place', 'A GIF only stays animated on its own at full width.').setStringSelectMenuComponent(menu));
  } else if (type === 'footer') {
    m.addLabelComponents(input('text', 'Small text at the bottom', { long: true, max: 1000, required: true, value: b.text }));
  }
  return m;
}

/** Reads a submitted form into the block. */
async function readForm(interaction, b) {
  const f = interaction.fields;
  const ups = b.type === 'footer' ? [] : [...(f.getUploadedFiles('files') || new Map()).values()];
  const next = { ...b };
  if (b.type !== 'image') {
    const clean = (s) => (b.type === 'footer' ? s : resolveNames(s, interaction.guild)).trim();
    if (b.type !== 'footer') next.title = clean(f.getTextInputValue('title'));
    next.text = clean(f.getTextInputValue('text'));
  }
  if (b.type === 'column') {
    if (ups.length) next.icon = await images.toIcon(interaction.client, ups[0]);
    // Real mentions are longer than the names typed in the form, and a column holds 1024 characters.
    if (next.title.length + next.text.length + 5 > 1024) throw new UserError('That column is too long. A column holds about 1,000 characters.');
  } else if (ups.length) {
    next.files = [];
    for (const u of ups) next.files.push(await images.saveUpload(u));
  }
  if (b.type === 'image') [next.size, next.align] = f.getStringSelectValues('size')[0].split('-');
  if (b.type !== 'image' && !next.title && !next.text && !next.icon) throw new UserError('That block was empty, so nothing was changed.');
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
  if (bad || !d.blocks.length) throw new UserError(bad || 'Add a block first.');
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
  const d = drafts()[key];
  if (!d || d.guildId !== interaction.guild.id || (key[0] === 'n' && key.slice(1) !== interaction.user.id)) {
    return interaction.reply({ content: '⌛ This panel is finished. Use **/embed create** or **/embed edit** to open a new one.', flags: 64 });
  }
  if (busy.has(key)) return interaction.deferUpdate();
  const i = selectedIndex(d), sel = d.blocks[i];

  // Buttons that open a form
  if (interaction.isButton()) {
    if (action.startsWith('add-')) {
      const type = action.slice(4);
      if (type !== 'space' && type !== 'line') return interaction.showModal(form(key, type));
    }
    if (action === 'edit' && sel && sel.type !== 'space' && sel.type !== 'line') return interaction.showModal(form(key, sel.type, sel));
    if (action === 'color') {
      return interaction.showModal(new ModalBuilder().setCustomId(`${PREFIX}setcolor:${key}`).setTitle('Side bar color')
        .addLabelComponents(input('color', 'Color code', { max: 7, value: d.color == null ? '' : `#${d.color.toString(16).padStart(6, '0')}`, placeholder: '#FF8A1F', hint: 'Leave empty for no color.' })));
    }
    if (action === 'post') {
      const menu = new ChannelSelectMenuBuilder().setCustomId('channel').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread);
      if (d.channelId) menu.setDefaultChannels(d.channelId);
      return interaction.showModal(new ModalBuilder().setCustomId(`${PREFIX}send:${key}`).setTitle('Post the embed')
        .addLabelComponents(label('Channel', 'It is posted once, as soon as you submit.').setChannelSelectMenuComponent(menu)));
    }
  }

  const posting = action === 'send' || action === 'save';
  if (posting) busy.add(key);              // before the first await, so a second click can't slip in
  let note = '';
  try {
    await interaction.deferUpdate();
    if (action === 'pick') d.sel = Number(interaction.values[0]);
    else if (action === 'add-space' || action === 'add-line' || action.startsWith('new-')) {
      if (d.blocks.length >= MAX_BLOCKS) throw new UserError(`A post can have up to ${MAX_BLOCKS} blocks.`);
      const type = action.slice(4);
      insert(d, action.startsWith('new-') ? await readForm(interaction, { type }) : type === 'space' ? { type, big: false } : { type });
    } else if (action.startsWith('set-')) {
      const k = d.blocks.findIndex(b => b.id === Number(action.slice(4)));
      if (k < 0) throw new UserError('That block was removed.');
      const next = await readForm(interaction, d.blocks[k]);
      const now = d.blocks.findIndex(b => b.id === next.id);     // it may have moved while the picture was downloading
      if (now >= 0) d.blocks[now] = next;
    } else if (action === 'edit' && sel) { sel.big = !sel.big; note = `The space is now ${sel.big ? 'big' : 'small'}.`; }
    else if (action === 'up' && i > 0) d.blocks.splice(i - 1, 2, d.blocks[i], d.blocks[i - 1]);
    else if (action === 'down' && i >= 0 && i < d.blocks.length - 1) d.blocks.splice(i, 2, d.blocks[i + 1], d.blocks[i]);
    else if (action === 'remove' && i >= 0) {
      d.blocks.splice(i, 1);
      const near = d.blocks[Math.min(i, d.blocks.length - 1)];
      d.sel = near ? near.id : null;
    } else if (action === 'setcolor') {
      const raw = interaction.fields.getTextInputValue('color').trim().replace(/^#/, '');
      if (raw && !/^[0-9a-f]{6}$/i.test(raw)) throw new UserError('Write the color as 6 letters and numbers, like #FF8A1F.');
      d.color = raw ? parseInt(raw, 16) : null;
    } else if (action === 'reset') {
      if (d.messageId) { delete drafts()[key]; store.save(); return await close(interaction, 'Changes discarded. The post stays as it was.'); }
      Object.assign(d, emptyDraft(interaction), { channelId: d.channelId });
    } else if (action === 'preview') {
      return await interaction.followUp({ ...toMessage(await ready(d)), flags: V2 | MessageFlags.Ephemeral });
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

module.exports = { PREFIX, isAdmin, openNew, openEdit, listPosts, handle, resolveNames };
