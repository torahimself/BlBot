'use strict';

// YouTube Shorts through Apify (https://apify.com/marielise.dev/youtube-video-downloader), for when YouTube refuses the
// bot's own server ("Sign in to confirm you're not a bot"). Used when APIFY_TOKEN is set in .env. No YouTube login needed.

const net = require('./net.js');

// timeoutS: how long one run may take. maxUsd: safety cap for one link.
const YOUTUBE = { actor: 'marielise.dev~youtube-video-downloader', timeoutS: 120, maxUsd: 0.07 };   // $0.02 per started minute at 720p, and Shorts are 3 minutes at most

const token = () => (process.env.APIFY_TOKEN || '').trim();
const enabled = () => !!token();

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
  const { status, json } = await net.request(`https://api.apify.com/v2/actors/${actor}/run-sync-get-dataset-items?timeout=${timeoutS}&maxTotalChargeUsd=${maxUsd}`, {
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

module.exports = { enabled, fetchShort };
