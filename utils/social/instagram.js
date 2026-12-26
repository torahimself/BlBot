'use strict';

// Instagram posts and reels through Instagram's own web API, using the cookies in
// data/instagram_cookies.txt. yt-dlp can only download videos from Instagram, so photo
// posts and carousels (several photos/videos) come from here.

const fs = require('fs');
const { downloadFile } = require('./net.js');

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

/**
 * A cookies file → "name=value; name2=value2" for instagram.com cookies. Accepts the Netscape cookies.txt
 * format (tabs or spaces between columns) and the JSON format some browser extensions export.
 */
function cookieHeader(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  const out = new Map();
  const trimmed = raw.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const j = JSON.parse(trimmed);
      for (const c of (Array.isArray(j) ? j : j.cookies || [])) {
        if (c && c.name && (!c.domain || /instagram\.com$/i.test(String(c.domain).replace(/\.$/, '')))) out.set(c.name, String(c.value));
      }
    } catch { /* fall through to the text format */ }
  }
  if (!out.size) {
    for (let line of raw.split(/\r?\n/)) {
      if (line.startsWith('#HttpOnly_')) line = line.slice('#HttpOnly_'.length);
      else if (!line.trim() || line.startsWith('#')) continue;
      let parts = line.split('\t');
      if (parts.length < 7) parts = line.trim().split(/\s+/);
      if (parts.length < 7 || !/instagram\.com\.?$/i.test(parts[0])) continue;
      out.set(parts[5], parts.slice(6).join(' ').trim());
    }
  }
  return [...out].map(([k, v]) => `${k}=${v}`).join('; ');
}

const best = (list) => (list || []).slice().sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))[0];

/** One media item → { type: 'video'|'photo', url }. */
function pick(item) {
  if (item.video_versions && item.video_versions.length) return { type: 'video', url: item.video_versions[0].url };
  const img = best(item.image_versions2 && item.image_versions2.candidates);
  return img ? { type: 'photo', url: img.url } : null;
}

const https = require('https');
const { UA } = require('./net.js');

/** One HTTPS request → { status, json } (json is null when the answer isn't JSON, e.g. a login page). */
function request(url, { method = 'GET', headers = {}, body = null, timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, timeout: timeoutMs, headers: { 'User-Agent': UA, ...headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) } }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; if (data.length > 5 * 1024 * 1024) req.destroy(new Error('response too large')); });
      res.on('end', () => { let json = null; try { json = JSON.parse(data); } catch { /* not JSON */ } resolve({ status: res.statusCode, json }); });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    if (body) req.write(body);
    req.end();
  });
}

const cookieValue = (cookie, name) => { const m = new RegExp(`(?:^|; )${name}=([^;]*)`).exec(cookie); return m ? m[1] : ''; };

// The headers Instagram's own website sends with its API calls.
function apiHeaders(cookie, referer) {
  return {
    Accept: '*/*', Origin: 'https://www.instagram.com', Referer: referer || 'https://www.instagram.com/',
    'X-IG-App-ID': APP_ID, 'X-ASBD-ID': '198387', 'X-IG-WWW-Claim': '0', 'X-Requested-With': 'XMLHttpRequest',
    ...(cookie ? { Cookie: cookie, 'X-CSRFToken': cookieValue(cookie, 'csrftoken') } : {}),
  };
}

/** Way 1: the logged-in media API (needs a sessionid cookie). */
async function viaMediaApi(code, cookie, url) {
  const id = mediaIdOf(code);
  const { status, json } = await request(`https://www.instagram.com/api/v1/media/${id}/info/`, { headers: apiHeaders(cookie, url) });
  const post = json && json.items && json.items[0];
  if (!post) throw new Error(`media API answered ${status}${json && json.message ? ` (${json.message})` : ''}`);
  const items = (post.carousel_media && post.carousel_media.length ? post.carousel_media : [post]).map(pick).filter(Boolean);
  return { username: post.user && post.user.username, caption: post.caption && post.caption.text, items };
}

