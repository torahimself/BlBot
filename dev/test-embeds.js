'use strict';
// Link embedder + Twitter tracker checks — node dev/test-embeds.js
// No Discord connection and no internet needed (a local web server stands in).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const { _test: E } = require(path.join(root, 'utils/linkEmbedder.js'));
const { _test: T } = require(path.join(root, 'utils/twitterTracker.js'));
const card = require(path.join(root, 'utils/social/tweetCard.js'));
const fx = require(path.join(root, 'utils/social/fxtwitter.js'));
const net = require(path.join(root, 'utils/social/net.js'));
const media = require(path.join(root, 'utils/social/media.js'));

let passed = 0, failed = 0;
const queue = [];
function t(name, fn) { queue.push([name, fn]); }

// ── Link detection ────────────────────────────────────────────────────────────
t('finds X, TikTok and Reel links in order, with the right platform', () => {
  const d = E.detectUrls('look https://x.com/user/status/123?s=20 and https://vm.tiktok.com/ZMabc123/ then https://www.instagram.com/reel/C1x_y-Z/?igsh=1');
  assert.deepStrictEqual(d.map((x) => x.platform), ['twitter', 'tiktok', 'instagram']);
  assert.strictEqual(d[0].url, 'https://x.com/user/status/123?s=20');
});
t('ignores X profile links, TikTok profile links and non-status pages', () => {
  assert.strictEqual(E.detectUrls('https://x.com/elonmusk https://www.tiktok.com/@someone https://x.com/home').length, 0);
});
t('accepts twitter.com, mobile.twitter.com, i/web/status and TikTok photo + /t/ links', () => {
  for (const u of ['https://twitter.com/a/status/1', 'https://mobile.twitter.com/b/status/2', 'https://x.com/i/web/status/3', 'https://www.tiktok.com/@a.b/photo/7300000000000000000', 'https://www.tiktok.com/t/ZT8abc/']) {
    assert.strictEqual(E.detectUrls(u).length, 1, u);
  }
});
t('skips <suppressed> links and marks ||spoiler|| links', () => {
  const d = E.detectUrls('<https://x.com/a/status/1> ||https://x.com/b/status/2||');
  assert.strictEqual(d.length, 1);
  assert.strictEqual(d[0].url, 'https://x.com/b/status/2');
  assert.strictEqual(d[0].spoiler, true);
});
t('strips trailing punctuation, dedupes and caps at 4 links', () => {
  const d = E.detectUrls('https://x.com/a/status/1. https://x.com/a/status/1 https://x.com/a/status/2 https://x.com/a/status/3 https://x.com/a/status/4 https://x.com/a/status/5');
  assert.strictEqual(d[0].url, 'https://x.com/a/status/1');
  assert.strictEqual(d.length, 4);
});
t('isTikTokPhotoUrl', () => {
  assert(E.isTikTokPhotoUrl('https://www.tiktok.com/@x/photo/123'));
  assert(!E.isTikTokPhotoUrl('https://www.tiktok.com/@x/video/123'));
});

// ── Caption + mentions ───────────────────────────────────────────────────────
t('caption keeps the member\'s words and mentions, drops the embedded link', () => {
  const content = 'هههه <@111> شوف https://www.tiktok.com/@a/video/1 😂';
  const d = E.detectUrls(content);
  assert.strictEqual(E.captionFor({ content }, d), 'هههه <@111> شوف  😂');
});
t('caption drops an empty spoiler left behind and is empty for a bare link', () => {
  const c1 = '||https://x.com/a/status/1||';
  assert.strictEqual(E.captionFor({ content: c1 }, E.detectUrls(c1)), '');
});
function fakeMessage({ users = [], roles = [], everyone = false, canPingAll = false, reply = false, pingReply = false }) {
  const map = (arr) => new Map(arr.map((x) => [x.id, x]));
  return {
    author: { id: 'AUTHOR' },
    member: { permissions: { has: () => canPingAll } },
    reference: reply ? { messageId: 'M1' } : null,
    mentions: {
      users: map(users.map((id) => ({ id }))),
      roles: map(roles),
      everyone,
      repliedUser: pingReply ? { id: 'X' } : null,
    },
  };
}
t('pings exactly the mentioned users (not the poster)', () => {
  const m = E.mentionsFor(fakeMessage({ users: ['111', 'AUTHOR', '222'] }));
  assert.deepStrictEqual(m.users, ['111', '222']);
  assert.deepStrictEqual(m.parse, []);
});
t('roles ping only when mentionable or the member could ping them anyway; @everyone only with permission', () => {
  const roles = [{ id: 'r1', mentionable: true }, { id: 'r2', mentionable: false }];
  assert.deepStrictEqual(E.mentionsFor(fakeMessage({ roles, everyone: true })).roles, ['r1']);
  assert.deepStrictEqual(E.mentionsFor(fakeMessage({ roles, everyone: true })).parse, []);
  const admin = E.mentionsFor(fakeMessage({ roles, everyone: true, canPingAll: true }));
  assert.deepStrictEqual(admin.roles, ['r1', 'r2']);
  assert.deepStrictEqual(admin.parse, ['everyone']);
});
t('a reply keeps its ping setting', () => {
  assert.strictEqual(E.mentionsFor(fakeMessage({ reply: true, pingReply: true })).repliedUser, true);
  assert.strictEqual(E.mentionsFor(fakeMessage({ reply: true, pingReply: false })).repliedUser, false);
});

