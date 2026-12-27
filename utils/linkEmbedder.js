'use strict';

// Link embedder: when a member with EMBED_ROLE_ID posts an X/Twitter, TikTok
// Instagram Reel or YouTube Shorts link, the bot reposts it so it plays right in Discord:
//   • X posts      → a full post card (avatar, text, photos/videos, stats)
//   • TikTok/Reels/Shorts → the video uploaded as a file
//   • TikTok photo slideshows → a video of the photos sliding left, with the sound
//                    (or the photos as a gallery if ffmpeg isn't available)
// The member's own words and @mentions are kept, mentioned people get pinged,
// and replies stay replies. The original message is only deleted once the
// repost is ready, so nothing is lost when a download fails. Pictures and files the member
// attached themselves are sent along with the repost.

const fs   = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { AttachmentBuilder, PermissionFlagsBits, MessageFlags, TextDisplayBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder } = require('discord.js');
const { fetchJson, resolveUrl, downloadFile } = require('./social/net.js');
const media = require('./social/media.js');
const ig = require('./social/instagram.js');
const apify = require('./social/apify.js');
const cookieAlert = require('./cookieAlert.js');
const { fetchTweet } = require('./social/fxtwitter.js');
const { buildTweetCard, prepareMedia } = require('./social/tweetCard.js');
const { TEXT } = require('./social/text.js');

const EMBED_ROLE_ID   = '1357231374494466069';
const MAX_LINKS       = 4;   // per message
const MAX_PARALLEL    = 2;   // downloads running at once across the whole bot

// ── URL detection ─────────────────────────────────────────────────────────────
const URL_CHARS = `[^\\s<>"'|)\\]]+`;
const PATTERNS = [
  { platform: 'twitter',   re: new RegExp(`https?:\\/\\/(?:www\\.|mobile\\.)?(?:twitter|x)\\.com\\/(?:[\\w]+|i(?:\\/web)?)\\/status(?:es)?\\/\\d+${URL_CHARS.replace('+', '*')}`, 'gi') },
  { platform: 'tiktok',    re: new RegExp(`https?:\\/\\/(?:(?:vm|vt)\\.tiktok\\.com\\/\\w+|(?:(?:www|m)\\.)?tiktok\\.com\\/(?:@[\\w.-]+\\/(?:video|photo)\\/\\d+|t\\/\\w+))${URL_CHARS.replace('+', '*')}`, 'gi') },
  { platform: 'instagram', re: new RegExp(`https?:\\/\\/(?:www\\.)?instagram\\.com\\/(?:[\\w.]+\\/)?(?:p|reel|reels|tv)\\/${URL_CHARS}`, 'gi') },
  { platform: 'youtube',   re: new RegExp(`https?:\\/\\/(?:(?:www|m)\\.)?youtube\\.com\\/shorts\\/[\\w-]{11}${URL_CHARS.replace('+', '*')}`, 'gi') },
];

// Returns [{ url, platform, start, end, spoiler }] in message order.
// <links> in angle brackets mean "don't embed" in Discord, so they're skipped.
function detectUrls(content) {
  const found = [];
  for (const { re, platform } of PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(content)) !== null) {
      const url = m[0].replace(/[.,;:!?]+$/, '');
      const start = m.index;
      const end = start + url.length;
      if (content[start - 1] === '<' && content[end] === '>') continue;
      const before = content.slice(0, start);
      const spoiler = ((before.match(/\|\|/g) || []).length % 2) === 1;
      found.push({ url, platform, start, end, spoiler });
    }
  }
  const seen = new Set();
  return found
    .sort((a, b) => a.start - b.start)
    .filter((d) => (seen.has(d.url) ? false : seen.add(d.url)))
    .slice(0, MAX_LINKS);
}

// ── Tiny job queue so 5 links at once don't start 5 downloads at once ────────
let running = 0;
const waiting = [];
async function limited(fn) {
  if (running >= MAX_PARALLEL) await new Promise((r) => waiting.push(r));
  running++;
  try { return await fn(); } finally { running--; const next = waiting.shift(); if (next) next(); }
}

