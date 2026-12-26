'use strict';
// Picture replies (utils/ui/embedCard.js + pictureReplies.js) — node dev/test-pictures.js
const assert = require('assert');
const pr = require('../utils/ui/pictureReplies.js');
const card = require('../utils/ui/embedCard.js');
let passed = 0, failed = 0;
async function t(name, fn) { try { await fn(); passed++; console.log('  ✓', name); } catch (e) { failed++; console.log('  ✗', name, '\n     ', e.message); } }
const PNG = (b) => Buffer.isBuffer(b) && b.slice(1, 4).toString() === 'PNG';
const fakeInteraction = () => ({ user: { id: '1' }, guild: null, client: { users: { cache: new Map() }, channels: { cache: new Map() } }, locale: 'ar' });

(async () => {
  await t('text embeds and plain text become pictures; files, images, links and V2 cards stay as they are', () => {
    assert(pr.convertible({ embeds: [{ title: 'x', description: 'y' }] }));
    assert(!pr.convertible({ embeds: [{ title: 'x', image: { url: 'attachment://a.png' } }] }));
    assert(!pr.convertible({ embeds: [{ title: 'x' }], files: [{}] }));
    assert(!pr.convertible({ embeds: [{ title: 'x' }], textEmbeds: true }));
    assert(pr.textConvertible('✅ done'));
    assert(!pr.textConvertible('look https://x.com/a/status/1'));
    assert(!pr.textConvertible({ content: 'x', flags: 1 << 15 }));
    assert(!pr.textConvertible({ content: '' }));
  });
  await t('renders Arabic and English embeds with fields, emoji, mentions and times', async () => {
    const e = { title: '📖 مساعدة BlBot', description: 'اكتب `.flag 500` في <#1> يا <@2>\n-# صغير <t:1700000000:R>', color: 0x8b5cf6,
      fields: [{ name: '🎮 Games', value: '`.flag`', inline: true }, { name: 'الكازينو', value: '/dice', inline: true }, { name: '​', value: '​', inline: true }], footer: { text: 'Page 1 of 7' } };
    assert(PNG(await card.render(e, { lang: 'ar', resolve: { user: () => 'R', channel: () => 'general' } })));
    assert(PNG(await card.render({ description: '❌ Not enough coins.' }, { lang: 'en' })));
    // painted at twice the layout size, so it is sharp on phones and when opened
    const size = await card.measure(e, { lang: 'ar' }), R = require('../utils/ui/render.js');
    const img = await R.canvas().loadImage(await card.render(e, { lang: 'ar' }));
    assert.deepStrictEqual([img.width, img.height], [size.W * R.SCALE, size.H * R.SCALE]);
  });
  await t('mentions and #channels resolve to names, links keep their text', () => {
    const s = card.resolveText('<@5> in <#6> [docs](https://a.b) </help:1>', { resolve: { user: () => 'Dana', channel: () => 'games' } });
    assert(/@Dana/.test(s) && /games/.test(s) && !/#/.test(s) && /docs/.test(s) && !/https/.test(s) && /`\/help`/.test(s), s);
  });
  await t('decorated channel and member names are drawn plain; corrections and channel links stay text', async () => {
    assert.strictEqual(pr.cleanName('🎲。cas・shop'), 'cas shop');
    assert.strictEqual(pr.cleanName('🎲。casino'), 'casino');
    assert.strictEqual(pr.cleanName('𝓜𝓮𝓻𝓾 ✨'), 'Meru');
    assert.strictEqual(pr.cleanName('✨✨'), null);
    for (const content of ['❌ Only in <#1> or <#2>.', '⏰ Wait 3 hours.']) {        // corrections and channel links stay text
      const out = await pr.convert(fakeInteraction(), { content }, false);
      assert.strictEqual(out.content, content); assert(!out.files);
    }
  });
  await t('a text reply turns into a picture and keeps its pings as text', async () => {
    const out = await pr.convert(fakeInteraction(), { content: '🤝 <@1> wants to trade with <@2>.' }, false);
    assert.strictEqual(out.embeds.length, 0); assert.strictEqual(out.files.length, 1); assert.strictEqual(out.files[0].attachment.slice(8, 12).toString(), 'WEBP');
    assert.strictEqual(out.content, '<@1> <@2>');
  });
  await t('an edit replaces the old picture but keeps the buttons', async () => {
    const comps = [{ type: 1, components: [] }];
    const out = await pr.convert(fakeInteraction(), { embeds: [{ title: 'Hi' }], components: comps }, true);
    assert.deepStrictEqual(out.attachments, []); assert.strictEqual(out.components, comps);
  });
  await t('a wrapped interaction sends pictures through reply / editReply / followUp / update', async () => {
    const sent = []; const it = { ...fakeInteraction(), reply: async (p) => sent.push(p), editReply: async (p) => sent.push(p), followUp: async (p) => sent.push(p), update: async (p) => sent.push(p) };
    pr.wrap(it, null);
    await it.editReply('✅ Saved.'); await it.update({ embeds: [{ description: 'x' }] }); await it.followUp({ content: 'see https://a.b' });
    assert(sent[0].files && sent[1].files && !sent[2].files);
    const it2 = { ...fakeInteraction(), editReply: async (p) => sent.push(p) }; pr.wrap(it2, { pictures: false });
    await it2.editReply('✅ Saved.'); assert.strictEqual(sent[3], '✅ Saved.');
  });
  await t('game channels keep plain text (games draw only their rules and score pictures); `pictures: true` still asks for one', async () => {
    const { BaseGuildTextChannel, Message } = require('discord.js');
    const got = [];
    BaseGuildTextChannel.prototype.send = async function (p) { got.push(p); return p; };
    Message.prototype.edit = async function (p) { got.push(p); return p; };
    pr.installChannelPictures(['game']);
    const mk = (id) => Object.assign(Object.create(BaseGuildTextChannel.prototype), { id, guild: null, client: { users: { cache: new Map() }, channels: { cache: new Map() } }, messages: { cache: new Map() } });
    await mk('game').send({ embeds: [{ title: 'Round 1', description: 'What is 2 + 2?' }] });
    await mk('other').send({ embeds: [{ title: 'Log' }] });
    await mk('other').send({ content: '🎮 Pick a game', pictures: true, allowedMentions: { parse: [] } });
    assert(!got[0].files && got[0].embeds.length === 1, 'game channel → plain text');
    assert(!got[1].files && got[1].embeds.length === 1, 'other channel untouched');
    assert(got[2].files && !('pictures' in got[2]) && !got[2].content, 'forced picture, no ping line');
    const msg = Object.assign(Object.create(Message.prototype), {});
    Object.defineProperty(msg, 'channel', { value: mk('game') });
    Object.defineProperty(msg, 'author', { value: { id: 'bot' } });
    Object.defineProperty(msg, 'client', { value: { user: { id: 'bot' } } });
    await msg.edit({ content: '⏹️ The game was stopped.', embeds: [], components: [] });
    assert(!got[3].files, 'edit → plain text');
  });
  await t('a long embed becomes readable pages with ◀ ▶, and only the member who ran it can turn them', async () => {
    const fields = Array.from({ length: 8 }, (_, i) => ({ name: `Warning #${i + 1}`, value: 'Reason: spam\nIssued by: <@2>\nDate: <t:1797000000:d>\nEvidence: none\nPunishment: none' }));
    const out = await pr.convert(fakeInteraction(), { embeds: [{ title: 'User Warning History', fields }], components: [] }, false);
    const nav = out.components[out.components.length - 1].components;
    assert(/^1 \/ \d+$/.test(nav[1].label) && Number(nav[1].label.split('/ ')[1]) > 1, nav[1].label);
    assert(nav[0].disabled && !nav[2].disabled);
    let got = null;
    await pr.handleButton({ customId: nav[2].custom_id, user: { id: '1' }, locale: 'en', update: async (p) => { got = p; } });
    assert(got && got.files.length === 1 && got.components[0].components[1].label.startsWith('2 / '));
    let denied = null;
    await pr.handleButton({ customId: nav[2].custom_id, user: { id: 'someone-else' }, locale: 'en', reply: async (p) => { denied = p; }, update: async () => { throw new Error('should not turn'); } });
    assert(denied && denied.flags === 64);
    const card = require('../utils/ui/embedCard.js');
    assert(!/[\u200e\u200f]/.test(card.resolveText('<t:1797000000:d>', { lang: 'ar' })), 'no direction marks in dates');
  });
  console.log(`\n${failed ? '❌' : '✅'}  ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
