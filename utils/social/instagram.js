'use strict';

// Instagram posts and reels through Instagram's own web API, using the cookies in
// data/instagram_cookies.txt. yt-dlp can only download videos from Instagram, so photo
// posts and carousels (several photos/videos) come from here.

const fs = require('fs');
const { fetchJson, downloadFile } = require('./net.js');

const APP_ID = '936619743392459';   // the public id Instagram's own website sends
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** The post's shortcode from a /p/, /reel/, /reels/ or /tv/ link, or null. */
function shortcodeOf(url) {
  const m = /instagram\.com\/(?:[\w.]+\/)?(?:p|reels?|tv)\/([\w-]+)/i.exec(url);
  return m ? m[1] : null;
}

/** Shortcode → numeric media id (the shortcode is the id written in base 64). */
function mediaIdOf(shortcode) {
  let id = 0n;
  for (const ch of shortcode.slice(0, 11)) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    id = id * 64n + BigInt(v);
  }
  return id.toString();
}

/** A Netscape cookies.txt → "name=value; name2=value2" for instagram.com cookies. */
function cookieHeader(file) {
  const out = [];
  for (let line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    line = line.replace(/^﻿/, '');
    if (line.startsWith('#HttpOnly_')) line = line.slice('#HttpOnly_'.length);
    else if (!line.trim() || line.startsWith('#')) continue;
    const parts = line.split('\t');
    if (parts.length < 7 || !/instagram\.com$/i.test(parts[0])) continue;
    out.push(`${parts[5]}=${parts[6].trim()}`);
  }
  return out.join('; ');
}

const best = (list) => (list || []).slice().sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))[0];

/** One media item → { type: 'video'|'photo', url }. */
function pick(item) {
  if (item.video_versions && item.video_versions.length) return { type: 'video', url: item.video_versions[0].url };
  const img = best(item.image_versions2 && item.image_versions2.candidates);
  return img ? { type: 'photo', url: img.url } : null;
}

/** Fetches a post's info: { username, caption, items: [{type, url}] }. Throws on failure. */
async function fetchPost(url, cookiesFile) {
  const code = shortcodeOf(url);
  const id = code && mediaIdOf(code);
  if (!id) throw new Error('not an Instagram post link');
  const cookie = cookieHeader(cookiesFile);
  if (!/sessionid=/.test(cookie)) throw new Error(`${cookiesFile.split('/').pop()} has no sessionid cookie — export it again while logged into instagram.com`);
  const data = await fetchJson(`https://www.instagram.com/api/v1/media/${id}/info/`, {
    headers: { Cookie: cookie, 'X-IG-App-ID': APP_ID, 'X-Requested-With': 'XMLHttpRequest', Referer: 'https://www.instagram.com/' },
    timeoutMs: 15000,
  });
  const post = data && data.items && data.items[0];
  if (!post) throw new Error(`Instagram API: ${(data && (data.message || data.status)) || 'no post returned'} (cookies expired?)`);
  const items = (post.carousel_media && post.carousel_media.length ? post.carousel_media : [post]).map(pick).filter(Boolean);
  if (!items.length) throw new Error('Instagram API: post has no photo or video');
  return { username: post.user && post.user.username, caption: post.caption && post.caption.text, items };
}

/** Downloads one item to destPath. */
function download(item, destPath, maxBytes) {
  return downloadFile(item.url, destPath, { referer: 'https://www.instagram.com/', maxBytes, timeoutMs: 60000 });
}

module.exports = { fetchPost, download, shortcodeOf, mediaIdOf, cookieHeader };