// ── yt-dlp ────────────────────────────────────────────────────────────────────
// Two Instagram cookie files are supported and used in turns; if only the
// first exists everything uses it.
const IG_COOKIES_FILES = [
  path.join(__dirname, '../data/instagram_cookies.txt'),
  path.join(__dirname, '../data/instagram_cookies_2.txt'),
];
let igTurn = 0;
// With Apify set up the owner's Instagram login is only used for age-restricted posts, which nobody can see without one.
function igCookieFiles(ageRestricted = false) { return apify.enabled() && !ageRestricted ? [] : IG_COOKIES_FILES.filter((f) => fs.existsSync(f)); } // re-checked each time: no restart needed after uploading

let workingPython = null;
// yt-dlp saves its cookies back over the file it was given, and drops the login when Instagram refuses it.
// It therefore gets a throwaway copy, so the uploaded file is never changed.
async function runYtDlp(url, outputPath, { cookiesFile = null, maxBytes } = {}) {
  if (!cookiesFile) return execYtDlp(url, outputPath, { maxBytes });
  const copy = media.tmpPath('txt');
  try {
    fs.copyFileSync(cookiesFile, copy);
    fs.chmodSync(copy, 0o600);
    return await execYtDlp(url, outputPath, { cookiesFile: copy, maxBytes });
  } finally { media.rm(copy); }
}

function execYtDlp(url, outputPath, { cookiesFile = null, maxBytes } = {}) {
  const args = [
    '-m', 'yt_dlp', url,
    '-o', outputPath,
    ...(cookiesFile ? ['--cookies', cookiesFile] : []),
    '--no-playlist',
    '-f', 'b[ext=mp4][vcodec!=none]/bv*[ext=mp4]+ba[ext=m4a]/b[vcodec!=none]/bv*+ba/b',
    '--merge-output-format', 'mp4',
    '--max-filesize', `${Math.floor((maxBytes || 10 * 1024 * 1024) * 3 / (1024 * 1024))}M`, // room to shrink afterwards
    '--no-simulate', '--dump-json',   // also print the post's info (uploader, caption, likes)
    '--quiet', '--no-warnings', '--no-progress',
    '--socket-timeout', '20',
    // YouTube: its player needs a JavaScript engine (this bot's own Node), and 720p h264 plays everywhere and stays small.
    ...(/youtube\.com\//i.test(url) ? ['--js-runtimes', `node:${process.execPath}`, '-S', 'res:720,vcodec:h264'] : []),
  ];
  const pythons = workingPython ? [workingPython] : ['python3', '/usr/bin/python3', 'python'];
  return new Promise((resolve, reject) => {
    let i = 0;
    const tryNext = () => {
      if (i >= pythons.length) return reject(new Error('No python with yt_dlp found (the start script installs it with pip)'));
      const py = pythons[i++];
      execFile(py, args, { timeout: 120_000, maxBuffer: 1024 * 1024 * 30 }, (err, stdout, stderr) => {
        if (err && (err.code === 'ENOENT' || /No module named yt_dlp/.test(stderr || ''))) return tryNext();
        if (err) return reject(new Error(String(stderr || err.message).trim().split('\n').pop()));
        workingPython = py;
        let info = null;
        try { info = JSON.parse(String(stdout).trim().split('\n').pop()); } catch { /* info is optional */ }
        resolve(info);
      });
    };
    tryNext();
  });
}

// ── TikTok via tikwm.com (backup + photo slideshows) ─────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function tikwm(url) {
  let lastErr = null;
  for (const host of ['www.tikwm.com', 'tikwm.com']) {
    try {
      const data = await fetchJson(`https://${host}/api/?url=${encodeURIComponent(url)}&hd=0`, { timeoutMs: 12000 });
      if (data && data.code === 0 && data.data) return data.data;
      lastErr = new Error(`tikwm: ${(data && data.msg) || 'no data'}`);
    } catch (err) { lastErr = err; }
    await sleep(1100); // tikwm allows ~1 request/second
  }
  throw lastErr || new Error('tikwm failed');
}

const isTikTokPhotoUrl = (u) => /tiktok\.com\/@[^/]+\/photo\/\d+/i.test(u);