// ── Tweet text formatting ────────────────────────────────────────────────────
t('decodes &amp; &lt; &gt; and numeric entities', () => {
  assert.strictEqual(card.decodeEntities('a &amp; b &lt;3 &gt; &#128512;'), 'a & b <3 > 😀');
});
t('links @mentions, #hashtags (incl. Arabic) and URLs; escapes markdown', () => {
  const s = card.formatTweetText('hi @bob_1 #مصر *bold* https://example.com/x.');
  assert(s.includes('[@bob\\_1](<https://x.com/bob_1>)'), s);
  assert(s.includes('[#مصر](<https://x.com/hashtag/'), s);
  assert(s.includes('\\*bold\\*'), s);
  assert(s.includes('[example.com/x](<https://example.com/x>).'), s);
});
t('emails are not treated as mentions', () => {
  assert(!card.formatTweetText('mail me a@b.com').includes('x.com/b'));
});
t('compact numbers', () => {
  assert.deepStrictEqual([card.compact(999), card.compact(1234), card.compact(15300), card.compact(2500000), card.compact(null)], ['999', '1.2K', '15.3K', '2.5M', null]);
});

// ── Card building (validated by discord.js builders) ─────────────────────────
const sampleTweet = {
  id: '1', url: 'https://x.com/bob/status/1', text: 'Hello & welcome @amy #test', createdAt: new Date('2026-12-01T10:00:00Z'),
  author: { name: 'Bob *B*', handle: 'bob', avatar: 'https://pbs.twimg.com/profile_images/1/a_200x200.jpg' },
  stats: { replies: 3, reposts: 1200, likes: 45000, views: 1300000 },
  photos: [{ url: 'https://pbs.twimg.com/media/a.jpg?name=large', alt: 'a cat' }], videos: [],
  quote: { id: '2', url: 'https://x.com/amy/status/2', text: 'quoted text', author: { name: 'Amy', handle: 'amy' }, photos: [], videos: [] },
  replyingTo: null, sensitive: false,
};
t('tweet card serialises (Components V2) with header, text, quote, gallery, stats and button', () => {
  const p = card.buildTweetCard(sampleTweet, { items: [{ url: sampleTweet.photos[0].url, description: 'a cat' }], files: [], tooBig: [] }, { mode: 'link', prelude: '<@1> look <@2>' });
  const json = p.components.map((c) => c.toJSON());
  assert.strictEqual(p.flags, 32768);
  assert.strictEqual(json.length, 2);
  const s = JSON.stringify(json);
  for (const needle of ['look <@2>', '### Bob \\\\*B\\\\*\\n', 'Hello & welcome', '> **[Amy]', 'a cat', '❤️ 45K', '👁️ 1.3M', 'View on X']) assert(s.includes(needle), `missing ${needle}\n${s}`);
  const total = s.match(/"content":"(?:[^"\\]|\\.)*"/g).join('').length;
  assert(total < 4400);
});
t('card stays under Discord\'s 4000 text limit with a huge tweet + quote + prelude', () => {
  const big = { ...sampleTweet, text: 'word '.repeat(2000), quote: { ...sampleTweet.quote, text: 'q '.repeat(2000) } };
  const p = card.buildTweetCard(big, { items: [], files: [], tooBig: ['x'] }, { prelude: 'p '.repeat(2000) });
  let total = 0;
  const walk = (o) => { if (!o || typeof o !== 'object') return; if (o.type === 10 && o.content) total += o.content.length; for (const v of Object.values(o)) walk(v); };
  p.components.forEach((c) => walk(c.toJSON()));
  assert(total <= 4000, `total ${total}`);
});
t('card without avatar or stats still builds; too-big video adds a Watch video button', () => {
  const p = card.buildTweetCard({ ...sampleTweet, author: { handle: 'x' }, stats: {}, quote: null }, { items: [], files: [], tooBig: ['u'] }, {});
  const s = JSON.stringify(p.components.map((c) => c.toJSON()));
  assert(s.includes('Watch video') && s.includes('fixupx.com'));
});

