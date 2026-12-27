'use strict';
// node dev/test-ai-mod.js — the AI moderator (utils/aiMod). No internet, no real AI, and no illegal material:
// what the picture check decides is tested with made-up scores.
const assert = require('assert'), os = require('os'), path = require('path'), fs = require('fs');
process.env.BL_AI_MOD_FILE = path.join(os.tmpdir(), `aimod_${process.pid}.json`);
process.env.GROQ_API_KEY = 'test-key';
const { Collection, ChannelType } = require('discord.js');
const u = (p) => require(path.join(__dirname, '..', p));
const config = u('config.js'), words = u('utils/aiMod/words.js'), ai = u('utils/aiMod/textAi.js'), state = u('utils/aiMod/state.js');
const { decide, worst, needsStyle, needsAge } = u('utils/aiMod/decide.js'), scanner = u('utils/aiMod/scanner.js'), mod = u('utils/aiMod/index.js');
const C = config.aiMod; C.text.waitMs = 5; C.media.deleteAutomatically = true;

let passed = 0, failed = 0;
const t = async (name, fn) => { try { state._reset(); ai._reset(); mod._test.lastPing.clear(); mod._test.done.clear(); sent.length = 0; await fn(); passed++; console.log('  ✓', name); } catch (e) { failed++; console.log('  ✗', name, '\n     ', e.stack.split('\n').slice(0, 4).join('\n      ')); } };

// ── fake Discord ──
const sent = [];                                    // what staff got
const staffRoom = { id: C.staffChannelId, isThread: () => false, send: async (p) => { sent.push(p); } };
const client = { channels: { cache: new Map([[C.staffChannelId, staffRoom]]), fetch: async () => null } };
const guild = { id: C.serverId };
const room = (id, o = {}) => ({ id, guild, name: 'room', isThread: () => !!o.thread, parentId: o.parentId || null, deleted: false, messages: { cache: new Collection(), fetch: async () => null }, delete: async function () { this.deleted = true; } });
let seq = 1000;
function msg(channel, content, o = {}) {
  const m = { id: o.id || String(++seq), content, guild, channel, channelId: channel.id, client, url: 'https://discord.com/channels/x', deleted: false, replies: [], dms: [],
    author: { id: o.user || 'u1', bot: !!o.bot, send: async (p) => { if (o.dmsClosed) throw new Error('closed'); m.dms.push(p); } },
    member: { joinedTimestamp: Date.now() - (o.joinedDays ?? 400) * 86400000, permissions: { has: () => !!o.admin }, roles: { cache: new Map((o.roles || []).map((r) => [r, 1])) } },
    attachments: new Collection((o.files || []).map((f, i) => [String(i), f])), embeds: o.embeds || [], reference: o.replyTo ? { messageId: o.replyTo } : null,
    delete: async () => { if (o.cantDelete) throw new Error('no permission'); m.deleted = true; }, reply: async (p) => { const n = { ...p, delete: async () => { n.deleted = true; } }; m.replies.push(n); return n; } };
  channel.messages.cache.set(m.id, m);
  return m;
}
// ── fake AI ──
let requests = [];
const answer = (fn) => { requests = []; global.fetch = async (url, o) => { const b = JSON.parse(o.body); requests.push(b); const items = JSON.parse(b.messages[1].content).items; const r = fn(items, b); return r.status ? new Response('', { status: r.status, headers: r.headers }) : new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ results: r }) } }] })); }; };
const label = (l, extra = {}) => answer((items) => items.map((i) => ({ id: i.id, label: typeof l === 'function' ? l(i) : l, minor: false, ...extra })));
const scans = (r) => { const calls = []; scanner.check = async (item) => { calls.push(item); return typeof r === 'function' ? r(item) : r; }; return calls; };
const pic = (n = 'a.png', type = 'image/png') => ({ name: n, contentType: type, url: `https://cdn.discordapp.com/attachments/1/2/${n}?ex=1`, proxyURL: `https://media.discordapp.net/attachments/1/2/${n}?ex=1` });
const text = (p) => JSON.stringify(p.embeds[0].toJSON());
const SOURCE = '1562287532820009021';