// Photo slideshow → sliding video (or a gallery when ffmpeg is missing).
async function buildSlideshow(info, maxBytes, tmp) {
  const images = (info.images || []).slice(0, 35);
  const files = [];
  for (const [i, img] of images.entries()) {
    const p = media.tmpPath('jpg'); tmp.push(p);
    try { await downloadFile(img, p, { referer: 'https://www.tiktok.com/', maxBytes: 15 * 1024 * 1024, timeoutMs: 30000 }); files.push(p); }
    catch (err) { console.warn(`[LinkEmbed] slide ${i + 1} download failed: ${err.message}`); }
  }
  if (!files.length) throw new Error('could not download any slide');

  let audio = null;
  const musicUrl = info.music || (info.music_info && info.music_info.play);
  if (musicUrl) {
    const p = media.tmpPath('mp3'); tmp.push(p);
    try { await downloadFile(musicUrl, p, { referer: 'https://www.tiktok.com/', maxBytes: 20 * 1024 * 1024 }); audio = p; } catch { /* silent slideshow is fine */ }
  }

  let video = await media.slideshowVideo(files, audio);
  if (video) {
    tmp.push(video);
    if (fs.statSync(video).size > maxBytes) {
      const small = await media.shrinkToFit(video, maxBytes);
      if (small) { tmp.push(small); video = small; }
    }
    if (fs.statSync(video).size <= maxBytes) return { kind: 'video', file: video, slides: files.length };
  }

  // No ffmpeg (or too big): post the photos themselves, up to 10, within the size limit.
  const picked = [];
  let total = 0;
  for (const f of files.slice(0, 10)) {
    const s = fs.statSync(f).size;
    if (total + s > maxBytes - 256 * 1024) break;
    total += s; picked.push(f);
  }
  if (!picked.length) throw new Error('slides too large to upload');
  return { kind: 'photos', files: picked, slides: files.length };
}

const MAX_FILES = 10;                  // Discord's limit for one message
const MESSAGE_ROOM = 256 * 1024;       // space kept free for the rest of the message

// Splits files into messages of at most 10 files and maxBytes together, keeping the post's order.
function splitFiles(files, maxBytes) {
  const groups = [];
  let size = 0;
  for (const f of files) {
    const s = fs.statSync(f).size;
    const last = groups[groups.length - 1];
    if (last && last.length < MAX_FILES && size + s <= maxBytes - MESSAGE_ROOM) { last.push(f); size += s; } else { groups.push([f]); size = s; }
  }
  return groups;
}

// Downloads every photo and video of a fetched Instagram post. Returns a downloadShortVideo result, or throws.
// `missing` counts what couldn't be sent, so the repost can say so.
async function downloadPost(post, maxBytes, tmp) {
  const info = { uploader: post.username, title: post.caption };

  if (post.items.length === 1 && post.items[0].type === 'video') {
    const out = media.tmpPath('mp4'); tmp.push(out);
    await ig.download(post.items[0], out, maxBytes * 3);
    return { kind: 'video', file: out, info };
  }

  const files = [];
  for (const item of post.items) {
    let p = media.tmpPath(item.type === 'video' ? 'mp4' : 'jpg'); tmp.push(p);
    try {
      await ig.download(item, p, item.type === 'video' ? maxBytes * 3 : maxBytes - MESSAGE_ROOM);
      if (fs.statSync(p).size > maxBytes - MESSAGE_ROOM) {
        p = await media.shrinkToFit(p, maxBytes - MESSAGE_ROOM);
        if (!p) throw new Error('video is too big and could not be shrunk');
        tmp.push(p);
      }
      files.push(p);
    } catch (err) { console.warn(`[LinkEmbed] instagram item skipped: ${err.message}`); }
  }
  if (!files.length) throw new Error('could not download any photo from the post');
  return { kind: 'photos', files, slides: post.items.length, post: true, missing: post.items.length - files.length, partial: !!post.partial, info };
}

// Instagram post, reel or carousel through Instagram's web API (works for photos too, which yt-dlp can't do).
async function instagramViaApi(url, maxBytes, tmp, { ageRestricted = false } = {}) {
  return downloadPost(await ig.fetchPost(url, igCookieFiles(ageRestricted)), maxBytes, tmp);
}