/** Way 2: the GraphQL query Instagram's post page uses (works with or without cookies). */
async function viaGraphql(code, cookie, url) {
  const body = new URLSearchParams({
    variables: JSON.stringify({ shortcode: code, fetch_tagged_user_count: null, hoisted_comment_id: null, hoisted_reply_id: null }),
    doc_id: '8845758582119845',
  }).toString();
  const { status, json } = await request('https://www.instagram.com/graphql/query/', {
    method: 'POST', body, headers: { ...apiHeaders(cookie, url), 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  const m = json && json.data && (json.data.xdt_shortcode_media || json.data.shortcode_media);
  if (!m) throw new Error(`GraphQL answered ${status}${json && json.message ? ` (${json.message})` : ''}`);
  const nodes = m.edge_sidecar_to_children && m.edge_sidecar_to_children.edges && m.edge_sidecar_to_children.edges.length
    ? m.edge_sidecar_to_children.edges.map((e) => e.node) : [m];
  const items = nodes.map((n) => (n.is_video && n.video_url ? { type: 'video', url: n.video_url } : (n.display_url ? { type: 'photo', url: n.display_url } : null))).filter(Boolean);
  const cap = m.edge_media_to_caption && m.edge_media_to_caption.edges && m.edge_media_to_caption.edges[0];
  return { username: m.owner && m.owner.username, caption: cap && cap.node && cap.node.text, items };
}

/** Way 3: the public embed page (no cookies). Gives at least the first photo of a post. */
async function viaEmbedPage(code) {
  const html = await new Promise((resolve, reject) => {
    const req = https.get(`https://www.instagram.com/p/${code}/embed/captioned/`, { timeout: 15000, headers: { 'User-Agent': UA, Accept: 'text/html' } }, (res) => {
      let d = ''; res.setEncoding('utf8');
      res.on('data', (c) => { d += c; if (d.length > 3 * 1024 * 1024) req.destroy(new Error('too large')); });
      res.on('end', () => resolve(d)); res.on('error', reject);
    });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('timeout')));
  });
  const unescape = (u) => u.replace(/&amp;/g, '&').replace(/\\u0026/g, '&').replace(/\\\//g, '/');
  const items = [];
  // The embedded JSON (carousels) has display_url / video_url per item; otherwise use the <img>.
  const re = /"(display_url|video_url)":"(https:[^"]+)"/g;
  let m; const seen = new Set();
  while ((m = re.exec(html)) !== null) { const u = unescape(m[2]); if (!seen.has(u)) { seen.add(u); items.push({ type: m[1] === 'video_url' ? 'video' : 'photo', url: u }); } }
  if (!items.length) {
    const img = /class="EmbeddedMediaImage"[^>]*src="([^"]+)"/.exec(html) || /<img[^>]+class="EmbeddedMediaImage"[^>]*>/.exec(html);
    const src = img && (img[1] || (/src="([^"]+)"/.exec(img[0]) || [])[1]);
    if (src) items.push({ type: 'photo', url: unescape(src) });
  }
  if (!items.length) throw new Error('embed page had no photo');
  const user = /class="UsernameText"[^>]*>([^<]+)</.exec(html);
  // The page may show only the first photo, so a single photo can't be trusted to be the whole post.
  return { username: user ? user[1].trim() : undefined, caption: undefined, items, partial: items.length === 1 };
}

/**
 * Fetches a post's info: { username, caption, items: [{type, url}] }. Tries every cookie file with both
 * ways, then GraphQL without cookies. Throws one error listing what each attempt said.
 */
async function fetchPost(url, cookiesFiles) {
  const code = shortcodeOf(url);
  if (!code || !mediaIdOf(code)) throw new Error('not an Instagram post link');
  const files = Array.isArray(cookiesFiles) ? cookiesFiles : [cookiesFiles].filter(Boolean);
  const errors = [];
  const attempts = [];
  for (const f of files) {
    let cookie = '';
    try { cookie = cookieHeader(f); } catch (err) { errors.push(`${f.split('/').pop()}: ${err.message}`); continue; }
    const name = f.split('/').pop();
    if (/(?:^|; )sessionid=/.test(cookie)) attempts.push([`${name} media API`, () => viaMediaApi(code, cookie, url)]);
    else errors.push(`${name}: no sessionid cookie (found: ${cookie.split('; ').map((c) => c.split('=')[0]).filter(Boolean).join(', ') || 'no instagram.com cookies'})`);
    attempts.push([`${name} GraphQL`, () => viaGraphql(code, cookie, url)]);
  }
  attempts.push(['GraphQL without cookies', () => viaGraphql(code, '', url)]);
  attempts.push(['embed page', () => viaEmbedPage(code)]);
  for (const [label, run] of attempts) {
    try {
      const post = await run();
      if (post.items.length) return post;
      errors.push(`${label}: no photo or video in the answer`);
    } catch (err) { errors.push(`${label}: ${err.message}`); }
  }
  throw new Error(errors.join(' | '));
}

/** Downloads one item to destPath. */
function download(item, destPath, maxBytes) {
  return downloadFile(item.url, destPath, { referer: 'https://www.instagram.com/', maxBytes, timeoutMs: 60000 });
}

module.exports = { fetchPost, download, shortcodeOf, mediaIdOf, cookieHeader, request, _parse: { viaGraphql, viaMediaApi, viaEmbedPage, request } };