// ── FxTwitter normaliser ─────────────────────────────────────────────────────
t('FxTwitter v2 status → card tweet (videos best mp4 formats, gif type, quote, reply)', () => {
  const tw = fx.normalise({
    type: 'status', id: '9', url: 'https://x.com/a/status/9', text: 'hey', created_timestamp: 1765000000,
    author: { name: 'A', screen_name: 'a', avatar_url: 'https://pbs.twimg.com/profile_images/1/x_normal.jpg' },
    likes: 5, reposts: 2, replies: 1, views: 100, possibly_sensitive: true,
    media: { photos: [{ url: 'https://pbs.twimg.com/media/p.jpg', altText: 'alt' }],
      videos: [{ type: 'gif', url: 'https://video.twimg.com/g.mp4', formats: [{ container: 'mp4', bitrate: 0, url: 'https://video.twimg.com/g.mp4' }, { container: 'm3u8', url: 'https://video.twimg.com/g.m3u8' }] }] },
    quote: { type: 'tombstone' },
    replying_to: { screen_name: 'b', status: '8' },
  });
  assert.strictEqual(tw.author.avatar, 'https://pbs.twimg.com/profile_images/1/x_200x200.jpg');
  assert.strictEqual(tw.photos[0].url, 'https://pbs.twimg.com/media/p.jpg?name=large');
  assert.strictEqual(tw.videos[0].type, 'gif');
  assert.strictEqual(tw.videos[0].variants.length, 1);
  assert.strictEqual(tw.quote, null);
  assert.strictEqual(tw.replyingTo, 'b');
  assert.strictEqual(tw.stats.reposts, 2);
  assert.strictEqual(tw.sensitive, true);
});
t('FxTwitter v1 shape (retweets field) also works', () => {
  const tw = fx.normalise({ id: '1', text: 't', author: { screen_name: 'a' }, retweets: 7, media: {} });
  assert.strictEqual(tw.stats.reposts, 7);
  assert.strictEqual(tw.url, 'https://x.com/a/status/1');
});
t('vxTwitter answer → card tweet (video, photo, quote)', () => {
  const tw = fx.normaliseVx({
    tweetID: '5', user_screen_name: 'a', user_name: 'A', text: 'hi', likes: 3, retweets: 1, replies: 0, date_epoch: 1765000000,
    user_profile_image_url: 'https://pbs.twimg.com/profile_images/1/x_normal.jpg',
    media_extended: [{ type: 'video', url: 'https://video.twimg.com/v.mp4', thumbnail_url: 't' }, { type: 'image', url: 'https://pbs.twimg.com/media/i.jpg' }],
    qrt: { tweetID: '4', user_screen_name: 'b', user_name: 'B', text: 'q', media_extended: [] },
  });
  assert.strictEqual(tw.videos[0].variants[0].url, 'https://video.twimg.com/v.mp4');
  assert.strictEqual(tw.photos[0].url, 'https://pbs.twimg.com/media/i.jpg?name=large');
  assert.strictEqual(tw.quote.author.handle, 'b');
  assert.strictEqual(tw.author.avatar, 'https://pbs.twimg.com/profile_images/1/x_200x200.jpg');
  assert.strictEqual(fx.normaliseVx({ error: 'x' }), null);
});
t('FxTwitter v2 video with only a top-level url still gets a variant; HTML/empty answers give null', () => {
  const tw = fx.normalise({ id: '1', author: { screen_name: 'a' }, media: { videos: [{ type: 'video', url: 'https://video.twimg.com/a.mp4' }] } });
  assert.strictEqual(tw.videos[0].variants.length, 1);
  assert.strictEqual(fx.normalise(null), null);
  assert.strictEqual(fx.normalise({ code: 404 }), null);
});
t('status id from links', () => {
  assert.strictEqual(fx.statusIdFrom('https://x.com/a/status/12345?s=1'), '12345');
  assert.strictEqual(fx.statusIdFrom('https://x.com/a'), null);
});

