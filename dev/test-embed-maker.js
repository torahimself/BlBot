'use strict';
// node dev/test-embed-maker.js — /embed: admin check, panel, blocks, columns, posting once, editing. No Discord needed.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
process.env.BL_EMBED_MAKER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'embed-maker-'));
const { Collection, PermissionsBitField, PermissionFlagsBits, MessageFlags, MessageFlagsBitField, MessagePayload, Client, GatewayIntentBits } = require('discord.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const maker = require('../utils/embedMaker/index.js');
const store = require('../utils/embedMaker/store.js');
const { compile, problem, countComponents } = require('../utils/embedMaker/compile.js');
const cmd = require('../commands/admin/embed.js');
const { withArabic } = require('../utils/commandText.js');
const interactionCreate = require('../events/interactionCreate.js');

const V2 = MessageFlags.IsComponentsV2;
let passed = 0, failed = 0;
async function t(n, f) { try { await f(); passed++; console.log('  ✓', n); } catch (e) { failed++; console.log('  ✗', n, '\n     ', e.stack.split('\n').slice(0, 5).join('\n      ')); } }

const ADMIN = new PermissionsBitField(PermissionFlagsBits.Administrator), NOBODY = new PermissionsBitField(PermissionFlagsBits.ManageMessages);
const G = '100000000000000001', CH = '200000000000000001', CH2 = '200000000000000002', U = '300000000000000001';
let seq = 0, server, base;
const emojiCalls = [], sent = [];
const client = { application: { emojis: { fetch: async () => new Collection(), create: async (o) => { emojiCalls.push(o); return { id: `50000000000000000${emojiCalls.length}`, name: o.name }; } } } };

function message(channel, payload) {
  const m = { id: `40000000000000000${++seq}`, channelId: channel.id, payload, edits: [], deleted: false, url: `https://discord.com/channels/${G}/${channel.id}/40000000000000000${seq}`,
    edit: async (p) => { m.edits.push(p); return m; }, delete: async () => { m.deleted = true; } };
  return m;
}
const channel = (id, name, perms) => { const c = { id, name, msgs: new Map(), isThread: () => false, permissionsFor: () => new PermissionsBitField(perms),
  send: async (p) => { const m = message(c, p); c.msgs.set(m.id, m); sent.push(m); return m; }, messages: { fetch: async (i) => { if (!c.msgs.has(i) || c.msgs.get(i).deleted) throw new Error('Unknown Message'); return c.msgs.get(i); } } }; return c; };
const ALL = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages | PermissionFlagsBits.EmbedLinks | PermissionFlagsBits.AttachFiles;
const chans = new Collection([[CH, channel(CH, 'rules', ALL)], [CH2, channel(CH2, 'locked', PermissionFlagsBits.ViewChannel)]]);
const guild = { id: G, members: { me: {} }, channels: { cache: chans, fetch: async (i) => chans.get(i) || null },
  roles: { cache: new Collection([[G, { id: G, name: '@everyone' }], ['600000000000000001', { id: '600000000000000001', name: 'Seller' }], ['600000000000000002', { id: '600000000000000002', name: 'Seller Verified' }]]) },
  emojis: { cache: new Collection([['700000000000000001', { id: '700000000000000001', name: 'pepe', animated: false }]]) } };

let current = null;           // the message the panel is in
function ix(kind, customId, { perms = ADMIN, user = U, fields = {}, files = [], values, channelId = CH, choice } = {}) {
  const log = [];
  const i = { log, customId, guild, client, channelId, user: { id: user }, memberPermissions: perms, values, message: kind === 'slash' ? null : current,
    isButton: () => kind === 'button', isMessageComponent: () => kind === 'button' || kind === 'select', isModalSubmit: () => kind === 'modal',
    isAutocomplete: () => false, isChatInputCommand: () => kind === 'slash', isStringSelectMenu: () => kind === 'select',
    showModal: async (m) => { log.push(['modal', m.toJSON()]); }, deferUpdate: async () => { log.push(['defer']); }, reply: async (p) => { log.push(['reply', p]); }, deleteReply: async () => { log.push(['deleteReply']); },
    followUp: async (p) => { log.push(['followUp', p]); if (p.components) land(p); }, editReply: async (p) => { log.push(['edit', p]); if (typeof p === 'object') land(p); return p; },
    fields: { getTextInputValue: (k) => fields[k] || '', getUploadedFiles: () => (files.length ? new Collection(files.map((f, k) => [String(k), f])) : null), getStringSelectValues: () => [fields.size || 'full-center'], getSelectedChannels: () => new Collection([[choice, { id: choice }]]) },
    options: { getSubcommand: () => 'create', getString: () => null } };
  return i;
}
const land = (p) => { current = { flags: new MessageFlagsBitField((Number(p.flags) || 0) & V2), payload: p }; };
const K = `n${U}`;
async function press(action, o) { const i = ix('button', `emb:${action}:${o && o.key || K}`, o); await maker.handle(i); return i; }
async function submit(action, o) { const i = ix('modal', `emb:${action}:${o && o.key || K}`, o); await maker.handle(i); return i; }
async function open() { current = null; const i = ix('slash'); await cmd.execute(i); return i; }
async function fresh() { store.load().drafts = {}; await open(); }
const pic = (name) => ({ name, size: 100, url: `${base}/${name}` });
const draft = (k = K) => store.load().drafts[k];
const header = (p) => p.content || p.components[0].content;

// Every payload must be one discord.js really accepts, and attachment:// links must point at files that are sent.
function valid(p) {
  const urls = JSON.stringify(p).match(/attachment:\/\/[\w.]+/g) || [];
  const names = (p.files || []).map(f => f.name);
  for (const u of urls) assert(names.includes(u.slice(13)), `missing file for ${u}`);
  for (const f of p.files || []) assert(fs.existsSync(f.attachment));
  if ((Number(p.flags) || 0) & V2) { assert(!p.content && !(p.embeds || []).length); assert(countComponents(p.components) <= 40); } else assert((p.components || []).length <= 5);
}

(async () => {
  const cv = (w, h, c) => { const x = createCanvas(w, h); const g = x.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, w, h); return x.toBuffer('image/png'); };
  const files = { '/a.png': cv(400, 200, '#f00'), '/b.png': cv(100, 100, '#00f'), '/big.png': cv(3000, 1000, '#0f0'), '/four.png': cv(60, 90, '#fac'), '/x.txt': Buffer.from('not a picture') };
  server = http.createServer((q, r) => { r.end(files[q.url]); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;

  console.log('access');
  await t('the command is hidden from non-admins and its texts fit', () => {
    const j = withArabic(cmd.data.toJSON());
    assert.equal(j.default_member_permissions, '8');
    assert(/[؀-ۿ]/.test(j.description) && j.options.every(o => /[؀-ۿ]/.test(o.description)));
  });
  await t('a non-admin gets nothing from the command, the list, the buttons or the forms', async () => {
    const i = ix('slash', null, { perms: NOBODY }); await cmd.execute(i);
    assert(/Only administrators/.test(i.log[0][1])); assert.equal(Object.keys(store.load().drafts).length, 0);
    let list; await cmd.autocomplete({ ...i, respond: (x) => { list = x; } }); assert.deepEqual(list, []);
    await fresh(); await submit('new-text', { fields: { text: 'x' } });
    for (const f of [() => press('post', { perms: NOBODY }), () => submit('send', { perms: NOBODY, choice: CH })]) assert.equal((await f()).log[0][0], 'reply');
    assert.equal(sent.length, 0);
  });
  await t("another admin can't use someone's panel", async () => { assert(/finished/.test((await press('up', { user: '300000000000000009' })).log[0][1].content)); });
  await t('clicks reach the maker through interactionCreate, unchanged by the picture replies', async () => {
    await fresh(); const i = ix('button', `emb:add-text:${K}`); await interactionCreate.execute(i);
    assert.equal(i.log[0][0], 'modal'); assert(!i.__blPictures);
  });

  console.log('building');
  await t('text, picture, space, text, picture: one card in that order', async () => {
    await fresh(); valid(current.payload);
    await submit('new-text', { fields: { title: 'Hi', text: 'one' } });
    await submit('new-image', { fields: { size: 'small-center' }, files: [pic('a.png')] });
    await press('add-space'); await submit('new-text', { fields: { text: 'two' } });
    await submit('new-image', { files: [pic('b.png')] });
    valid(current.payload);
    const box = current.payload.components[1];
    assert.equal(box.type, 17); assert.deepEqual(box.components.map(c => c.type), [10, 12, 14, 10, 12]);
    assert.equal(box.components[0].content, '## Hi\none');
  });
  await t('new blocks go under the selected one; move, resize a space, remove', async () => {
    const d = draft(), first = d.blocks[0].id;
    const p = ix('select', `emb:pick:${K}`, { values: [String(first)] }); await maker.handle(p);
    await press('add-line'); assert.deepEqual(d.blocks.map(b => b.type), ['text', 'line', 'image', 'space', 'text', 'image']);
    await press('down'); assert.equal(d.blocks[2].type, 'line'); await press('up'); await press('up'); assert.equal(d.blocks[0].type, 'line');
    await press('remove'); assert.equal(d.blocks.length, 5); assert.equal(d.sel, first);
    d.sel = d.blocks.find(b => b.type === 'space').id; await press('edit'); assert.equal(current.payload.components[1].components[2].spacing, 2);
  });
  await t('small centred picture: a wide strip with the picture in the middle', async () => {
    const b = draft().blocks[1], c = await compile([b], null);
    const img = await loadImage(fs.readFileSync(c.files[0].attachment)); assert.equal(img.width, 1000);
    const x = createCanvas(1000, img.height), g = x.getContext('2d'); g.drawImage(img, 0, 0);
    assert.equal(g.getImageData(20, 20, 1, 1).data[3], 0); assert(g.getImageData(500, 20, 1, 1).data[0] > 200);
  });
  await t('side by side pictures become one strip; huge ones shrink; non-pictures are refused', async () => {
    await fresh(); await submit('new-image', { files: [pic('a.png'), pic('b.png'), pic('big.png')] });
    const f = (await compile(draft().blocks, 1)).files; assert.equal(f.length, 1); assert.equal((await loadImage(fs.readFileSync(f[0].attachment))).width, 1000);
    assert.equal((await loadImage(fs.readFileSync(store.filePath(draft().blocks[0].files[2])))).width, 1600);
    await submit('new-image', { files: [pic('x.txt')] }); assert(/not a picture/.test(header(current.payload))); assert.equal(draft().blocks.length, 1);
  });
  await t('editing a picture block without a new upload keeps the picture', async () => {
    const b = draft().blocks[0], old = [...b.files]; await submit(`set-${b.id}`, { fields: { size: 'medium-left' } });
    assert.deepEqual(draft().blocks[0].files, old); assert.equal(draft().blocks[0].size, 'medium');
  });
  await t(':emoji:, @Role and #channel become real; made ones are left alone', () => {
    assert.equal(maker.resolveNames(':pepe: @Seller Verified in #rules, <:pepe:700000000000000001> :nope: 10:30', guild),
      '<:pepe:700000000000000001> <@&600000000000000002> in <#200000000000000001>, <:pepe:700000000000000001> :nope: 10:30');
  });
  await t('colour: hex, empty, and a wrong code', async () => {
    await submit('setcolor', { fields: { color: '#112233' } }); assert.equal(draft().color, 0x112233);
    await submit('setcolor', { fields: { color: 'red' } }); assert.equal(draft().color, 0x112233);
    await submit('setcolor', {}); assert.equal(draft().color, null);
  });

  console.log('columns');
  await t('the layout in the screenshot: 3 columns with number pictures, divider, footer, twice', async () => {
    await fresh();
    for (let s = 0; s < 2; s++) {
      for (let c = 0; c < 3; c++) await submit('new-column', { fields: { title: `قانون ${c}`, text: 'نص' }, files: [pic('four.png')] });
      await submit('new-image', { files: [pic('a.png')] });
      await submit('new-footer', { fields: { text: 'https://discord.gg/blr\nproperty of blacklist rp' } });
    }
    const p = current.payload; valid(p);
    assert.equal(p.embeds.length, 2);
    for (const e of p.embeds) { assert.equal(e.fields.length, 3); assert(e.fields.every(f => f.inline && /^<:em_\w+:\d+>$/.test(f.name))); assert(e.image && e.footer); }
    assert.equal(p.files.length, 1, 'the same divider is uploaded once'); assert.equal(emojiCalls.length, 1, 'the same number is uploaded once');
    assert(emojiCalls[0].attachment.length < 256 * 1024 && /^\w{2,32}$/.test(emojiCalls[0].name));
  });
  await t('adding the first column reopens the panel as classic; removing it goes back', async () => {
    await fresh(); await submit('new-text', { fields: { text: 'a' } });
    let i = await submit('new-column', { fields: { text: 'c' } }); assert.deepEqual(i.log.map(l => l[0]), ['defer', 'followUp', 'deleteReply']); valid(current.payload);
    i = await press('remove'); assert.equal(i.log[1][0], 'edit'); assert.equal(i.log[1][1].content, null); assert(i.log[1][1].flags & V2);
  });
  await t('every order of blocks gives a valid embed', async () => {
    const mk = { text: { text: 'a' }, column: { text: 'b' }, space: {}, line: {}, footer: { text: 'f' }, image: { files: draftFile(), size: 'full', align: 'center' }, side: { text: 's', files: draftFile() } };
    const ts = Object.keys(mk); let n = 0;
    for (const a of ts) for (const b of ts) for (const c of ts) for (const e of ts) {
      const list = [a, b, c, e].map(type => ({ type, title: '', ...mk[type] })), r = await compile(list, 1); n++;
      if (r.mode === 'embed') for (const m of r.body.embeds) { assert(m.description || m.fields || m.image || m.footer, list.map(x => x.type).join()); assert((m.fields || []).length <= 25); }
      const want = list.filter(x => 'files' in x).length;
      assert.equal((JSON.stringify(r.body).match(/attachment:/g) || []).length, want);
    }
    assert.equal(n, 2401);
  });

  console.log('limits');
  await t('a full draft of 25 blocks still gives a panel Discord accepts', async () => {
    await fresh(); for (let k = 0; k < 27; k++) await submit('new-text', { fields: { text: `t${k}` } });
    assert.equal(draft().blocks.length, 25); valid(current.payload); assert(/Show preview/.test(header(current.payload)));
    const i = await press('preview'); assert.equal(i.log[1][0], 'followUp'); valid(i.log[1][1]);
  });
  await t('too much text is explained and cannot be posted', async () => {
    await fresh(); for (let k = 0; k < 2; k++) await submit('new-text', { fields: { text: 'x'.repeat(2500) } });
    assert(/5000 characters/.test(header(current.payload))); const n = sent.length; await submit('send', { choice: CH }); assert.equal(sent.length, n);
  });
  await t('every form is valid', async () => {
    for (const x of ['text', 'image', 'column', 'side', 'footer']) { await fresh(); const m = (await press(`add-${x}`)).log[0][1]; assert(m.title.length <= 45 && m.components.length <= 5); for (const c of m.components) assert(c.label.length <= 45 && (c.description || '').length <= 100); }
  });

  console.log('posting and editing');
  await t('posts exactly once, even on a double submit, and never pings', async () => {
    await fresh(); await submit('new-text', { fields: { text: 'rules' } }); const n = sent.length;
    const [a, b] = [ix('modal', `emb:send:${K}`, { choice: CH }), ix('modal', `emb:send:${K}`, { choice: CH })];
    await Promise.all([maker.handle(a), maker.handle(b)]); await submit('send', { choice: CH });
    assert.equal(sent.length, n + 1); assert.deepEqual(sent[n].payload.allowedMentions, { parse: [] }); valid(sent[n].payload);
    assert(!draft()); assert(/Posted in/.test(header(current.payload)));
  });
  await t('missing channel permissions are named and the draft is kept', async () => {
    await fresh(); await submit('new-text', { fields: { text: 'x' } }); await submit('send', { choice: CH2 });
    assert(/Send Messages, Embed Links, Attach Files/.test(header(current.payload))); assert.equal(draft().blocks.length, 1);
  });
  await t('edit after a restart changes the same message', async () => {
    store._reset(); const m = sent[sent.length - 1], n = sent.length, key = `e${m.id}`;
    const list = maker.listPosts(guild, ''); assert.equal(list[0].value, m.id); assert(/#rules · rules/.test(list[0].name));
    current = null; await maker.openEdit(ix('slash'), m.url); await submit('new-image', { key, files: [pic('a.png')] }); await press('save', { key });
    assert.equal(sent.length, n); assert.equal(m.edits.length, 1); valid(m.edits[0]); assert.equal(store.load().posts[m.id].blocks.length, 2);
  });
  await t('adding columns to a posted card reposts it and removes the old one', async () => {
    const m = sent[sent.length - 1], key = `e${m.id}`; current = null;
    await maker.openEdit(ix('slash'), m.id); await submit('new-column', { key, fields: { text: 'c' } }); assert(/post it again/.test(header(current.payload)));
    await press('save', { key }); assert(m.deleted); assert.equal(sent.length > 1, true); assert(!store.load().posts[m.id] && store.load().posts[sent[sent.length - 1].id]);
  });
  await t('posts the maker did not make are refused; an unfinished embed is still there after a restart', async () => {
    const i = ix('slash'); await maker.openEdit(i, '123456789012345678'); assert(/only edit posts/.test(i.log[0][1]));
    await fresh(); await submit('new-text', { fields: { text: 'keep me' } }); store._reset(); await open(); assert(/unfinished/.test(header(current.payload)));
  });
  await t('discord.js builds the real request for a card and for embeds', async () => {
    const c = new Client({ intents: [GatewayIntentBits.Guilds] });
    for (const blocks of [[{ type: 'text', text: 'x' }, { type: 'image', files: draftFile(), size: 'full' }], [{ type: 'column', text: 'x' }, { type: 'image', files: draftFile(), size: 'full' }]]) {
      const { toMessage } = require('../utils/embedMaker/compile.js');
      const p = await new MessagePayload({ client: c }, toMessage(await compile(blocks, 1))).resolveBody().resolveFiles();
      assert.equal(p.files.length, 1); assert(p.body.attachments.length === 1);
    }
  });

  server.close();
  fs.rmSync(process.env.BL_EMBED_MAKER_DIR, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
let saved = null;
function draftFile() { if (!saved) saved = fs.readdirSync(path.join(process.env.BL_EMBED_MAKER_DIR, 'files')).slice(0, 1); return saved; }