(async () => {
  console.log('Flagged words');
  await t('found, disguised spellings too', () => {
    for (const s of ['طفل', 'ابي طفل', 'الطفل', 'للاطفال', 'أطفال', 'طِفْل', 'طـــفـــل', 'طفففففل', 'ط ف ل', 'ط.ف.ل', 'ط-ف_ل', 'ط\u200bف\u200bل', 'طڤل', 'ورعان', 'و ر ع ا ن', 'الورعان', 'ورعااان', 'بزران', 'بـزران', 'بز*ران', 'البزارين', 'wr3an', 'LOLI', 'l o l i', 'لولي', 'شوتا'])
      assert.ok(words.findFlagged(s, C.words.list), s);
  });
  await t('other words are left alone', () => {
    for (const s of ['ب زر الخلفية', 'متطفل', 'طفيلي', 'تطفلت عليهم', 'ورقة', 'مبزرة', 'lollipop', 'hello', 'خلط فلوس', 'https://x.com/loli', '<:loli:1234567890123456789>', 'مورعنا', 'اضغط فل'])
      assert.strictEqual(words.findFlagged(s, C.words.list), null, s);
  });
  await t('evidence never carries a link', () => assert.ok(!/http|evil/.test(words.evidence('طفل https://evil.com/a.png'))));

  await t('emoji and sticker names: spellings are found, innocent names are not', () => {
    const { nsfw, underage } = C.names;
    for (const s of ['boobs', 'BOOBS', 'b00bs', 'boobs2', 'BigBoobs', 'big_boobs', 'animeboobs', 'boooobs', 'cum', 'cat_cum', 'c0ck', 'Hentai1', 'pus5y', 'ahegao_face', 'p0rn', 'سكس']) assert.ok(words.findInName(s, nsfw), s);
    for (const s of ['document', 'cucumber', 'peacock', 'cocktail', 'analysis', 'canal', 'titan', 'class', 'sussex', 'dickens', 'nudge', 'accumulate', 'hug', 'pepe_happy', 'KEKW', '100', 'BlackCat', 'panik', 'مكسور']) assert.strictEqual(words.findInName(s, nsfw), null, s);
    for (const s of ['loli', 'Loli_dance', 'l0li', 'loli2', 'cuteLoli', 'shota', 'sh0ta', 'lolicon']) assert.ok(words.findInName(s, underage), s);
    for (const s of ['lollipop', 'lolipop', 'lol', 'LOLimdead', 'screenshot_a', 'screenshotapp', 'shot']) assert.strictEqual(words.findInName(s, underage), null, s);
    assert.deepStrictEqual(words.emojis('هلا <:boobs:123456789012345678> <a:hi:123456789012345679> <:boobs:123456789012345678> :text:').map((e) => e.name + e.animated), ['boobsfalse', 'hitrue']);
  });

  console.log('Under 18, newcomers and sources, without AI');
  await t('"I am under 18"', () => {
    for (const s of ['عمري 15', 'عمري ١٦ سنة', 'انا 14 سنه', 'أنا قاصر', "i'm 16", 'im 15 yo', 'I am a minor']) assert.ok(words.saysMinor(s), s);
    for (const s of ['عمري 18', 'عمري 25', 'انا 15 مره دخلت', "i'm 10 minutes late", 'i am 21', 'عندي 15 صورة']) assert.ok(!words.saysMinor(s), s);
  });
  await t('asks for the +18 rooms', () => {
    for (const s of ['وين المحتوى', 'كيف افتح +18', 'وين رومات الفساد', 'where is the nsfw', 'ابي نودز']) assert.ok(words.clearlyWantsAdult(s) && words.maybeLost(s), s);
    for (const s of ['كيف ادخل؟', 'ما اقدر اشوفه', 'وين القاها', 'how do i get in']) assert.ok(words.maybeLost(s), s);
    for (const s of ['هلا والله', 'صباح الخير', 'ههههه', 'كيف حالك؟', 'انا في البيت', 'ليش كذا', 'what do you want?']) assert.ok(!words.maybeLost(s), s);
  });
  await t('source words and links', () => {
    for (const s of ['سورس؟', 'ابي المصدر', 'sauce pls', 'وش اسم المانهوا', 'https://x.com/a']) assert.ok(words.looksLikeSource(s), s);
    assert.ok(!words.looksLikeSource('هلا كيفكم'));
  });

  console.log('What the picture check decides (made-up scores)');
  const base = { general: 0, sensitive: 0, questionable: 0, explicit: 0, loli: 0, shota: 0, child: 0, nsfw: 0 };
  await t('delete, alert, or fine', () => {
    const d = (s) => decide({ ...base, ...s }).action;
    assert.strictEqual(d({ explicit: 0.9, loli: 0.95 }), 'delete');
    assert.strictEqual(d({ sensitive: 0.7, shota: 0.92 }), 'delete');
    assert.strictEqual(d({ explicit: 0.8, child: 0.95 }), 'delete');
    assert.strictEqual(d({ explicit: 0.99, nsfw: 0.99, real: 1, ageTeen: 0.2 }), 'ok', 'adult content is allowed here');
    assert.strictEqual(d({ general: 0.95, child: 0.95 }), 'ok', 'a normal picture of a child');
    assert.strictEqual(d({ general: 0.9, loli: 0.95 }), 'ok');
  });
  await t('under 90% sure: nobody hears about it', () => {
    for (const s of [{ explicit: 0.9, loli: 0.55 }, { explicit: 0.9, loli: 0.89 }, { explicit: 0.9, child: 0.8 }, { nsfw: 0.95, real: 1, ageKid: 0.8 }, { nsfw: 0.95, real: 1, ageTeen: 0.85 }]) assert.strictEqual(decide({ ...base, ...s }).action, 'ok', JSON.stringify(s));
    assert.strictEqual(decide({ ...base, explicit: 0.9, loli: 0.6 }, 0.5).action, 'delete', 'the limit in config.js counts');
  });
  await t('loli and shota are only drawn or 3D, real people are "underage person"', () => {
    const r = (s) => decide({ ...base, ...s });
    assert.strictEqual(r({ explicit: 0.9, loli: 0.99, real: 0.9, ageTeen: 0.1 }).action, 'ok', 'a real adult is never loli');
    assert.ok(/^loli/.test(r({ explicit: 0.9, loli: 0.99, real: 0.1 }).kind) && /^shota/.test(r({ explicit: 0.9, shota: 0.99 }).kind));
    const kid = r({ nsfw: 0.95, loli: 0.99, real: 0.9, ageKid: 0.95 }), teen = r({ nsfw: 0.95, real: 0.9, ageTeen: 0.95 });
    assert.ok(kid.action === 'delete' && teen.action === 'alert' && /underage person/.test(kid.kind) && /underage person/.test(teen.kind));
    assert.strictEqual(r({ explicit: 0.9, nsfw: 0.9, real: 0.1, ageKid: 0.99 }).action, 'ok', 'the age model is only for photos');
    assert.ok(needsStyle({ ...base, explicit: 0.9 }) && !needsStyle({ ...base, general: 0.9 }));
    assert.ok(needsAge({ ...base, explicit: 0.9, real: 0.9 }) && !needsAge({ ...base, explicit: 0.9, real: 0.1 }) && !needsAge({ ...base, general: 0.9, real: 1 }));
  });
  await t('the worst frame of a video counts', () => {
    assert.strictEqual(worst({ action: 'alert', score: 0.9 }, { action: 'delete', score: 0.6 }).action, 'delete');
  });

  console.log('Media');
  await t('finds files, GIFs, videos, stickers, previews, forwards; only from Discord', () => {
    const m = msg(room('1'), '', { files: [pic(), pic('b.gif', 'image/gif'), pic('c.mp4', 'video/mp4'), pic('d.pdf', 'application/pdf')], embeds: [{ thumbnail: { proxyURL: 'https://images-ext-1.discordapp.net/external/t.png' }, video: { proxyURL: 'https://images-ext-1.discordapp.net/external/v.mp4' } }, { image: { proxyURL: 'https://evil.com/x.png' } }] });
    m.stickers = new Collection([['s', { format: 1, url: 'https://media.discordapp.net/stickers/1.png' }], ['l', { format: 3, url: 'https://cdn.discordapp.com/stickers/2.json' }], ['ap', { format: 2, url: 'https://cdn.discordapp.com/stickers/3.png' }], ['g', { format: 4, url: 'https://media.discordapp.net/stickers/4.gif' }]]);
    m.messageSnapshots = new Collection([['f', { attachments: new Collection([['0', pic('fw.jpg', 'image/jpeg')]]), embeds: [] }]]);
    assert.deepStrictEqual(mod.mediaOf(m).map((i) => i.kind + ':' + i.url.split('/').pop().split('?')[0]), ['image:a.png', 'video:b.gif', 'video:c.mp4', 'image:1.png', 'video:3.png', 'video:4.gif', 'video:v.mp4', 'image:fw.jpg']);
  });
  await t('a picture that turns out to move is noticed; unreadable formats have a JPEG copy from Discord', () => {
    const { animation } = u('utils/aiMod/animation.js'), b = (s) => Buffer.from(s, 'latin1'), png = '\x89PNG\r\n\x1a\n';
    assert.deepStrictEqual([b('GIF89a....'), b(png + '..acTL..IDAT'), b(png + '..IDAT..acTL'), b('RIFF....WEBPVP8X....\x02...'), b('RIFF....WEBPVP8X....\x10...'), b('\xff\xd8\xff\xe0'), b('')].map(animation), ['ffmpeg', 'ffmpeg', null, 'webp', null, null, null]);
    const [i] = mod.mediaOf(msg(room('1'), '', { files: [pic('a.heic', 'image/heic')] })); assert.ok(i.kind === 'image' && /^https:\/\/media\.discordapp\.net\/.*format=jpeg/.test(i.still));
    const [e] = mod.mediaOf(msg(room('1'), '', { embeds: [{ thumbnail: { proxyURL: 'https://images-ext-1.discordapp.net/external/t.png' } }] })); assert.ok(e.still.startsWith('https://images-ext-1.discordapp.net/'));
  });
  await t('a huge picture is read in a smaller size, with the original as a fallback', () => {
    const [i] = mod.mediaOf(msg(room('1'), '', { files: [{ ...pic(), width: 8000, height: 4000 }] }));
    assert.ok(/^https:\/\/media\.discordapp\.net\/.*ex=1&width=1280&height=640$/.test(i.url) && i.full.startsWith('https://cdn.discordapp.com/'));
    assert.strictEqual(mod.mediaOf(msg(room('1'), '', { files: [{ ...pic(), width: 800, height: 600 }] }))[0].full, undefined);
  });
  await t('underage: deleted, staff mentioned, who and where, never the media', async () => {
    scans({ action: 'delete', kind: 'loli', score: 0.9 });
    const m = msg(room('5'), 'look', { files: [pic()], admin: true });          // administrators too
    await mod.onMessage(m);
    assert.ok(m.deleted); assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].content, `<@${C.mentionUserIds[0]}>`); assert.deepStrictEqual(sent[0].allowedMentions, { parse: [], users: C.mentionUserIds, roles: [] });
    assert.ok(text(sent[0]).includes('<@u1>') && text(sent[0]).includes('<#5>'));
    assert.ok(!/cdn\.discordapp|a\.png/.test(JSON.stringify(sent[0])) && !sent[0].files && !text(sent[0]).includes('"image"'));
  });
  await t('ten in a row: every one deleted, one mention', async () => {
    const ms = []; for (let i = 0; i < 10; i++) { ms.push(msg(room('5'), '', { files: [pic(`n${i}.png`)] })); await mod.onMessage(ms[i]); }
    assert.ok(ms.every((m) => m.deleted)); assert.strictEqual(sent.length, 10); assert.strictEqual(sent.filter((s) => s.content).length, 1);
  });
  await t('the staff role is mentioned once the test list is empty', async () => {
    const ids = C.mentionUserIds; C.mentionUserIds = []; scans({ action: 'delete', kind: 'loli', score: 0.95 });
    try { await mod.onMessage(msg(room('5'), '', { files: [pic()] })); } finally { C.mentionUserIds = ids; }
    assert.strictEqual(sent[0].content, `<@&${C.staffRoleId}>`); assert.deepStrictEqual(sent[0].allowedMentions, { parse: [], users: [], roles: [C.staffRoleId] });
  });
  await t('delete not possible: staff are told to do it now', async () => { await mod.onMessage(msg(room('5'), '', { files: [pic()], cantDelete: true })); assert.ok(/could NOT delete/.test(text(sent[0]))); });
  await t('a forum post is deleted as a whole', async () => { const ch = room('77', { thread: true, parentId: '7' }); await mod.onMessage(msg(ch, '', { id: '77', files: [pic()] })); assert.ok(ch.deleted); });
  await t('not sure: stays up, staff get the link', async () => { scans({ action: 'alert', kind: 'possible loli/shota', score: 0.4 }); const m = msg(room('5'), '', { files: [pic()] }); await mod.onMessage(m); assert.ok(!m.deleted && /discord\.com\/channels/.test(text(sent[0]))); });
  await t('automatic deleting off: the post stays, staff are told to delete it', async () => {
    C.media.deleteAutomatically = false; scans((i) => (i.url.includes('sure') ? { action: 'delete', kind: 'loli', score: 0.6 } : { action: 'alert', kind: 'possible loli/shota', score: 0.9 }));
    const m = msg(room('5'), '', { files: [pic('sure.png'), pic('b.png')] });
    try { await mod.onMessage(m); } finally { C.media.deleteAutomatically = true; }
    assert.ok(!m.deleted && sent.length === 1 && sent[0].content && /please check and delete it/.test(text(sent[0])) && /automatic deleting is off/.test(text(sent[0])));
  });
  await t('could not be read, or fine: nothing happens', async () => { scans(null); const m = msg(room('5'), '', { files: [pic()] }); await mod.onMessage(m); assert.ok(!m.deleted && !sent.length); });
  await t('a preview that loads later is checked once; the bot\'s repost names the member', async () => {
    const calls = scans({ action: 'ok' }); const m = msg(room('5'), 'x', { files: [pic()] }); await mod.onMessage(m);
    m.embeds = [{ thumbnail: { proxyURL: 'https://images-ext-1.discordapp.net/external/late.png' } }]; await mod.onEdit({ content: 'x' }, m); await mod.onEdit({ content: 'x' }, m);
    assert.strictEqual(calls.length, 2);
    scans({ action: 'delete', kind: 'loli', score: 0.9 }); const r = msg(room('5'), '', { files: [pic()], user: 'BOT', bot: true });
    await mod.onRepost(r, 'u9'); assert.ok(r.deleted && text(sent[0]).includes('<@u9>'));
  });
  scans({ action: 'ok' });

  console.log('Flagged words → staff');
  await t('harmful mentions staff with the text, message stays', async () => {
    label('harmful'); const m = msg(room('5'), 'ابي ط ف ل https://evil.com/x'); await mod.onMessage(m);
    assert.ok(!m.deleted && sent[0].content && text(sent[0]).includes('ابي ط ف ل') && !text(sent[0]).includes('evil'));
  });
  await t('harmless: a mention only while config says so; staff and the staff room are skipped', async () => {
    label('harmless'); await mod.onMessage(msg(room('5'), 'عندي طفل صغير بالبيت')); assert.ok(sent.length === 1 && sent[0].content); sent.length = 0; mod._test.lastPing.clear();
    C.words.mentionHarmless = false; await mod.onMessage(msg(room('5'), 'عندي طفل صغير بالبيت')); C.words.mentionHarmless = true; assert.ok(sent.length === 1 && !sent[0].content); sent.length = 0;
    await mod.onMessage(msg(room('5'), 'طفل', { roles: [C.staffRoleId] })); await mod.onMessage(msg(room(C.staffChannelId), 'طفل')); assert.strictEqual(sent.length, 0);
  });
  await t('no AI: staff still get it, with a mention', async () => { answer(() => ({ status: 500 })); await mod.onMessage(msg(room('5'), 'ورعان')); assert.ok(sent[0].content && /not available/.test(text(sent[0]))); });

  console.log('Newcomers');
  await t('gets a DM with the age lock steps, once', async () => {
    label('wants_adult_rooms'); const ch = room('5'), a = msg(ch, 'وين القى المحتوى', { joinedDays: 0 }), b = msg(ch, 'وين المحتوى؟', { joinedDays: 0 });
    await mod.onMessage(a); await mod.onMessage(b);
    assert.strictEqual(a.dms.length, 1); assert.strictEqual(b.dms.length, 0); assert.strictEqual(a.replies.length, 0);
    assert.ok(a.dms[0].content.includes('<#1357384022388379891>') && a.dms[0].content.includes('تفعيل الفساد') && a.dms[0].content.includes('انزل'));
  });
  await t('DMs closed: a button only they can open', async () => {
    label('wants_adult_rooms'); const m = msg(room('5'), 'وين المحتوى', { joinedDays: 0, dmsClosed: true }); await mod.onMessage(m);
    assert.ok(!m.replies[0].content.includes('18')); const id = m.replies[0].components[0].toJSON().components[0].custom_id;
    const press = (user) => { const out = []; return { customId: id, user: { id: user }, out, reply: async (p) => out.push(p), message: { delete: async () => {} } }; };
    const other = press('zz'), own = press('u1'); await mod.handleButton(other); await mod.handleButton(own);
    assert.ok(!other.out[0].content.includes('تفعيل') && own.out[0].content.includes('تفعيل الفساد') && own.out[0].flags === 64);
  });
  await t('says they are under 18: no guide ever, staff told', async () => {
    label('wants_adult_rooms'); const m = msg(room('5'), 'عمري 15 وين المحتوى', { joinedDays: 0 }); await mod.onMessage(m);
    assert.ok(!m.dms.length && /under 18/.test(text(sent[0])));
    const later = msg(room('5'), 'طيب وين المحتوى', { joinedDays: 0 }); await mod.onMessage(later); assert.strictEqual(later.dms.length, 0);
    assert.strictEqual(state.claimGuide('u1', 7, Date.now() + 60 * 86400000), false, 'still not two months later');
    label('wants_adult_rooms', { minor: true }); const ai2 = msg(room('5'), 'وين المحتوى توني ثالث متوسط', { joinedDays: 0, user: 'u2' }); await mod.onMessage(ai2); assert.ok(!ai2.dms.length && sent.length === 2);
  });
  await t('older members get the guide too, unless the +18 rooms are already open for them', async () => {
    const rot = u('utils/rotationSystem.js'), before = rot.getCurrentChannel, everyone = {}; guild.roles = { everyone }; let open = false;
    rot.getCurrentChannel = () => ({ permissionsFor: (who) => ({ has: () => (who === everyone ? false : open) }) }); label('wants_adult_rooms');
    try {
      const no = msg(room('5'), 'وين المحتوى الاباحي', { user: 'o1' }); await mod.onMessage(no); assert.strictEqual(no.dms.length, 1); requests.length = 0;
      open = true; const has = msg(room('5'), 'وين المحتوى الاباحي', { user: 'o2' }); await mod.onMessage(has); open = false;
      const chat = msg(room('5'), 'البارح حاط صورته على ممثله هههه', { user: 'o4' }); await mod.onMessage(chat);
      assert.ok(!has.dms.length && !chat.dms.length && !requests.length);
    } finally { rot.getCurrentChannel = before; }
  });
  await t('other questions and staff get nothing', async () => {
    label('other'); const a = msg(room('5'), 'وين الشات', { joinedDays: 30 }), b = msg(room('5'), 'كيف ادخل اللعبه؟', { joinedDays: 0 }); await mod.onMessage(a); await mod.onMessage(b);
    assert.ok(!a.dms.length && !b.dms.length); assert.strictEqual(requests.length, 1);
  });

  console.log('Source room');
  await t('off topic is deleted quietly; sources, files and links stay without asking the AI', async () => {
    label('off_topic'); const ch = room(SOURCE), off = msg(ch, 'هلا كيفكم اليوم'); await mod.onMessage(off); assert.ok(off.deleted && !sent.length && !off.dms.length);
    label('off_topic'); for (const m of [msg(ch, 'سورس؟'), msg(ch, 'هذا', { files: [pic()] }), msg(ch, 'https://x.com/a/1'), msg(ch, '😂'), msg(ch, 'هلا', { roles: [C.staffRoleId] })]) { await mod.onMessage(m); assert.ok(!m.deleted, m.content); }
    assert.strictEqual(requests.length, 0);
    const other = msg(room('5'), 'هلا كيفكم'); await mod.onMessage(other); assert.ok(!other.deleted);
  });
  await t('administrators are skipped, except the ones on the test list', async () => {
    label('off_topic'); const ch = room(SOURCE), admin = msg(ch, 'هلا كيفكم', { admin: true }), owner = msg(ch, 'هلا كيفكم', { admin: true, user: C.testUserIds[0] });
    await mod.onMessage(admin); await mod.onMessage(owner); assert.ok(!admin.deleted && owner.deleted);
  });
  await t('the AI sees what is being answered; no AI = nothing deleted', async () => {
    label('keep'); const ch = room(SOURCE), q = msg(ch, 'سورس هالصورة'), a = msg(ch, 'اظن انه جديد', { replyTo: q.id }); await mod.onMessage(a);
    assert.ok(!a.deleted && requests[0].messages[1].content.includes('سورس هالصورة'));
    answer(() => ({ status: 429, headers: { 'retry-after': '3600' } })); const m = msg(ch, 'كلام عادي'); await mod.onMessage(m); assert.ok(!m.deleted);
  });

  console.log('Naughty chat');
  const rot = u('utils/rotationSystem.js'), DAILY = room('daily-now'); rot.getCurrentChannel = () => DAILY;
  const talk = async (n, users, o = {}) => { const ms = []; for (let i = 0; i < n; i++) { ms.push(msg(o.ch || DAILY, `كلام رقم ${i}`, { user: users[i % users.length], ...o })); await mod.onMessage(ms[i]); } return ms; };
  const reset = () => { mod._test.talks.clear(); mod._test.reported.clear(); };
  const offTopic = (writers) => label('off_topic_conversation', { writers });
  await t('a long off-topic conversation: staff are mentioned once with who and what; nobody is messaged, nothing deleted', async () => {
    reset(); offTopic(['A', 'B']); const ms = await talk(12, ['a', 'b']);
    assert.strictEqual(sent.length, 1); assert.ok(sent[0].content && /<@a>/.test(text(sent[0])) && /<@b>/.test(text(sent[0])) && /كلام رقم/.test(text(sent[0])));
    assert.ok(ms.every((m) => !m.deleted && !m.dms.length && !m.replies.length)); assert.strictEqual(requests.length, 1);
    assert.ok(JSON.parse(requests[0].messages[1].content).items[0].conversation[1].startsWith('B: '));
  });
  await t('someone who only commented, and staff, are not named', async () => {
    reset(); offTopic(['A', 'B', 'C', 'D']); await mod.onMessage(msg(DAILY, 'تعليق واحد', { user: 'c' }));
    await talk(6, ['a', 'b']); await talk(4, ['s'], { roles: [C.staffRoleId] });
    assert.strictEqual(sent.length, 1); assert.ok(!/<@c>|<@s>/.test(text(sent[0])));
  });
  await t('clean rooms: conversations are never read, NSFW pictures go to staff', async () => {
    const CLEAN = '1494784455871565904'; reset(); label('off_topic_conversation', { writers: ['A', 'B'] }); await talk(30, ['a', 'b'], { ch: room(CLEAN) }); assert.ok(!requests.length && !sent.length);
    scans({ action: 'ok', score: 0, sexual: 0.95 }); await mod.onMessage(msg(room(CLEAN), '', { files: [pic('c.png')] })); assert.strictEqual(sent.length, 1); sent.length = 0; mod._test.lastPing.clear();
    scans({ action: 'ok', score: 0, sexual: 0.95 }); const p = msg(room('1524029928285274112'), 'هلا', { files: [pic()] }); await mod.onMessage(p); assert.ok(sent.length === 1 && sent[0].content && !p.deleted); sent.length = 0;
    await mod.onMessage(msg(room('5'), '', { files: [pic('z.png')] })); assert.strictEqual(sent.length, 0, 'allowed elsewhere');
    scans({ action: 'ok', score: 0, sexual: 0.1 }); await mod.onMessage(msg(room('1524029928285274112'), '', { files: [pic('y.png')] })); assert.strictEqual(sent.length, 0); scans({ action: 'ok' });
  });
  await t('the AI sees which messages react to a picture or video', async () => {
    reset(); label('fine'); const ch = DAILY; await mod.onMessage(msg(ch, 'هلا', { user: 'a' }));
    const post = msg(ch, '', { files: [pic('v.mp4', 'video/mp4')], user: 'c' }); await mod.onMessage(post);
    for (let i = 0; i < 9; i++) await mod.onMessage(msg(ch, `كلام ${i}`, { user: i % 2 ? 'a' : 'b', replyTo: i ? null : post.id }));
    const seen = JSON.parse(requests[0].messages[1].content).items[0].conversation;
    assert.deepStrictEqual(seen.slice(0, 4), ['A: هلا', 'post: [picture or video]', 'B: (reply to a picture or video) كلام 0', 'A: كلام 1']);
  });
  await t('NSFW emoji names go to staff in clean rooms only, underage ones everywhere, once', async () => {
    mod._test.namesTold.clear(); const CLEAN = '1494784455871565904', boobs = '<:boobs:123456789012345678>';
    await mod.onMessage(msg(room('5'), boobs)); assert.strictEqual(sent.length, 0);
    const m = msg(room(CLEAN), boobs); await mod.onMessage(m); await mod.onMessage(msg(room(CLEAN), boobs)); await mod.onMessage(msg(room(CLEAN), boobs, { roles: [C.staffRoleId], user: 'st' }));
    assert.ok(sent.length === 1 && sent[0].content && /boobs/.test(text(sent[0])) && !m.deleted); sent.length = 0;
    await mod.onMessage(msg(room('5'), '<a:l0li:123456789012345678>', { user: 'u7' })); assert.ok(sent.length === 1 && /underage/.test(text(sent[0]))); sent.length = 0;
    scans({ action: 'ok' }); const s = msg(room(CLEAN), '', { user: 'u8' }); s.stickers = new Collection([['s', { name: 'Hentai', format: 1, url: 'https://cdn.discordapp.com/stickers/1.png' }]]); await mod.onMessage(s); assert.ok(sent.length === 1 && /sticker/.test(text(sent[0])));
    assert.strictEqual(requests.filter((r) => /boobs|l0li/.test(JSON.stringify(r.messages[1]))).length, 0);
  });
  await t('an emoji with an unclear name is checked as a picture; only a bad one is reported, once', async () => {
    mod._test.namesTold.clear(); const CLEAN = '1494784455871565904', e = (name, id, a = '') => `<${a}:${name}:1234567890123456${id}>`;
    let calls = scans({ action: 'ok', score: 0, sexual: 0.1 }); await mod.onMessage(msg(room(CLEAN), `${e('lollipop', '01')} ${e('b00', '02', 'a')} ${e('pepe', '03')} ${e('boobs', '04')}`));
    assert.deepStrictEqual(calls.map((i) => `${i.kind} ${i.url}`), ['image https://cdn.discordapp.com/emojis/123456789012345601.png?size=128', 'video https://cdn.discordapp.com/emojis/123456789012345602.gif?size=128']);
    assert.ok(sent.length === 1 && /boobs/.test(text(sent[0])) && !/lollipop|b00/.test(text(sent[0]))); sent.length = 0; mod._test.lastPing.clear();
    calls = scans({ action: 'ok', score: 0, sexual: 0.95 }); for (let i = 0; i < 2; i++) await mod.onMessage(msg(room(CLEAN), e('b00', '05'), { user: 'u9' })); assert.ok(calls.length === 1 && sent.length === 1 && /b00/.test(text(sent[0]))); sent.length = 0;
    await mod.onMessage(msg(room('5'), e('b00', '05'), { user: 'u9b' })); assert.strictEqual(sent.length, 0, 'NSFW is fine in other rooms'); scans({ action: 'ok' });
  });
  await t('few messages, one person alone, role play, no AI, other rooms: nothing', async () => {
    reset(); offTopic(['A', 'B']); await talk(6, ['a', 'b']); await talk(15, ['a'], { ch: room('x') }); assert.strictEqual(requests.length, 0);
    reset(); await talk(15, ['a']); assert.strictEqual(requests.length, 0);
    reset(); label('fine'); await talk(12, ['a', 'b']); assert.strictEqual(sent.length, 0); assert.strictEqual(requests.length, 1);
    reset(); answer(() => ({ status: 500 })); await talk(12, ['a', 'b']); assert.strictEqual(sent.length, 0);
  });
  await t('a room with only a picture rule never touches text', async () => { label('off_topic'); const m = msg(room('1524029928285274112'), 'هلا كيفكم'); await mod.onMessage(m); assert.ok(!m.deleted && !requests.length); });
  await t('tickets, staff and log categories never reach the text AI', async () => {
    label('harmful'); for (const n of ['🆘．ᴛɪᴄᴋᴇᴛ．ʜᴇʟᴘ', '🔸 𝐀𝐝𝐦𝐢𝐧𝐬 ・الادارة🔸', '◌ 𝐋𝐨𝐠𝐬 🪵']) { const ch = room('t'); ch.parent = { name: n }; await mod.onMessage(msg(ch, 'وين المحتوى طفل', { joinedDays: 0 })); }
    assert.ok(!requests.length && !sent.length);
    const ch = room('t'); ch.parent = { name: '🍁Social・العام🍁' }; await mod.onMessage(msg(ch, 'طفل')); assert.strictEqual(sent.length, 1);
  });

  console.log('/aimod test');
  await t('shows the real answers, or says that something is wrong', async () => {
    const run = async (message, picture) => { let out; await u('commands/admin/aimod.js').execute({ member: { permissions: { has: () => true } }, options: { getSubcommand: () => 'test', getString: () => message, getAttachment: () => picture }, editReply: async (p) => { out = p; } }); return text(out); };
    label((i) => ({ source: 'off_topic', newcomer: 'other', word: 'harmless', chat: 'fine' }[i.task])); scans({ action: 'ok', frames: 1, sexual: 0.02, scores: { questionable: 0, explicit: 0, nsfw: 0.02, loli: 0, shota: 0, child: 0 } });
    const good = await run('a | b | c | d', pic()); assert.ok(/The AI answered/.test(good) && /would be deleted/.test(good) && /Naughty chat/.test(good) && /2%/.test(good), good);
    answer(() => ({ status: 401 })); assert.ok(/not working/.test(await run('hello', null))); scans({ action: 'ok' });
  });

  console.log('Text AI');
  await t('no names, IDs or links leave the bot', () => assert.strictEqual(ai.clean('<@123456789012345678> شوف https://x.com/secret <#123456789012345678>'), '@someone شوف [link: x.com] #room'));
  await t('messages are sent together; unknown answers are ignored', async () => {
    answer((items) => [...items.map((i) => ({ id: i.id, label: i.text === 'c' ? 'delete_everything' : 'keep' })), { id: 999999, label: 'off_topic' }]);
    const r = await Promise.all(['a', 'b', 'c'].map((x) => ai.ask({ task: 'source', text: x }))); assert.strictEqual(requests.length, 1); assert.deepStrictEqual(r.map((x) => x && x.label), ['keep', 'keep', null]);
  });
  await t('next model when one is refused; stops at the free daily limit', async () => {
    answer((items, b) => (b.model === C.text.providers[0].models[0].id ? { status: 429, headers: { 'retry-after': '600' } } : items.map((i) => ({ id: i.id, label: 'keep' }))));
    assert.strictEqual((await ai.ask({ task: 'source', text: 'x' })).label, 'keep'); assert.strictEqual(requests.length, 2); assert.strictEqual(ai.available().length, 2);
    for (const m of C.text.providers[0].models) for (let i = 0; i < m.perDay; i++) state.usage()[m.id] = m.perDay;
    assert.strictEqual(await ai.ask({ task: 'source', text: 'x' }), null); assert.strictEqual(requests.length, 2);
  });
  await t('the self-check says what is wrong with each model and room', async () => {
    const ch = (id, name, no = []) => [id, { ...room(id), name, guild: { members: { me: {} } }, permissionsFor: () => ({ has: (p) => !no.includes(p) }) }];
    const all = new Map([ch(SOURCE, 'sources', ['ManageMessages']), ch('55', 'naughty')]), c = { channels: { cache: all, fetch: async () => null } };
    const run = async () => (await mod.textReport(c)).map((r) => `${r.ok ? 'ok' : 'NO'} ${r.line}`).join('\n');
    label('off_topic'); const good = await run();
    assert.ok(/ok text AI openai\/gpt-oss-120b: works/.test(good) && /NO room #sources \(source\): .*Manage Messages/.test(good) && !/1494784455871565904/.test(good), good);
    global.fetch = async () => new Response(JSON.stringify({ error: { message: 'model `x` does not exist', code: 'model_not_found' } }), { status: 404 }); all.clear(); ai._reset();
    const bad = await run(); assert.ok(/NO text AI openai\/gpt-oss-120b: HTTP 404 \(model `x` does not exist\)/.test(bad) && /NO room 1562287532820009021 \(source\): the bot can't see it/.test(bad), bad);
  });
  await t('less urgent questions wait and travel along; waits get longer when the requests go too fast; the last ones are for urgent checks', async () => {
    const at = (h) => Date.UTC(2026, 0, 5, h), use = (share, now) => { for (const m of C.text.providers[0].models) state.usage(now)[m.id] = Math.round(m.perDay * share); };
    assert.ok(ai.delay('source', at(12)) === C.text.waitMs && ai.delay('chat', at(12)) === C.text.waitMs * 10);
    use(0.4, at(12)); assert.strictEqual(ai.delay('source', at(12)), C.text.waitMs, 'on pace'); use(0.4, at(2)); assert.strictEqual(ai.delay('source', at(2)), C.text.waitMs * 5); assert.strictEqual(ai.delay('newcomer', at(2)), C.text.waitMs * 50);
    state._reset(); label((i) => (i.task === 'source' ? 'keep' : 'fine')); const slow = ai.ask({ task: 'chat', conversation: [{ who: 'A', text: 'x' }] }), quick = ai.ask({ task: 'source', text: 'x' });
    assert.ok((await slow).label === 'fine' && (await quick).label === 'keep' && requests.length === 1, 'one request for both');
    use(0.9); assert.strictEqual(await ai.ask({ task: 'chat', conversation: [{ who: 'A', text: 'x' }] }), null); assert.strictEqual((await ai.ask({ task: 'source', text: 'x' })).label, 'keep');
  });

  console.log('/aimod rooms');
  await t('lists every room by category', () => {
    const c = (id, name, type, o = {}) => [id, { id, name, type, rawPosition: o.pos || 0, parentId: o.parent || null, nsfw: !!o.nsfw, topic: o.topic, isThread: () => false }];
    const g = { name: 'S', channels: { cache: new Collection([c('1', 'CHAT', ChannelType.GuildCategory), c(SOURCE, 'السورس', ChannelType.GuildText, { parent: '1', pos: 2, topic: 'اسأل\nهنا' }), c('3', 'vc', ChannelType.GuildVoice, { parent: '1', pos: 1 }), c('4', 'rules', ChannelType.GuildText)]) } };
    const r = u('commands/admin/aimod.js').roomList(g); assert.strictEqual(r.count, 3);
    assert.ok(/No category ==\n1\. rules[\s\S]*CHAT ==\n2\. السورس \| text \| 1562287532820009021 \| AI rule: source\n\s+topic: اسأل هنا\n3\. vc/.test(r.text), r.text);
  });

  fs.rmSync(process.env.BL_AI_MOD_FILE, { force: true });
  console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
})();