// ── Tracker helpers ──────────────────────────────────────────────────────────
t('cookie file: CRLF, BOM, #HttpOnly_ lines, comments', () => {
  const p = path.join(os.tmpdir(), `ck_${Date.now()}.txt`);
  fs.writeFileSync(p, '﻿# Netscape HTTP Cookie File\r\n.x.com\tTRUE\t/\tTRUE\t0\tct0\tabc\r\n#HttpOnly_.x.com\tTRUE\t/\tTRUE\t0\tauth_token\tdef\r\nbad line\r\n');
  assert.deepStrictEqual(T.parseNetscapeCookiesFile(p), ['ct0=abc', 'auth_token=def']);
  fs.unlinkSync(p);
});
const scraperTweet = {
  id: '200', username: 'Emmaoinkk', name: 'Emma', permanentUrl: 'https://x.com/Emmaoinkk/status/200',
  text: 'Tom &amp; Jerry https://t.co/AAA https://t.co/MEDIA', likes: 10, retweets: 2, replies: 1, views: 50,
  photos: [{ id: 'p', url: 'https://pbs.twimg.com/media/p.jpg' }], videos: [{ id: 'v', preview: 'x', url: 'https://video.twimg.com/best.mp4' }],
  timeParsed: new Date(),
  __raw_UNSTABLE: {
    entities: { urls: [{ url: 'https://t.co/AAA', expanded_url: 'https://example.com/page' }] },
    extended_entities: { media: [
      { type: 'photo', url: 'https://t.co/MEDIA' },
      { type: 'animated_gif', url: 'https://t.co/MEDIA', media_url_https: 'thumb', video_info: { variants: [{ content_type: 'video/mp4', bitrate: 0, url: 'https://video.twimg.com/gif.mp4' }] } },
    ] },
  },
  quotedStatus: { id: '150', username: 'vxard8', name: 'Vxard', text: 'old &lt;3', photos: [], videos: [] },
};
t('tracker text: t.co → real links, media link removed, entities decoded', () => {
  assert.strictEqual(T.cleanText(scraperTweet), 'Tom & Jerry https://example.com/page');
});
t('tracker media: GIFs detected from raw data, photos at large size', () => {
  const m = T.mediaFrom(scraperTweet);
  assert.strictEqual(m.videos[0].type, 'gif');
  assert.strictEqual(m.photos[0].url, 'https://pbs.twimg.com/media/p.jpg?name=large');
});
t('tracker card tweet includes quote and stats', () => {
  const ct = T.toCardTweet(scraperTweet, { username: 'Emmaoinkk', displayName: 'Emma 🐷' }, { avatar: 'https://a/b.jpg' });
  assert.strictEqual(ct.author.name, 'Emma 🐷');
  assert.strictEqual(ct.quote.text, 'old <3');
  assert.strictEqual(ct.stats.likes, 10);
  card.buildTweetCard(ct, { items: [], files: [], tooBig: [] }, { mode: 'tracker' }).components.forEach((c) => c.toJSON());
});
t('id compare is numeric (no string-order bugs)', () => {
  assert.strictEqual(T.compareIds('1000', '999'), 1);
  assert.strictEqual(T.compareIds('5', '5'), 0);
});
t('auth error detection doesn\'t trigger on "author"', () => {
  assert(T.isAuthError(new Error('Response status: 401')));
  assert(!T.isAuthError(new Error('author field missing')));
});

