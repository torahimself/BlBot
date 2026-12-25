'use strict';
// node dev/test-embed-maker.js — /embed: admin check, panel, blocks, columns, posting once, editing. No Discord needed.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
process.env.BL_EMBED_MAKER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'embed-maker-'));
const { Collection, PermissionsBitField, PermissionFlagsBits, MessageFlags, MessageFlagsBitField, MessagePayload, Client, GatewayIntentBits, ModalSubmitInteraction, ModalSubmitFields } = require('discord.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const maker = require('../utils/embedMaker/index.js');
const store = require('../utils/embedMaker/store.js');
const media = require('../utils/social/media.js');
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
const client = { application: { emojis: { fetch: async () => new Collection(), create: async (o) => { emojiCalls.push(o); return { id: `50000000000000000${emojiCalls.length}`, name: o.name, animated: /^data:image\/(gif|webp)/.test(o.attachment) }; } } } };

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
  emojis: { cache: new Collection([['700000000000000001', { id: '700000000000000001', name: 'pepe', animated: false }],
    ...Array.from({ length: 60 }, (_, i) => [`7100000000000000${10 + i}`, { id: `7100000000000000${10 + i}`, name: `emote_${10 + i}`, animated: i === 0 }])]), fetch: async () => {} } };

// Forms are read with discord.js's own classes, from the exact form the maker showed: a field that form
// does not have throws here just like it does in the real bot.
function submitted(modal, { fields = {}, files = [], choice } = {}) {
  const resolved = { attachments: {}, channels: {} };
  const raw = modal.components.map(l => {
    const c = l.component, out = { type: c.type, custom_id: c.custom_id };
    if (c.type === 4) { out.value = fields[c.custom_id] !== undefined ? fields[c.custom_id] : (c.value || ''); assert(out.value.length <= c.max_length); }
    else if (c.type === 3) { const v = fields[c.custom_id] || c.options.find(o => o.default).value; assert(c.options.some(o => o.value === v), `no option ${v}`); out.values = [v]; }
    else if (c.type === 19) { assert(!c.required || files.length, 'the picture is required'); out.values = files.map((f, i) => { resolved.attachments[`${i + 1}`] = { id: `${i + 1}`, filename: f.name, size: f.size, url: f.url, proxy_url: f.url }; return `${i + 1}`; }); }
    else if (c.type === 8) { out.values = [choice]; resolved.channels[choice] = { id: choice, type: 0, name: 'x' }; }
    return { type: 18, component: out };
  });
  const fakeClient = { channels: { _add: (c) => ({ ...c, _clone: () => ({ ...c, _patch() {} }) }) } };
  return new ModalSubmitFields(raw.map(c => ModalSubmitInteraction.transformComponent(c, resolved, { client: fakeClient, guild: null })), resolved);
}

let current = null;           // the message the panel is in
function ix(kind, customId, { perms = ADMIN, user = U, values, channelId = CH, fields } = {}) {
  const log = [];
  return { log, customId, guild, client, channelId, fields, user: { id: user }, memberPermissions: perms, values, message: kind === 'slash' ? null : current,
    isButton: () => kind === 'button', isMessageComponent: () => kind === 'button' || kind === 'select', isModalSubmit: () => kind === 'modal',
    isAutocomplete: () => false, isChatInputCommand: () => kind === 'slash', isStringSelectMenu: () => kind === 'select',
    showModal: async (m) => { log.push(['modal', m.toJSON()]); }, deferUpdate: async () => { log.push(['defer']); }, reply: async (p) => { log.push(['reply', p]); },
    followUp: async (p) => { log.push(['followUp', p]); valid(p); }, editReply: async (p) => { log.push(['edit', p]); if (typeof p === 'object') land(p); return p; },
    options: { getSubcommand: () => 'create', getString: () => null, getChannel: () => ({ id: channelId }) } };
}
const land = (p) => { valid(p); current = { flags: new MessageFlagsBitField((Number(p.flags) || 0) & V2), payload: p }; };
let K = '';                    // the key of the draft in the newest panel
const keyOf = (prefix) => Object.keys(store.load().drafts).filter(k => k.startsWith(`${prefix}-`)).pop();
const all = (list) => list.flatMap(c => [c, ...all(c.components || []), ...(c.accessory ? [c.accessory] : [])]);
const ids = () => all(current.payload.components).map(c => c.custom_id).filter(Boolean);
async function press(action, o = {}) { const i = ix('button', `emb:${action}:${o.key || K}`, o); await maker.handle(i); return i; }
async function send(modal, o) { const i = ix('modal', modal.custom_id, { ...o, fields: submitted(modal, o) }); await maker.handle(i); return i; }
/** Picks a part in the real menu, fills in the form it opens and sends it. */
async function add(type, o = {}) {
  const id = ids().find(x => x.startsWith(`emb:add:${o.key || K}`));
  const i = ix('select', id, { values: [type] }); await maker.handle(i);
  assert.equal(i.log[0][0], 'modal'); assert.notEqual(ids().find(x => x.startsWith('emb:add:')), id, 'the menu is reset');
  return send(i.log[0][1], o);
}
/** Clicks a part's ✏️ button and sends its form. */
async function edit(block, o = {}) { const i = await press(`edit-${block.id}`, o); return send(i.log[0][1], o); }
async function post(o) { const i = await press('post', o); return send(i.log[0][1], o); }
async function open(channelId = CH) { current = null; const i = ix('slash', null, { channelId }); await cmd.execute(i); K = keyOf(`n${U}`); return i; }
async function fresh() { store.load().drafts = {}; await open(); }
const pic = (name) => ({ name, size: 100, url: `${base}/${name}` });
const draft = (k = K) => store.load().drafts[k];
const types = () => draft().blocks.map(b => b.type);
const header = (p) => p.content || p.components[0].content;