// The same through Apify, without anyone's login. Returns { result, ageRestricted }; result is null when it fails,
// after telling the owner if it's something only they can fix (monthly limit reached, bad token).
async function instagramViaApify(url, maxBytes, tmp) {
  let post;
  try {
    post = await apify.fetchPost(url);
  } catch (err) {
    console.warn(`[LinkEmbed] apify failed (${String(err.message).slice(0, 300)}) — trying Instagram ${err.ageRestricted ? 'with the cookies' : 'without a login'}`);
    if (err.kind) cookieAlert.alert(err.kind, err.message);
    return { result: null, ageRestricted: !!err.ageRestricted };
  }
  cookieAlert.ok('apify_limit'); cookieAlert.ok('apify_token');
  try { return { result: await downloadPost(post, maxBytes, tmp), ageRestricted: false }; } catch (err) {
    console.warn(`[LinkEmbed] apify post could not be downloaded (${err.message}) — trying Instagram without a login`);
    return { result: null, ageRestricted: false };
  }
}

// A Short through Apify, for when yt-dlp can't get it: YouTube refuses many hosting servers. Returns null when it fails.
async function shortViaApify(url, out, maxBytes) {
  try {
    const short = await apify.fetchShort(/\/shorts\/([\w-]{11})/i.exec(url)[1]);
    cookieAlert.ok('apify_limit'); cookieAlert.ok('apify_token');
    await downloadFile(short.url, out, { maxBytes: maxBytes * 3 });
    return { kind: 'video', file: out, info: { uploader: short.uploader, title: short.title } };
  } catch (err) {
    console.warn(`[LinkEmbed] apify failed for the Short (${String(err.message).slice(0, 300)})`);
    if (err.kind) cookieAlert.alert(err.kind, err.message);
    return null;
  }
}