// ── Network + ffmpeg (local only) ────────────────────────────────────────────
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'embtest-'));
let server, base;
async function startServer() {
  const big = Buffer.alloc(300 * 1024, 1);
  server = http.createServer((req, res) => {
    if (req.url === '/redirect') { res.writeHead(302, { Location: '/json' }); return res.end(); }
    if (req.url === '/json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"ok":1}'); }
    if (req.url === '/big') { res.writeHead(200); return res.end(big); }
    if (req.url === '/nolen') { res.writeHead(200, { 'Transfer-Encoding': 'chunked' }); res.write(big); return res.end(big); }
    if (req.url.startsWith('/file/')) { const f = path.join(dir, path.basename(req.url)); res.writeHead(200); return fs.createReadStream(f).pipe(res); }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
}
t('fetchJson follows a relative redirect', async () => {
  assert.deepStrictEqual(await net.fetchJson(`${base}/redirect`), { ok: 1 });
});
t('resolveUrl returns the final address', async () => {
  assert.strictEqual(await net.resolveUrl(`${base}/redirect`), `${base}/json`);
});
t('downloadFile stops at maxBytes (with and without Content-Length) and removes the partial file', async () => {
  for (const u of ['/big', '/nolen']) {
    const p = path.join(dir, `dl${u.slice(1)}.bin`);
    await assert.rejects(net.downloadFile(`${base}${u}`, p, { maxBytes: 100 * 1024 }), (e) => e.code === 'TOO_LARGE');
    await new Promise((r) => setTimeout(r, 50));
    assert(!fs.existsSync(p), 'partial file left behind');
  }
  const ok = path.join(dir, 'ok.bin');
  await net.downloadFile(`${base}/big`, ok);
  assert.strictEqual(fs.statSync(ok).size, 300 * 1024);
});
t('downloadFile rejects on 404', async () => {
  await assert.rejects(net.downloadFile(`${base}/nope`, path.join(dir, 'x.bin')), /HTTP 404/);
});
t('upload limit follows the server boost level', () => {
  assert.strictEqual(media.uploadLimit({ premiumTier: 0 }), 10 * 1024 * 1024);
  assert.strictEqual(media.uploadLimit({ premiumTier: 2 }), 50 * 1024 * 1024);
  assert.strictEqual(media.uploadLimit({ premiumTier: 3 }), 100 * 1024 * 1024);
});

let haveFfmpeg = false;
t('[ffmpeg] slideshow: photos of different shapes + sound → one vertical video with audio', async () => {
  if (!(haveFfmpeg = !!(await media.getFfmpeg()))) return console.log('     (ffmpeg not installed here — skipped)');
  const imgs = [];
  for (const [i, [w, h, c]] of [[1080, 1440, 'red'], [1080, 1920, 'green'], [1200, 800, 'blue']].entries()) {
    const p = path.join(dir, `s${i}.jpg`);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=${c}:s=${w}x${h}`, '-frames:v', '1', p]);
    imgs.push(p);
  }
  const mp3 = path.join(dir, 'm.mp3');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20', mp3]);
  const out = await media.slideshowVideo(imgs, mp3);
  assert(out, 'no video produced');
  const info = await media.probe(out);
  assert(info.hasVideo && info.hasAudio, JSON.stringify(info));
  assert(Math.abs(info.duration - (3 * 2.6 - 2 * 0.45)) < 0.4, `duration ${info.duration}`);
  fs.copyFileSync(out, path.join(dir, 'slideshow.mp4'));
  media.rm(out);
});
t('[ffmpeg] single-photo slideshow without sound', async () => {
  if (!haveFfmpeg) return;
  const out = await media.slideshowVideo([path.join(dir, 's0.jpg')], null);
  assert(out && (await media.probe(out)).hasVideo);
  media.rm(out);
});
// ── Instagram posts ───────────────────────────────────────────────────────────
const ig = require(path.join(root, 'utils/social/instagram.js'));
t('Instagram: /p/ post links are detected too, profile links are not', () => {
  const d = E.detectUrls('https://www.instagram.com/p/C9abcDEF123/?igsh=xyz and https://www.instagram.com/someone/');
  assert.deepStrictEqual(d.map((x) => x.platform), ['instagram']);
  assert.strictEqual(ig.shortcodeOf(d[0].url), 'C9abcDEF123');
  assert.strictEqual(ig.shortcodeOf('https://www.instagram.com/reels/ABC_d-1/'), 'ABC_d-1');
});
t('Instagram: shortcode → media id, cookies.txt → Cookie header', () => {
  assert.strictEqual(ig.mediaIdOf('B'), '1');
  assert.strictEqual(ig.mediaIdOf('BA'), '64');
  assert.strictEqual(ig.mediaIdOf('_'), '63');
  const f = path.join(os.tmpdir(), `igc_${process.pid}.txt`);
  fs.writeFileSync(f, '﻿# Netscape HTTP Cookie File\n.instagram.com\tTRUE\t/\tTRUE\t0\tcsrftoken\tabc\n#HttpOnly_.instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\tdef\n.x.com\tTRUE\t/\tTRUE\t0\tct0\tzzz\n');
  assert.strictEqual(ig.cookieHeader(f), 'csrftoken=abc; sessionid=def');
  fs.unlinkSync(f);
});
t('Instagram: a photo carousel becomes a gallery, a single video becomes a video', async () => {
  const cookie = path.join(root, 'data/instagram_cookies.txt');
  const made = !fs.existsSync(cookie);
  if (made) { fs.mkdirSync(path.dirname(cookie), { recursive: true }); fs.writeFileSync(cookie, '.instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\tx\n'); }
  const orig = { fetchPost: ig.fetchPost, download: ig.download };
  try {
    let post = { username: 'someone', caption: 'hi', items: [{ type: 'photo', url: 'p1' }, { type: 'photo', url: 'p2' }, { type: 'video', url: 'v1' }] };
    ig.fetchPost = async () => post;
    ig.download = async (item, dest) => fs.writeFileSync(dest, Buffer.alloc(1000));
    const tmp = [];
    let r = await E.instagramViaApi('https://www.instagram.com/p/C9abcDEF123/', 10 * 1024 * 1024, tmp);
    assert.strictEqual(r.kind, 'photos'); assert.strictEqual(r.files.length, 3); assert.strictEqual(r.post, true);
    assert.deepStrictEqual(r.files.map((f) => path.extname(f)), ['.jpg', '.jpg', '.mp4']);
    assert.strictEqual(r.info.uploader, 'someone');
    post = { username: 'someone', items: [{ type: 'video', url: 'v1' }] };
    r = await E.instagramViaApi('https://www.instagram.com/reel/C9abcDEF123/', 10 * 1024 * 1024, tmp);
    assert.strictEqual(r.kind, 'video');
    tmp.forEach((f) => { try { fs.unlinkSync(f); } catch {} });
  } finally {
    Object.assign(ig, orig);
    if (made) fs.unlinkSync(cookie);
  }
});

// Runs fn with Apify switched on, Instagram and the owner's DMs replaced by stand-ins. `answer` is Apify's reply.
const apify = require(path.join(root, 'utils/social/apify.js'));
const cookieAlert = require(path.join(root, 'utils/cookieAlert.js'));
async function withApify(answer, fn) {
  const orig = { fetchPost: ig.fetchPost, download: ig.download, request: ig.request };
  const origAlert = { alert: cookieAlert.alert, ok: cookieAlert.ok };
  const seen = { alerts: [], cookies: null, request: null };
  const tmp = [];
  process.env.APIFY_TOKEN = 'test-token';
  ig.request = async (url, opts) => { seen.request = { url, ...opts }; return answer; };
  ig.fetchPost = async (url, cookies) => { seen.cookies = cookies; return { username: 'someone', items: [{ type: 'photo', url: 'first' }], partial: true }; };
  ig.download = async (item, dest) => { if (item.url === 'broken') throw new Error('HTTP 403'); fs.writeFileSync(dest, Buffer.alloc(item.size || 1000)); };
  cookieAlert.alert = async (kind) => { seen.alerts.push(kind); };
  cookieAlert.ok = () => {};
  try { await fn(seen, tmp); } finally {
    Object.assign(ig, orig); Object.assign(cookieAlert, origAlert);
    delete process.env.APIFY_TOKEN;
    media.rm(...tmp);
  }
}
const igDet = { platform: 'instagram', url: 'https://www.instagram.com/p/C9abcDEF123/?igsh=x' };
const carousel = (n) => ({ type: 'Sidecar', ownerUsername: 'someone', childPosts: Array.from({ length: n }, (_, i) => (i === 1 ? { type: 'Video', displayUrl: `t${i}`, videoUrl: `v${i}` } : { type: 'Image', displayUrl: `p${i}` })) });
const textOf = (payload) => payload.components[0].toJSON().content;

t('Apify: a 20-item carousel is sent whole, in order, 10 per message', () => withApify({ status: 201, json: [carousel(20)] }, async (seen, tmp) => {
  const pages = (await E.prepare(igDet, { premiumTier: 0 }, tmp, []))('hello');
  assert.deepStrictEqual(pages.map((p) => p.files.length), [10, 10]);
  assert.deepStrictEqual(pages.flatMap((p) => p.files.map((f) => f.name)).slice(0, 3), ['post_1.jpg', 'post_2.mp4', 'post_3.jpg']);
  assert(textOf(pages[0]).startsWith('hello') && !/couldn't|may have/.test(textOf(pages[0])));
  assert.strictEqual(seen.request.headers.Authorization, 'Bearer test-token');
  assert(!seen.request.url.includes('test-token'));
  assert.deepStrictEqual(JSON.parse(seen.request.body).directUrls, ['https://www.instagram.com/p/C9abcDEF123/']);
  assert.strictEqual(seen.cookies, null);
}));
t('Apify: items that do not fit together go to the next message, failed ones are mentioned', () => withApify({ status: 201, json: [carousel(4)] }, async (seen, tmp) => {
  const dl = ig.download;
  ig.download = (item, dest) => dl(item.url === 'p3' ? { url: 'broken' } : { ...item, size: 4 * 1024 * 1024 }, dest);
  const pages = (await E.prepare(igDet, { premiumTier: 0 }, tmp, []))('hi');
  assert.deepStrictEqual(pages.map((p) => p.files.length), [2, 1]);
  assert(/1 of 4 photos\/videos couldn't be sent/.test(textOf(pages[0])));
}));
t('Apify: a reel is one video', () => withApify({ status: 201, json: [{ type: 'Video', displayUrl: 't', videoUrl: 'v', ownerUsername: 'someone' }] }, async (seen, tmp) => {
  assert.strictEqual((await E.downloadShortVideo(igDet, 10 * 1024 * 1024, tmp)).kind, 'video');
}));
for (const [what, status, error, alerts] of [
  ['monthly limit', 403, { type: 'platform-feature-disabled', message: 'Monthly usage hard limit exceeded' }, ['apify_limit']],
  ['not enough usage left', 402, { type: 'not-enough-usage-to-run-paid-actor', message: 'By launching this job you will exceed your remaining usage' }, ['apify_limit']],
  ['bad token', 401, { type: 'user-or-token-not-found', message: 'User was not found or authentication token is not valid' }, ['apify_token']],
  ['a passing problem', 429, { type: 'rate-limit-exceeded', message: 'Too many requests' }, []],
]) {
  t(`Apify: ${what} → ${alerts[0] || 'no'} alert, falls back without cookies and says the post may be incomplete`, () => withApify({ status, json: { error } }, async (seen, tmp) => {
    const pages = (await E.prepare(igDet, { premiumTier: 0 }, tmp, []))('hi');
    assert.deepStrictEqual(seen.alerts, alerts);
    assert.deepStrictEqual(seen.cookies, []);
    assert(/may have more photos/.test(textOf(pages[0])));
  }));
}
const ageError = { status: 201, json: [{ error: 'restricted_page', errorDescription: 'Restricted access, only partial data available. Reason: This content is age-restricted based on your age or account settings.' }] };
async function withCookieFile(fn) {
  const cookie = path.join(root, 'data/instagram_cookies.txt');
  const made = !fs.existsSync(cookie);
  if (made) { fs.mkdirSync(path.dirname(cookie), { recursive: true }); fs.writeFileSync(cookie, '.instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\tx\n'); }
  try { await fn(cookie); } finally { if (made) fs.unlinkSync(cookie); }
}
t('Apify: an age-restricted post is fetched with the cookies', () => withCookieFile((cookie) => withApify(ageError, async (seen, tmp) => {
  assert.strictEqual((await E.downloadShortVideo(igDet, 10 * 1024 * 1024, tmp)).kind, 'photos');
  assert(seen.cookies.includes(cookie));
  assert.deepStrictEqual(seen.alerts, []);
})));
t('Apify: any other unreadable post (private, deleted) never uses the cookies', () => withCookieFile(() => withApify({ status: 201, json: [{ error: 'not_found', errorDescription: 'Post does not exist' }] }, async (seen, tmp) => {
  await E.downloadShortVideo(igDet, 10 * 1024 * 1024, tmp);
  assert.deepStrictEqual(seen.cookies, []);
})));
for (const [why, message, alerts] of [
  ['the login is gone', 'instagram_cookies.txt: no sessionid cookie (found: mid) | GraphQL without cookies: GraphQL answered 403', ['instagram_age']],
  ['the login works but the post is gone', 'instagram_cookies.txt media API: media API answered 404 | GraphQL without cookies: GraphQL answered 403', []],
]) {
  t(`Apify: age-restricted and ${why} → ${alerts.length ? 'cookie alert' : 'no alert'}`, () => withCookieFile(() => withApify(ageError, async (seen, tmp) => {
    ig.fetchPost = async () => { throw new Error(message); };
    const PATH = process.env.PATH; process.env.PATH = '/nonexistent';   // no yt-dlp
    try { await E.downloadShortVideo(igDet, 10 * 1024 * 1024, tmp).catch(() => {}); } finally { process.env.PATH = PATH; }
    assert.deepStrictEqual(seen.alerts, alerts);
  })));
}
// YouTube Shorts when yt-dlp is refused (here: missing). A local server stands in for Apify's file storage.
const shortDet = { platform: 'youtube', url: 'https://youtube.com/shorts/VQgzo3-aIjA?si=abc' };
async function withShort(status, row, fn) {
  const server = require('http').createServer((req, res) => res.end(Buffer.alloc(5000))).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  if (row && row.status === 'success') row.downloadUrl = `http://127.0.0.1:${server.address().port}/x.mp4`;
  const PATH = process.env.PATH; process.env.PATH = '/nonexistent';
  try { await withApify({ status, json: status === 201 ? [row] : row }, fn); } finally { process.env.PATH = PATH; server.close(); }
}
t('Shorts: refused by YouTube → downloaded through Apify and uploaded as a video', () => withShort(201, { status: 'success', uploader: 'Chan', title: 'T' }, async (seen, tmp) => {
  const payload = (await E.prepare(shortDet, { premiumTier: 0 }, tmp, []))('hi');
  assert.strictEqual(payload.files.length, 1); assert(/@Chan/.test(payload.content) && !/si=abc/.test(payload.content));
  assert(/maxTotalChargeUsd=0\.07/.test(seen.request.url) && !seen.request.url.includes('test-token'));
  const input = JSON.parse(seen.request.body);
  assert.deepStrictEqual(input.urls, [{ url: 'https://www.youtube.com/shorts/VQgzo3-aIjA' }]); assert.strictEqual(input.residentialProxyMode, 'disabled');
}));
t('Shorts: Apify fails too → the first error, no alert, nothing is sent', () => withShort(201, { status: 'failed', errorCode: 'BOT_DETECTION', downloadUrl: '' }, async (seen, tmp) => {
  await assert.rejects(E.downloadShortVideo(shortDet, 10 * 1024 * 1024, tmp), /yt_dlp|ENOENT/); assert.deepStrictEqual(seen.alerts, []);
}));
t('Shorts: the Apify limit is used up → alert', () => withShort(403, { error: { type: 'platform-feature-disabled', message: 'Monthly usage hard limit exceeded' } }, async (seen, tmp) => {
  await assert.rejects(E.downloadShortVideo(shortDet, 10 * 1024 * 1024, tmp)); assert.deepStrictEqual(seen.alerts, ['apify_limit']);
}));
t('Apify alerts: one DM to the owner, not repeated while the limit lasts, sent again after it worked', async () => {
  const store = path.join(root, 'data/cookie_alerts.json');
  const before = fs.existsSync(store) ? fs.readFileSync(store) : null;
  const sent = [];
  cookieAlert.setClient({ users: { fetch: async (id) => ({ send: async (text) => sent.push({ id, text }) }) } });
  try {
    cookieAlert.ok('apify_limit');
    const day = 24 * 60 * 60 * 1000, now = Date.now();
    await cookieAlert.alert('apify_limit', 'x', now);
    await cookieAlert.alert('apify_limit', 'x', now + day);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].id, cookieAlert.ALERT_USER_ID);
    assert(/monthly Apify limit/.test(sent[0].text) && !/cookies/.test(sent[0].text));
    cookieAlert.ok('apify_limit');
    await cookieAlert.alert('apify_limit', 'x', now + day);
    assert.strictEqual(sent.length, 2);
  } finally { if (before) fs.writeFileSync(store, before); else fs.rmSync(store, { force: true }); }
});
t('yt-dlp gets a copy of the cookie file, so it cannot overwrite the uploaded one', async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fakepy-'));
  const cookies = path.join(bin, 'c.txt'), PATH = process.env.PATH;
  fs.writeFileSync(cookies, 'original');
  fs.writeFileSync(path.join(bin, 'python3'), '#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = --cookies ] && { cat "$2" > "$0.saw"; echo changed > "$2"; echo "$2" > "$0.path"; }; shift; done\necho "{}"\n', { mode: 0o755 });
  process.env.PATH = `${bin}:${PATH}`;
  try {
    await E.runYtDlp('https://example.com', path.join(bin, 'out.mp4'), { cookiesFile: cookies });
    assert.strictEqual(fs.readFileSync(path.join(bin, 'python3.saw'), 'utf8'), 'original');
    assert.strictEqual(fs.readFileSync(cookies, 'utf8'), 'original');
    assert(!fs.existsSync(fs.readFileSync(path.join(bin, 'python3.path'), 'utf8').trim()));
  } finally { process.env.PATH = PATH; fs.rmSync(bin, { recursive: true, force: true }); }
});

