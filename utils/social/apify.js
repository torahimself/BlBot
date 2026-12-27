'use strict';

// Instagram posts through Apify's Instagram scraper (https://apify.com/apify/instagram-scraper), which needs no
// Instagram login. Used when APIFY_TOKEN is set in .env. Public posts only.
// YouTube Shorts too (https://apify.com/marielise.dev/youtube-video-downloader), for when YouTube refuses the bot's own
// server ("Sign in to confirm you're not a bot"). No YouTube login either.

const ig = require('./instagram.js');

// timeoutS: how long one run may take. maxUsd: safety cap for one link.
const INSTAGRAM = { actor: 'apify~instagram-scraper', timeoutS: 90, maxUsd: 0.01 };                 // a post costs $0.0027 on the free plan
const YOUTUBE = { actor: 'marielise.dev~youtube-video-downloader', timeoutS: 120, maxUsd: 0.07 };   // $0.02 per started minute at 720p, and Shorts are 3 minutes at most

const token = () => (process.env.APIFY_TOKEN || '').trim();
const enabled = () => !!token();

function itemOf(node) {
  if (node.videoUrl) return { type: 'video', url: node.videoUrl };
  return node.displayUrl ? { type: 'photo', url: node.displayUrl } : null;
}

/** One scraper result → { username, caption, items: [{type, url}] }, the same shape instagram.js returns. */
function parsePost(result) {
  let items;
  if (result.childPosts && result.childPosts.length) items = result.childPosts.map(itemOf);
  else if (result.images && result.images.length > 1) items = result.images.map((url) => ({ type: 'photo', url }));
  else items = [itemOf(result)];
  items = items.filter(Boolean);
  // A carousel that came back with one item (or none of its children) is missing the rest.
  return { username: result.ownerUsername, caption: result.caption, items, partial: result.type === 'Sidecar' && items.length < 2 };
}

// Errors the owner has to act on carry `kind`: the cookieAlert.js entry to send.
function apiError(status, json) {
  const e = (json && json.error) || {};
  const text = `${e.type || ''} ${e.message || ''}`;
  const err = new Error(`Apify answered ${status}${e.message ? ` (${e.message})` : ''}`);
  if (status === 401) err.kind = 'apify_token';
  else if (/usage|billing|payment/i.test(text) && (status === 402 || status === 403)) err.kind = 'apify_limit';
  return err;
}

/** Runs an Apify actor and returns its result rows, or throws. */
async function run({ actor, timeoutS, maxUsd }, input) {
  const { status, json } = await ig.request(`https://api.apify.com/v2/actors/${actor}/run-sync-get-dataset-items?timeout=${timeoutS}&maxTotalChargeUsd=${maxUsd}`, {
    method: 'POST', body: JSON.stringify(input), timeoutMs: (timeoutS + 15) * 1000,
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json', Accept: 'application/json' },
  });
  if (!Array.isArray(json)) throw apiError(status, json);
  return json;
}

/** Downloads a YouTube Short on Apify's side → { url, uploader, title }, url being the finished mp4. Or throws. */
async function fetchShort(videoId) {
  const [row] = await run(YOUTUBE, { urls: [{ url: `https://www.youtube.com/shorts/${videoId}` }], quality: '720', residentialProxyMode: 'disabled' });
  if (!row || row.status !== 'success' || !row.downloadUrl) throw new Error(`Apify could not download the Short (${(row && (row.error || row.errorCode)) || 'empty answer'})`);
  return { url: row.downloadUrl, uploader: row.uploader, title: row.title };
}

/** Fetches a post's info through Apify, or throws. */
async function fetchPost(url) {
  const code = ig.shortcodeOf(url);
  if (!code) throw new Error('not an Instagram post link');
  const json = await run(INSTAGRAM, { directUrls: [`https://www.instagram.com/p/${code}/`], resultsType: 'posts', resultsLimit: 1 });
  const result = json.find((r) => r && !r.error);
  if (!result) {
    const why = (json[0] && (json[0].errorDescription || json[0].error)) || 'empty answer';
    // Age-restricted posts are only shown to a logged-in adult account, which Apify doesn't have.
    throw Object.assign(new Error(`Apify could not read the post (${why})`), { ageRestricted: /age.restricted/i.test(why) });
  }
  const post = parsePost(result);
  if (!post.items.length) throw new Error('Apify returned no photo or video');
  return post;
}

module.exports = { enabled, fetchPost, fetchShort, _test: { parsePost, apiError } };