// Downloads a TikTok, Instagram or Shorts post. Returns { kind: 'video'|'photos', file|files, info }.
async function downloadShortVideo(det, maxBytes, tmp) {
  let url = det.url;
  if (det.platform === 'tiktok') {
    if (/\/\/(vm|vt)\.tiktok\.com\//i.test(url) || /tiktok\.com\/t\//i.test(url)) url = await resolveUrl(url);
    if (isTikTokPhotoUrl(url)) {
      const info = await tikwm(url);
      if (info.images && info.images.length) return { ...(await buildSlideshow(info, maxBytes, tmp)), info: { uploader: info.author && info.author.unique_id, title: info.title } };
    }
  }

  let ageRestricted = false;
  if (det.platform === 'instagram') {
    if (apify.enabled()) {
      const viaApify = await instagramViaApify(url, maxBytes, tmp);
      if (viaApify.result) return viaApify.result;
      ageRestricted = viaApify.ageRestricted;
    }
    const viaApi = await instagramViaApi(url, maxBytes, tmp, { ageRestricted }).catch((err) => {
      console.warn(`[LinkEmbed] instagram API failed (${String(err.message).slice(0, 1500)}) — trying yt-dlp`);
      // Every cookie file was refused or has no login in it: tell the owner once.
      if (!apify.enabled() && /no sessionid|login_required|answered 40[13]|Missing data\/instagram_cookies/i.test(err.message)) cookieAlert.alert('instagram', String(err.message).slice(0, 300));
      // Age-restricted: only the login itself counts, since the tries without one always fail here.
      if (ageRestricted && (!igCookieFiles(true).length || /no sessionid|login_required|media API answered 40[13]/i.test(err.message))) cookieAlert.alert('instagram_age', String(err.message).slice(0, 300));
      return null;
    });
    if (viaApi && ageRestricted) cookieAlert.ok('instagram_age');
    if (viaApi && !viaApi.partial) cookieAlert.ok('instagram');
    if (viaApi) return viaApi;
  }

  const out = media.tmpPath('mp4'); tmp.push(out);
  try {
    let info;
    if (det.platform === 'instagram' && (!apify.enabled() || ageRestricted)) {
      const cookies = igCookieFiles(ageRestricted);
      if (!cookies.length) throw new Error('Missing data/instagram_cookies.txt — upload your Instagram cookies via Pebble File Manager');
      const first = cookies[igTurn++ % cookies.length];
      try {
        info = await runYtDlp(url, out, { cookiesFile: first, maxBytes });
      } catch (err) {
        const other = cookies.find((f) => f !== first);
        if (!other) throw err;
        console.warn(`[LinkEmbed] instagram failed with ${path.basename(first)} (${err.message}) — trying ${path.basename(other)}`);
        media.rm(out);
        info = await runYtDlp(url, out, { cookiesFile: other, maxBytes });
      }
    } else {
      info = await runYtDlp(url, out, { maxBytes });
    }
    if (!fs.existsSync(out) || fs.statSync(out).size === 0) throw new Error('download produced no file (probably over the size limit)');
    // A TikTok slideshow can come back from yt-dlp as audio only.
    const pr = await media.probe(out);
    if (pr && !pr.hasVideo && det.platform === 'tiktok') throw Object.assign(new Error('audio only'), { slideshow: true });
    return { kind: 'video', file: out, info: info && { uploader: info.uploader || info.channel, title: info.title || info.description } };
  } catch (err) {
    if (det.platform === 'youtube' && apify.enabled() && !/over the size limit/.test(err.message)) {
      console.warn(`[LinkEmbed] youtube yt-dlp failed (${String(err.message).slice(0, 160)}) — trying Apify`);
      media.rm(out);
      const viaApify = await shortViaApify(url, out, maxBytes);
      if (viaApify) return viaApify;
    }
    if (det.platform !== 'tiktok') throw err;
    console.warn(`[LinkEmbed] tiktok yt-dlp failed (${String(err.message).slice(0, 160)}) — trying tikwm`);
    media.rm(out);
    const info = await tikwm(url);
    const meta = { uploader: info.author && info.author.unique_id, title: info.title };
    if (info.images && info.images.length) return { ...(await buildSlideshow(info, maxBytes, tmp)), info: meta };
    const videoUrl = info.play || info.wmplay || info.hdplay;
    if (!videoUrl) throw new Error('tikwm returned no video');
    await downloadFile(videoUrl, out, { referer: 'https://www.tiktok.com/', maxBytes: maxBytes * 3 });
    return { kind: 'video', file: out, info: meta };
  }
}

// The link as shown in the repost, without the share-tracking part (?is_from_webapp=1&sender_device=pc,
// ?igsh=…): those query strings can point back to the account that shared it.
function cleanLink(url) {
  try { const u = new URL(url); u.search = ''; u.hash = ''; return u.toString(); } catch { return url.split(/[?#]/)[0]; }
}

// Plain messages max out at 2000 characters: shorten the member's text, never the link.
function joinContent(prelude, tail) {
  const room = 2000 - tail.length - 1;
  let p = prelude || '';
  if (p.length > room) p = p.slice(0, Math.max(0, room - 1)) + '…';
  return [p, tail].filter(Boolean).join('\n');
}

// ── Build one repost ──────────────────────────────────────────────────────────
// Returns a function(prelude) → message payload (or a list of them, sent in order), or null when it can't embed.
async function prepare(det, guild, tmp, cleanups) {
  const maxBytes = media.uploadLimit(guild);

  if (det.platform === 'twitter') {
    const tweet = await fetchTweet(det.url);
    if (!tweet) {
      // API down: fall back to a fixupx link (Discord embeds that itself).
      const fix = det.url.replace(/^https?:\/\/(?:www\.|mobile\.)?(?:twitter|x)\.com/i, 'https://fixupx.com');
      return (prelude) => ({ content: joinContent(prelude, det.spoiler ? `||${fix}||` : fix) });
    }
    if (det.spoiler) tweet.sensitive = true;
    const prepared = await prepareMedia(tweet, maxBytes);
    cleanups.push(prepared.cleanup);
    return (prelude) => buildTweetCard(tweet, prepared, { mode: 'link', prelude });
  }

  let result;
  try {
    result = await downloadShortVideo(det, maxBytes, tmp);
  } catch (err) {
    if (det.platform !== 'instagram') throw err;
    // Nothing could be downloaded (e.g. a photo post without a logged-in cookie): repost a link through an
    // embed fixer, which Discord previews with the photo itself.
    console.warn(`[LinkEmbed] instagram download failed (${String(err.message).slice(0, 300)}) — posting an embed-fixer link instead`);
    const fix = cleanLink(det.url).replace(/^https?:\/\/(?:www\.)?instagram\.com/i, 'https://www.kkinstagram.com');
    return (prelude) => ({ content: joinContent(prelude, det.spoiler ? `||${fix}||` : fix) });
  }
  const label = TEXT.platform[det.platform];
  const by = result.info && result.info.uploader ? ` · @${result.info.uploader}` : '';
  const source = `-# ${{ tiktok: '🎵', youtube: '▶️' }[det.platform] || '📸'} [${label}${by}](<${cleanLink(det.url)}>)`;
  const sp = det.spoiler ? 'SPOILER_' : '';

  if (result.kind === 'video') {
    let file = result.file;
    if (fs.statSync(file).size > maxBytes) {
      const small = await media.shrinkToFit(file, maxBytes);
      if (!small) throw new Error(`video is ${(fs.statSync(file).size / 1048576).toFixed(1)} MB, over this server's ${(maxBytes / 1048576)} MB limit`);
      tmp.push(small); file = small;
    }
    const name = `${sp}${det.platform}_${Date.now()}.mp4`;
    return (prelude) => ({
      content: joinContent(prelude, source),
      files: [new AttachmentBuilder(file, { name })],
    });
  }

  // Photos (slideshow without ffmpeg): V2 galleries keep them together. A big post takes several messages.
  const groups = splitFiles(result.files, maxBytes);
  const note = result.missing ? TEXT.itemsMissing(result.missing, result.slides) : (result.partial ? TEXT.maybeIncomplete : '');
  let n = 0;
  const pages = groups.map((files) => files.map((f) => ({ file: f, name: `${sp}${result.post ? 'post' : 'slide'}_${++n}${path.extname(f) || '.jpg'}` })));
  return (prelude) => pages.map((page, i) => {
    const head = [prelude, (result.post ? source : `${source} · ${TEXT.slideshowAlt(result.slides)}`), note && `-# ${note}`];
    const text = i === 0 ? head.filter(Boolean).join('\n') : `-# ${i + 1}/${pages.length}`;
    return {
      flags: MessageFlags.IsComponentsV2,
      components: [
        new TextDisplayBuilder().setContent(text),
        new MediaGalleryBuilder().addItems(...page.map(({ name }) => new MediaGalleryItemBuilder().setURL(`attachment://${name}`).setSpoiler(!!det.spoiler))),
      ],
      files: page.map(({ file, name }) => new AttachmentBuilder(file, { name })),
    };
  });
}

// ── Who gets pinged ───────────────────────────────────────────────────────────
// Exactly the people the original message would have pinged (minus the poster).
function mentionsFor(message) {
  const member = message.member;
  const canPingAll = member?.permissions?.has?.(PermissionFlagsBits.MentionEveryone);
  const users = [...message.mentions.users.keys()].filter((id) => id !== message.author.id).slice(0, 100);
  const roles = [...message.mentions.roles.values()].filter((r) => canPingAll || r.mentionable).map((r) => r.id).slice(0, 100);
  const parse = (canPingAll && message.mentions.everyone) ? ['everyone'] : [];
  const repliedUser = !!(message.reference && message.mentions.repliedUser);
  return { users, roles, parse, repliedUser };
}

// The member's message without the links that were embedded.
function captionFor(message, dets) {
  let text = message.content;
  for (const d of [...dets].sort((a, b) => b.start - a.start)) text = text.slice(0, d.start) + text.slice(d.end);
  return text
    .replace(/\|\|\s*\|\|/g, '')      // empty spoiler left behind
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// The member's own attached files, copied before the message is deleted (its links stop working with it).
// → { files } or null when they can't be sent again: then the original message stays.
async function ownFiles(message, maxBytes, tmp) {
  const list = message.attachments ? [...message.attachments.values()] : [];
  if (!list.length) return { files: [] };
  if (list.reduce((n, a) => n + (a.size || 0), 0) > maxBytes - MESSAGE_ROOM) return null;
  const files = [];
  for (const a of list) {
    const p = media.tmpPath((path.extname(a.name || '').slice(1).match(/^\w{1,8}$/) || ['bin'])[0]); tmp.push(p);
    try { await downloadFile(a.url, p, { maxBytes }); } catch (err) { console.warn(`[LinkEmbed] could not copy an attachment: ${err.message}`); return null; }
    files.push(new AttachmentBuilder(p, { name: a.name || path.basename(p), ...(a.description ? { description: a.description } : {}) }));
  }
  return { files };
}

// ── Main handler ──────────────────────────────────────────────────────────────
async function handleLinkEmbed(message) {
  cookieAlert.setClient(message.client);
  if (!message.guild || !message.channel?.isTextBased()) return false;
  if (message.author.bot) return false;
  if (!message.member?.roles?.cache?.has(EMBED_ROLE_ID)) return false;

  const detections = detectUrls(message.content);
  if (!detections.length) return false;

  const me = message.guild.members.me;
  const perms = me && message.channel.permissionsFor(me);
  if (perms && !perms.has(PermissionFlagsBits.ManageMessages)) {
    console.error(`[LinkEmbed] ❌ Missing "Manage Messages" permission in #${message.channel.name}`);
    return false;
  }

  message.channel.sendTyping().catch(() => {});
  const typing = setInterval(() => message.channel.sendTyping().catch(() => {}), 8000);

  const tmp = [];
  const cleanups = [];
  const ready = [];   // { det, build }
  try {
    for (const det of detections) {
      try {
        const build = await limited(() => prepare(det, message.guild, tmp, cleanups));
        if (build) ready.push({ det, build });
      } catch (err) {
        console.error(`[LinkEmbed] ❌ ${det.platform} failed (${det.url}): ${String(err.message).slice(0, 300)}`);
      }
    }
    clearInterval(typing);

    if (!ready.length) {
      // Nothing could be embedded: leave the member's message exactly as it was.
      message.react('⚠️').catch(() => {});
      return false;
    }

    const own = await ownFiles(message, media.uploadLimit(message.guild), tmp);
    try {
      // Attachments that can't be sent again keep the original in place; only its link previews go.
      if (own) await message.delete();
      else if (typeof message.suppressEmbeds === 'function') await message.suppressEmbeds(true).catch(() => {});
    } catch (err) {
      if (err.code !== 10008) { // 10008 = already deleted
        console.error(`[LinkEmbed] Delete failed (${err.code}): ${err.message}`);
        return false;
      }
    }

    const caption = !own ? '' : captionFor(message, ready.map((r) => r.det));
    const prelude = caption ? `${TEXT.sharedBy(message.author.id)} ${caption}` : TEXT.sharedBy(message.author.id);
    const allowed = own ? mentionsFor(message) : { parse: [] };
    const replyTo = message.reference?.messageId;

    for (const [i, { det, build }] of ready.entries()) {
      // First repost carries the member's words + pings and keeps the reply;
      // the rest only say who shared them (no second ping).
      const [payload, ...more] = [].concat(build(i === 0 ? prelude : TEXT.sharedBy(message.author.id)));
      const opts = {
        ...payload,
        allowedMentions: i === 0 ? allowed : { parse: [] },
        ...(i === 0 && replyTo ? { reply: { messageReference: replyTo, failIfNotExists: false } } : {}),
      };
      try {
        const post = async (p) => require('./aiMod').onRepost(await message.channel.send(p), message.author.id);   // checked for underage content like any message
        void await post(opts);
        if (i === 0 && own && own.files.length) await post({ files: own.files, allowedMentions: { parse: [] } });
        for (const next of more) await post({ ...next, allowedMentions: { parse: [] } });
        console.log(`[LinkEmbed] ✅ ${det.platform} sent for ${message.author.username}`);
      } catch (err) {
        console.error(`[LinkEmbed] ❌ ${det.platform} send failed: ${err.message}`);
        // The original is gone, so put the link back rather than lose it.
        await message.channel.send({
          content: joinContent(i === 0 ? prelude : TEXT.sharedBy(message.author.id), det.platform === 'twitter' ? det.url : cleanLink(det.url)),
          allowedMentions: i === 0 ? allowed : { parse: [] },
        }).catch((e) => console.error('[LinkEmbed] Could not repost original link:', e.message));
      }
    }
    return true;
  } finally {
    clearInterval(typing);
    for (const c of cleanups) { try { c(); } catch { /* ignore */ } }
    media.rm(...tmp);
  }
}

module.exports = {
  cleanLink, handleLinkEmbed, _test: { detectUrls, ownFiles, captionFor, mentionsFor, isTikTokPhotoUrl, instagramViaApi, downloadShortVideo, prepare, runYtDlp } };