// Every payload must be one Discord accepts, and attachment:// links must point at files that are sent.
function valid(p) {
  const urls = JSON.stringify(p).match(/attachment:\/\/[\w.]+/g) || [];
  const names = (p.files || []).map(f => f.name);
  for (const u of urls) assert(names.includes(u.slice(13)), `missing file for ${u}`);
  for (const f of p.files || []) assert(Buffer.isBuffer(f.attachment) || fs.existsSync(f.attachment));
  assert(names.length <= 10 && (p.content || '').length <= 2000);
  if ((Number(p.flags) || 0) & V2) {
    const list = all(p.components), cids = list.map(c => c.custom_id).filter(Boolean);
    assert(!p.content && !(p.embeds || []).length); assert(countComponents(p.components) <= 40, 'over 40 components');
    assert(list.reduce((n, c) => n + (c.content || '').length, 0) <= 4000, 'over 4000 characters');
    assert(list.every(c => c.type !== 10 || c.content)); assert.equal(new Set(cids).size, cids.length);
  }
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
  await t('a non-admin gets nothing from the command, the edit list, the buttons or the forms', async () => {
    const i = ix('slash', null, { perms: NOBODY }); await cmd.execute(i);
    assert(/Only administrators/.test(i.log[0][1])); assert.equal(Object.keys(store.load().drafts).length, 0);
    const o = ix('select', 'emb:open:list:1', { perms: NOBODY, values: ['p1'] }); await maker.handle(o); assert.equal(o.log[0][0], 'reply');
    await fresh(); await add('text', { fields: { text: 'x' } }); const form = (await press('post')).log[0][1];
    for (const r of [await press('post', { perms: NOBODY }), await send(form, { perms: NOBODY, choice: CH })]) assert.equal(r.log[0][0], 'reply');
    assert.equal(sent.length, 0);
  });
  await t("another admin can't use someone's panel", async () => { assert(/closed/.test((await press('preview', { user: '300000000000000009' })).log[0][1].content)); });
  await t('clicks reach the maker through interactionCreate, unchanged by the picture replies', async () => {
    await fresh(); const i = ix('button', `emb:color:${K}`); await interactionCreate.execute(i);
    assert.equal(i.log[0][0], 'modal'); assert(!i.__blPictures);
  });

  console.log('building');
  await t('every part can be added and edited through its own form', async () => {
    await fresh();
    const o = { text: { fields: { text: 'a' } }, image: { files: [pic('a.png')] }, column: { fields: { text: 'c' } }, side: { fields: { text: 's' }, files: [pic('b.png')] }, space: {}, line: {}, footer: { fields: { text: 'f' } } };
    for (const [type, x] of Object.entries(o)) { await add(type, x); assert(!/❌/.test(header(current.payload)), `${type}: ${header(current.payload)}`); }
    assert.deepEqual(types(), Object.keys(o));
    for (const b of [...draft().blocks]) { await edit(b); assert(!/❌/.test(header(current.payload)), `${b.type}: ${header(current.payload)}`); }
    assert.deepEqual(types(), Object.keys(o)); assert.equal(draft().blocks[1].files.length, 1);
  });
  await t('every part shows an edit button inside the embed', async () => {
    await fresh(); await add('text', { fields: { title: 'Hi', text: 'one' } }); await add('image', { files: [pic('a.png')] }); await add('side', { fields: { text: 's' }, files: [pic('b.png')] });
    const box = current.payload.components[1]; assert.equal(box.type, 17);
    const inside = all(box.components).map(c => c.custom_id).filter(Boolean); assert.deepEqual(inside, draft().blocks.map(b => `emb:edit-${b.id}:${K}`));
    assert.equal(box.components[0].components[0].content, '# Hi\none');
  });
  await t('the Place menu: top, under another part, stay, remove', async () => {
    await fresh(); for (const x of ['1', '2', '3', '4']) await add('text', { fields: { text: x } });
    const order = () => draft().blocks.map(b => b.text).join(''); const at = (x) => draft().blocks.find(b => b.text === x);
    await edit(at('3'), { fields: { place: 'top' } }); assert.equal(order(), '3124');
    await edit(at('3'), { fields: { place: `after-${at('4').id}` } }); assert.equal(order(), '1243');
    await edit(at('1'), { fields: { place: `after-${at('2').id}` } }); assert.equal(order(), '2143');
    await edit(at('1'), { fields: { text: '9' } }); assert.equal(order(), '2943');
    await edit(at('9'), { fields: { place: 'remove' } }); assert.equal(order(), '243');
    await add('text', { fields: { text: '0', place: 'top' } }); await add('text', { fields: { text: '5', place: `after-${at('2').id}` } }); assert.equal(order(), '02543');
  });
  await t('small centred picture: a wide strip with the picture in the middle', async () => {
    await fresh(); await add('image', { fields: { size: 'small-center' }, files: [pic('a.png')] });
    const c = await compile(draft().blocks, null);
    const img = await loadImage(fs.readFileSync(c.files[0].attachment)); assert.equal(img.width, 2000);
    const x = createCanvas(1000, img.height / 2), g = x.getContext('2d'); g.drawImage(img, 0, 0, 1000, img.height / 2);
    assert.equal(g.getImageData(20, 20, 1, 1).data[3], 0); assert(g.getImageData(500, 20, 1, 1).data[0] > 200);
  });
  await t('a square picture at full width gets blurred sides; wide, see-through and "original" ones stay as they are', async () => {
    const out = async (blocks) => { const f = (await compile(blocks, null)).files[0]; return [f.name, await loadImage(fs.readFileSync(f.attachment))]; };
    const look = async (file, size = 'full') => { await fresh(); await add('image', { files: [pic(file)], fields: { size: `${size}-center` } }); const b = draft().blocks; return [b[0].files[0], ...await out(b)]; };
    const half = createCanvas(300, 300), g = half.getContext('2d'); g.fillStyle = '#f00'; g.fillRect(0, 0, 300, 150); g.fillStyle = '#00f'; g.fillRect(0, 150, 300, 150); files['/half.png'] = half.toBuffer('image/png');
    const clear = createCanvas(300, 300); clear.getContext('2d').fillRect(100, 100, 50, 50); files['/clear.png'] = clear.toBuffer('image/png');
    const [src, name, img] = await look('half.png'); assert.notEqual(name, src); assert(Math.abs(img.width / img.height - 16 / 9) < 0.01);
    const x = createCanvas(img.width, img.height).getContext('2d'); x.drawImage(img, 0, 0);
    const at = (px, py) => x.getImageData(Math.round(img.width * px), Math.round(img.height * py), 1, 1).data;
    assert(at(0.5, 0.02)[0] > 230 && at(0.5, 0.98)[2] > 230, 'nothing is cropped'); assert(at(0.02, 0.05)[3] === 255 && at(0.02, 0.05)[0] < 220 && at(0.02, 0.05)[0] > 80, 'the side is a darker copy');
    for (const [f, size] of [['a.png', 'full'], ['clear.png', 'full'], ['half.png', 'original']]) { const [s0, n] = await look(f, size); assert.equal(n, s0, f); }
  });
  await t('side by side pictures become one strip; huge ones shrink; non-pictures are refused', async () => {
    await fresh(); await add('image', { files: [pic('a.png'), pic('b.png'), pic('big.png')] });
    const f = (await compile(draft().blocks, 1)).files; assert.equal(f.length, 1); assert.equal((await loadImage(fs.readFileSync(f[0].attachment))).width, 2000);
    assert.equal((await loadImage(fs.readFileSync(store.filePath(draft().blocks[0].files[2])))).width, 1600);
    await add('image', { files: [pic('x.txt')] }); assert(/not a picture/.test(header(current.payload))); assert.equal(draft().blocks.length, 1);
  });
  await t('pictures and GIFs over 10 MB are compressed; the GIF stays animated', async () => {
    const W = 2400, H = 1800, c = createCanvas(W, H), g = c.getContext('2d'), px = g.createImageData(W, H);
    for (let i = 0; i < px.data.length; i++) px.data[i] = i % 4 === 3 ? 255 : Math.random() * 256;
    g.putImageData(px, 0, 0); files['/noise.png'] = c.toBuffer('image/png'); assert(files['/noise.png'].length > 10 * 1024 * 1024);
    await fresh(); await add('image', { files: [{ ...pic('noise.png'), size: files['/noise.png'].length }] }); assert(!/❌/.test(header(current.payload)), header(current.payload));
    const still = fs.statSync(store.filePath(draft().blocks[0].files[0])).size; console.log(`      picture: ${(files['/noise.png'].length / 1048576).toFixed(1)} MB → ${(still / 1048576).toFixed(2)} MB`); assert(still < 3 * 1024 * 1024);
    const bin = await media.getFfmpeg(); if (!bin) return console.log('      (no ffmpeg here, GIF part skipped)');
    const tmp = media.tmpPath('gif'); await media.run(bin, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=700x500:rate=20:duration=2.5,noise=alls=60:allf=t', tmp]);
    files['/big.gif'] = fs.readFileSync(tmp); media.rm(tmp); assert(files['/big.gif'].length > 10 * 1024 * 1024);
    await fresh(); await add('image', { files: [{ ...pic('big.gif'), size: files['/big.gif'].length }] }); assert(!/❌/.test(header(current.payload)), header(current.payload));
    const f = draft().blocks[0].files[0], size = fs.statSync(store.filePath(f)).size; console.log(`      GIF: ${(files['/big.gif'].length / 1048576).toFixed(1)} MB → ${(size / 1048576).toFixed(2)} MB`);
    assert(f.endsWith('.gif') && size <= 8 * 1024 * 1024); assert((await media.probe(store.filePath(f))).duration > 2);
  });
  await t('editing a picture without a new upload keeps the picture', async () => {
    await fresh(); await add('image', { files: [pic('a.png'), pic('b.png')] }); const old = [...draft().blocks[0].files]; await edit(draft().blocks[0], { fields: { size: 'medium-left' } });
    assert.deepEqual(draft().blocks[0].files, old); assert.equal(draft().blocks[0].size, 'medium');
  });
  await t(':emoji:, @Role and #channel become real; made ones are left alone', () => {
    assert.equal(maker.resolveNames(':pepe: @Seller Verified in #rules, <:pepe:700000000000000001> :nope: 10:30', guild),
      '<:pepe:700000000000000001> <@&600000000000000002> in <#200000000000000001>, <:pepe:700000000000000001> :nope: 10:30');
  });
  await t('colour: hex, empty, and a wrong code', async () => {
    const color = async (c) => send((await press('color')).log[0][1], { fields: { color: c } });
    await color('#112233'); assert.equal(draft().color, 0x112233); await color('red'); assert.equal(draft().color, 0x112233); await color(''); assert.equal(draft().color, null);
  });
  await t('a title is always bigger than anything typed in the text', () => {
    const { heading, column } = require('../utils/embedMaker/text.js');
    assert.equal(heading({ title: '# Hi #', text: '# big\n## medium\n### x\nnormal\n-# small\n#tag' }), '# Hi\n## big\n### medium\n### x\nnormal\n-# small\n#tag');
    assert.equal(column({ title: 'T', text: '# big\n-# small\nx' }), '**T**\n**big**\nsmall\nx');
  });
  await t('mostly Arabic lines are marked right to left after their "# "; English and code are not', () => {
    const { direction } = require('../utils/embedMaker/text.js'), R = '\u2067', P = '\u2069';
    assert.equal(direction('# اهلا BLR!\nhello يا\n```\nنص\n```\n-# نص <:LongEnglishName:123>'), `# ${R}اهلا BLR!${P}\nhello يا\n\`\`\`\nنص\n\`\`\`\n-# ${R}نص <:LongEnglishName:123>${P}`);
  });
  const emoteMenu = () => all(current.payload.components).find(c => (c.custom_id || '').startsWith('emb:emote:'));
  const choose = async (id) => { const i = ix('select', emoteMenu().custom_id, { values: [id] }); await maker.handle(i); return i; };
  await t('"::" opens the emote list: pick, page, search, skip', async () => {
    await fresh(); await add('text', { fields: { title: 'اهلا ::', text: 'one :: two ::\nstd::cout ::' } });
    assert(/Which emote/.test(header(current.payload))); assert.equal(emoteMenu().options.length, 25); assert(!ids().some(x => x.startsWith('emb:post')));
    await choose('700000000000000001'); assert.equal(draft().blocks[0].title, 'اهلا <:pepe:700000000000000001>');
    assert.equal(emoteMenu().options[0].value, '700000000000000001', 'the last used emote comes first');
    await press('emotenext'); await press('emotenext'); assert.equal(emoteMenu().options.length, 11);
    await send((await press('emotesearch')).log[0][1], { fields: { name: 'EMOTE_10' } }); assert.equal(emoteMenu().options.length, 1);
    await choose('710000000000000010'); assert(draft().blocks[0].text.startsWith('one <a:emote_10:710000000000000010> two ::'));
    await send((await press('emotesearch')).log[0][1], { fields: { name: 'zzz' } }); assert(/No emote has/.test(header(current.payload))); assert.equal(emoteMenu().options.length, 25);
    await press('emoteskip'); await choose('700000000000000001');
    assert.equal(draft().blocks[0].text, 'one <a:emote_10:710000000000000010> two \nstd::cout <:pepe:700000000000000001>');
    assert(!emoteMenu() && ids().some(x => x.startsWith('emb:post')), 'back to the normal controls');
  });
  await t('the form shows :pepe: instead of the long code, and saving it keeps the emote', async () => {
    const m = (await press(`edit-${draft().blocks[0].id}`)).log[0][1]; const before = draft().blocks[0].text;
    assert(m.components[1].component.value.endsWith(':pepe:')); await send(m); assert.equal(draft().blocks[0].text, before.trim());
    assert.equal(maker.shortNames('<:gone:999999999999999999> <@&600000000000000002>', guild), '<:gone:999999999999999999> <@&600000000000000002>');
  });
  await t('Edit always opens the current text: no form id is ever used twice', async () => {
    await fresh(); await add('text', { fields: { text: 'old' } });
    const form = async () => (await press(`edit-${draft().blocks[0].id}`)).log[0][1];
    const a = await form(), b = await form(); assert.notEqual(a.custom_id, b.custom_id); assert(a.custom_id.length <= 100);
    const id = draft().blocks[0].id; await press('reset'); await add('text', { fields: { text: 'new' } });
    assert.notEqual(draft().blocks[0].id, id); assert.equal((await form()).components[1].component.value, 'new');
  });
  await t('each channel has its own embed, and opening it again closes the older panel', async () => {
    await fresh(); await add('text', { fields: { text: 'for rules' } }); const first = K;
    await open(CH2); const second = K; assert.notEqual(first, second); assert.equal(draft().blocks.length, 0); await add('text', { fields: { text: 'for locked' } });
    assert.equal(draft(first).blocks[0].text, 'for rules'); assert(header(current.payload).includes(`<#${CH2}>`));
    await open(CH); assert.equal(draft().blocks[0].text, 'for rules'); assert.notEqual(K, first);
    assert(/closed/.test((await press('reset', { key: first })).log[0][1].content)); assert.equal(draft().blocks.length, 1);
    assert.equal(draft(second).blocks[0].text, 'for locked');
  });
  await t('an unfinished embed from the previous version is kept', async () => {
    store.load().drafts = { [`n${U}`]: { guildId: G, channelId: '1', messageId: null, blocks: [{ id: 1, type: 'text', title: '', text: 'mine' }], color: 1, nextId: 2 } };
    await open(CH); assert.equal(draft().blocks[0].text, 'mine'); assert.equal(draft().channelId, CH); assert.equal(Object.keys(store.load().drafts).length, 1);
  });
  await t('emote names typed with spaces or capitals are found; unknown ones are pointed out', async () => {
    assert.equal(maker.resolveNames('a :Emote 11: b :PEPE:', guild), 'a <:emote_11:710000000000000011> b <:pepe:700000000000000001>');
    await fresh(); await add('text', { fields: { text: 'hi :no such one: 10:30' } }); assert(/\*\*no such one\*\*/.test(header(current.payload)));
  });
  await t('Help explains every part and shows an example', async () => {
    const [, p] = (await press('help')).log[1]; for (const n of ['Text', 'Image', 'Column', 'Space', 'Line', 'Footer', 'Place']) assert(p.content.includes(`**${n}**`), n);
    assert.equal(p.embeds[0].fields.length, 3);
  });

  console.log('columns');
  await t('the layout in the screenshot: 3 columns with number pictures, divider, footer, twice', async () => {
    await fresh();
    for (let s = 0; s < 2; s++) {
      for (let c = 0; c < 3; c++) await add('column', { fields: { title: `قانون ${c}`, text: 'نص' }, files: [pic('four.png')] });
      await add('image', { files: [pic('a.png')] });
      await add('footer', { fields: { text: 'https://discord.gg/blr\nproperty of blacklist rp' } });
    }
    const p = (await press('preview')).log[1][1];
    assert(!(p.flags & V2)); assert.equal(p.embeds.length, 2);
    for (const e of p.embeds) { assert.equal(e.fields.length, 3); assert(e.fields.every(f => f.inline && /^<:em_\w+:\d+>$/.test(f.name))); assert(e.image && e.footer); }
    assert.equal(p.files.length, 1, 'the same divider is uploaded once'); assert.equal(emojiCalls.length, 1, 'the same number is uploaded once');
    assert(emojiCalls[0].attachment.length < 256 * 1024 && /^\w{2,32}$/.test(emojiCalls[0].name));
  });
  await t('boxes under each other get the same width: every one has a full-width picture', async () => {
    const col = { type: 'column', title: 'a', text: 'b' }, img = { type: 'image', files: draftFile(), size: 'full', align: 'center' };
    const r = await compile([{ type: 'text', title: 't', text: 'x' }, img, { type: 'footer', text: 'f' }, col, col, col], 1);
    assert.equal(r.body.embeds.length, 2); assert(r.body.embeds.every(e => e.image)); assert.equal(r.body.embeds[1].image.url, 'attachment://spacer.png'); assert(r.files.some(f => f.name === 'spacer.png'));
    const s = await loadImage(fs.readFileSync(store.filePath('spacer.png'))); assert.equal(s.width, 1000); assert(s.height <= 10);
    assert(!(await compile([col, col], 1)).body.embeds[0].image, 'a single box needs none');
  });
  await t('the emote on top of a column can be typed, picked, swapped with an upload, and cleared', async () => {
    const icon = () => draft().blocks[0].icon, set = (fields, files) => edit(draft().blocks[0], { fields, files });
    await fresh(); await add('column', { fields: { text: 'x', icon: ':pepe:' } }); assert.equal(icon(), '<:pepe:700000000000000001>');
    const m = (await press(`edit-${draft().blocks[0].id}`)).log[0][1]; assert.equal(m.components.length, 5); assert.equal(m.components[1].component.value, ':pepe:');
    await set({}); assert.equal(icon(), '<:pepe:700000000000000001>', 'saving without changes keeps it');
    await set({ icon: 'emote 10' }); assert.equal(icon(), '<a:emote_10:710000000000000010>');
    for (const e of ['🔥', '❤️', '1️⃣', '🇸🇦', '👍🏽']) { await set({ icon: e }); assert.equal(icon(), e); }
    await set({ icon: '::' }); assert(emoteMenu()); await choose('700000000000000001'); assert.equal(icon(), '<:pepe:700000000000000001>'); assert(!emoteMenu());
    await set({ icon: 'nothing' }); assert(/no emote called \*\*nothing\*\*/.test(header(current.payload)) && emoteMenu()); await press('emoteskip'); assert(!icon());
    await set({}, [pic('four.png')]); assert(/^<:em_/.test(icon())); await set({ text: 'y' }); assert(/^<:em_/.test(icon()), 'an upload stays');
    await set({ icon: ':pepe:' }); await set({ icon: '' }); assert(!icon()); assert(!JSON.stringify(store.load()).includes('unknown'));
    const f = (await compile([{ type: 'column', title: '', text: 'x', icon: '🔥' }], 1)).body.embeds[0].fields[0]; assert.equal(f.name, '🔥');
  });
  await t('a GIF on top of a column keeps moving, whether it is small or needs compressing', async () => {
    const bin = await media.getFfmpeg(); if (!bin) return console.log('      (no ffmpeg here, skipped)');
    const make = async (name, src) => { const f = media.tmpPath('gif'); await media.run(bin, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', src, f]); files[`/${name}`] = fs.readFileSync(f); media.rm(f); };
    await make('tiny.gif', 'testsrc=size=64x64:rate=10:duration=1'); await make('heavy.gif', 'testsrc2=size=300x200:rate=20:duration=2,noise=alls=40:allf=t');
    assert(files['/tiny.gif'].length < 262144 && files['/heavy.gif'].length > 262144);
    for (const name of ['tiny.gif', 'heavy.gif']) {
      await fresh(); await add('column', { fields: { text: 'x' }, files: [pic(name)] }); assert(!/❌/.test(header(current.payload)), header(current.payload));
      const icon = draft().blocks[0].icon; assert(/^<a:ema_[0-9a-f]{16}:\d+>$/.test(icon), icon);
      const out = Buffer.from(emojiCalls.at(-1).attachment.split(',')[1], 'base64'); assert(out.length <= 262144); assert.equal(out.toString('latin1', 0, 4), 'GIF8');
      const f = media.tmpPath('gif'); fs.writeFileSync(f, out); const p = await media.probe(f); media.rm(f); assert(p.duration > 0.8, 'still moves');
      await edit(draft().blocks[0], { fields: { text: 'y' } }); assert.equal(draft().blocks[0].icon, icon, 'kept when only the text changes');
      const n = emojiCalls.length; await edit(draft().blocks[0], { files: [pic(name)] }); assert.equal(emojiCalls.length, n, 'uploaded once');
      assert.equal((await compile(draft().blocks, 1)).body.embeds[0].fields[0].name, icon);
    }
  });
  await t('no # or -# ever ends up in a column or field, where Discord would print it', async () => {
    const T = 'الربط', text = '# كبير\n## x\n-# small\nنص';
    for (const icon of [null, '<:x:1>']) {
      const r = await compile([{ type: 'column', title: T, text, icon }, { type: 'text', title: T, text }, { type: 'column', title: `# ${T}`, text }, { type: 'text', title: '', text: '-# only small' }, { type: 'column', title: '', text: 'x' }, { type: 'text', title: '', text: 'plain' }], 1);
      const f = r.body.embeds.flatMap(e => e.fields || []); assert.equal(f.length, 4);
      for (const x of f) assert(!/^\W*#/m.test(x.name + '\n' + x.value) && !/-#/.test(x.value), JSON.stringify(x));
      assert(r.body.embeds[1].description.startsWith('# '), 'a titled text after columns keeps its big title');
    }
  });
  await t('every order of parts gives a valid embed', async () => {
    const mk = { text: { text: 'a' }, column: { text: 'b' }, space: {}, line: {}, footer: { text: 'f' }, image: { files: draftFile(), size: 'full', align: 'center' }, side: { text: 's', files: draftFile() } };
    const ts = Object.keys(mk); let n = 0;
    for (const a of ts) for (const b of ts) for (const c of ts) for (const e of ts) {
      const list = [a, b, c, e].map(type => ({ type, title: '', ...mk[type] })), r = await compile(list, 1); n++;
      if (r.mode === 'embed') for (const m of r.body.embeds) { assert(m.description || m.fields || m.image || m.footer, list.map(x => x.type).join()); assert((m.fields || []).length <= 25); }
      assert.equal((JSON.stringify(r.body).match(/attachment:\/\/(?!spacer)/g) || []).length, list.filter(x => 'files' in x).length);
    }
    assert.equal(n, 2401);
  });

  console.log('limits');
  await t('a full post of 24 parts: every page is accepted and every part can be reached', async () => {
    for (const [type, o] of [['text', { fields: { title: 'T', text: 'x'.repeat(150) } }], ['side', { fields: { text: 's' }, files: [pic('a.png')] }], ['column', { fields: { title: 'T', text: 'y'.repeat(200) } }]]) {
      await fresh(); for (let k = 0; k < 24; k++) await add(type, o);
      assert.equal(draft().blocks.length, 24); assert(all(current.payload.components).find(c => c.type === 3).disabled);
      const seen = new Set(); while (draft().page > 0) await press('prev');
      for (let g = 0; g < 24; g++) { ids().filter(x => x.startsWith('emb:edit-')).forEach(x => seen.add(x)); await press('next'); }
      assert.equal(seen.size, 24, type);
      if (type !== 'side') { const b = draft().blocks[23]; await edit(b, { fields: { text: 'z :: ' + 'w'.repeat(150) } }); assert(emoteMenu()); }
      for (const b of [draft().blocks[0], draft().blocks[12], draft().blocks[23]]) { const m = (await press(`edit-${b.id}`)).log[0][1]; assert(m.components.at(-1).component.options.length <= 25); }
    }
  });
  await t('too much text is explained and cannot be posted', async () => {
    await fresh(); for (let k = 0; k < 2; k++) await add('text', { fields: { text: 'x'.repeat(2500) } });
    assert(/5000 characters/.test(header(current.payload))); const n = sent.length; await post({ choice: CH }); assert.equal(sent.length, n);
  });
  await t('every form is valid', async () => {
    for (const x of ['text', 'image', 'column', 'side', 'space', 'line', 'footer']) { await fresh(); const i = ix('select', `emb:add:${K}:1`, { values: [x] }); await maker.handle(i); const m = i.log[0][1]; assert(m.title.length <= 45 && m.components.length <= 5); for (const c of m.components) assert(c.label.length <= 45 && (c.description || '').length <= 100); }
  });

  console.log('posting and editing');
  await t('a panel left open from the old version is redrawn, not broken', async () => {
    await fresh(); current = { flags: new MessageFlagsBitField(0), payload: {} }; const i = await press('add-text'); assert.equal(i.log[1][1].content, null); assert(ids().length > 3);
  });
  await t('posts exactly once, even on a double submit, and never pings', async () => {
    await fresh(); await add('text', { fields: { text: 'rules' } }); const n = sent.length;
    const form = (await press('post')).log[0][1];
    await Promise.all([send(form, { choice: CH }), send(form, { choice: CH })]); await send(form, { choice: CH });
    assert.equal(sent.length, n + 1); assert.deepEqual(sent[n].payload.allowedMentions, { parse: [] }); valid(sent[n].payload);
    assert(!JSON.stringify(sent[n].payload).includes('emb:'), 'the post has no maker buttons');
    assert(!draft()); assert(/Posted in/.test(header(current.payload)));
  });
  await t('missing channel permissions are named and the draft is kept', async () => {
    await fresh(); await add('text', { fields: { text: 'x' } }); await post({ choice: CH2 });
    assert(/Send Messages, Embed Links, Attach Files/.test(header(current.payload))); assert.equal(draft().blocks.length, 1);
  });
  await t('edit after a restart changes the same message', async () => {
    store._reset(); const m = sent[sent.length - 1], n = sent.length;
    current = null; await maker.openEdit(ix('slash'), m.url); const key = keyOf(`e${m.id}`); await add('image', { key, files: [pic('a.png')] }); await press('save', { key });
    assert.equal(sent.length, n); assert.equal(m.edits.length, 1); valid(m.edits[0]); assert.equal(store.load().posts[m.id].blocks.length, 2);
  });
  await t('adding columns to a posted card reposts it and removes the old one', async () => {
    const m = sent[sent.length - 1]; current = null;
    await maker.openEdit(ix('slash'), m.id); const key = keyOf(`e${m.id}`); await add('column', { key, fields: { text: 'c' } }); assert(/post it again/.test(header(current.payload)));
    await press('save', { key }); assert(m.deleted); assert(!store.load().posts[m.id] && store.load().posts[sent[sent.length - 1].id]);
  });
  await t('/embed edit shows a list of unfinished and posted embeds, and opens the chosen one', async () => {
    const edit = async () => { current = null; const i = ix('slash'); i.options = { getSubcommand: () => 'edit', getString: () => null }; await cmd.execute(i); return i.log[0][1]; };
    const pick = async (v) => { current = { flags: new MessageFlagsBitField(0), payload: {} }; const i = ix('select', 'emb:open:list:1', { values: [v] }); await interactionCreate.execute(i); return i; };
    await fresh(); await add('text', { fields: { title: '👩‍👩‍👧'.repeat(30), text: 'x' } });
    const m = sent[sent.length - 1], opts = (await edit()).components[0].components[0].options;
    assert.equal(opts[0].value, `d${CH}`); assert(/Not posted yet · #rules/.test(opts[0].description)); assert(opts.some(o => o.value === `p${m.id}`));
    for (const o of opts) for (const x of [o.label, o.description]) assert(x.length <= 100 && x.isWellFormed(), x);
    await pick(`d${CH}`); assert(/unfinished/.test(header(current.payload)));
    const i = await pick(`p${m.id}`); assert(/editing your post/.test(header(current.payload))); assert.equal(i.log[1][1].content, null);
    const keep = store.load().posts; store.load().posts = {}; store.load().drafts = {}; assert(/nothing to edit/.test(await edit())); store.load().posts = keep;
  });
  await t('posts the maker did not make are refused; an unfinished embed is still there after a restart', async () => {
    const i = ix('slash'); await maker.openEdit(i, '123456789012345678'); assert(/only edit posts/.test(i.log[0][1].content));
    await fresh(); await add('text', { fields: { text: 'keep me' } }); store._reset(); await open(); assert(/unfinished/.test(header(current.payload)));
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