t('[ffmpeg] shrinkToFit brings a big video under the limit', async () => {
  if (!haveFfmpeg) return;
  const src = path.join(dir, 'noisy.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:d=12', '-f', 'lavfi', '-i', 'anoisesrc=d=12', '-c:v', 'libx264', '-crf', '8', '-preset', 'ultrafast', '-shortest', src]);
  const limit = Math.floor(fs.statSync(src).size / 3);
  const out = await media.shrinkToFit(src, limit);
  assert(out, 'shrink returned null');
  assert(fs.statSync(out).size <= limit);
  assert((await media.probe(out)).hasAudio);
  media.rm(out);
});
t('[ffmpeg] silent clip → GIF; audio-only file is detected as not-video', async () => {
  if (!haveFfmpeg) return;
  const src = path.join(dir, 'gif.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:d=2', src]);
  const gif = await media.toGif(src);
  assert(gif && fs.statSync(gif).size > 0);
  media.rm(gif);
  const info = await media.probe(path.join(dir, 'm.mp3'));
  assert(!info.hasVideo && info.hasAudio);
});
t('[ffmpeg] tweet media: a GIF variant is downloaded and posted as a real .gif attachment', async () => {
  if (!haveFfmpeg) return;
  const tw = { ...sampleTweet, photos: [], videos: [{ type: 'gif', variants: [{ url: `${base}/file/gif.mp4`, bitrate: 0 }] }] };
  const prep = await card.prepareMedia(tw, 10 * 1024 * 1024);
  try {
    assert.strictEqual(prep.files.length, 1);
    assert(prep.items[0].url.endsWith('.gif'), prep.items[0].url);
  } finally { prep.cleanup(); }
});

(async () => {
  await startServer();
  for (const [name, fn] of queue) {
    try { await fn(); passed++; console.log('  ✓', name); } catch (e) { failed++; console.log('  ✗', name, '\n     ', e.stack.split('\n').slice(0, 3).join('\n      ')); }
  }
  server.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  console.log(`(slideshow sample: ${path.join(dir, 'slideshow.mp4')})`);
  process.exit(failed ? 1 : 0);
})();
