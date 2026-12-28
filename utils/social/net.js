'use strict';

// Small HTTP helpers shared by the link embedder and the Twitter tracker.
// Plain https/http (no extra dependencies), redirects followed, sizes capped,
// and every failure path closes/removes partial files.

const https = require('https');
const http  = require('http');
const fs    = require('fs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const MAX_REDIRECTS = 6;

function libFor(url) { return url.startsWith('https:') ? https : http; }
function absolute(location, base) { try { return new URL(location, base).toString(); } catch { return null; } }

// GET → parsed JSON (or null when the body isn't JSON). Rejects on network errors.
function fetchJson(url, { headers = {}, timeoutMs = 15000, redirects = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const req = libFor(url).get(url, {
      timeout: timeoutMs,
      headers: { 'User-Agent': UA, Accept: 'application/json, */*', ...headers },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = absolute(res.headers.location, url);
        if (!next || redirects >= MAX_REDIRECTS) return reject(new Error('too many redirects'));
        return fetchJson(next, { headers, timeoutMs, redirects: redirects + 1 }).then(resolve, reject);
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; if (data.length > 5 * 1024 * 1024) req.destroy(new Error('response too large')); });
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve(null); } });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}

// Follows redirects without downloading the body and returns the final URL
// (used for vm.tiktok.com / vt.tiktok.com short links).
function resolveUrl(url, { timeoutMs = 10000, redirects = 0 } = {}) {
  return new Promise((resolve) => {
    const req = libFor(url).get(url, { timeout: timeoutMs, headers: { 'User-Agent': UA } }, (res) => {
      res.resume();
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < MAX_REDIRECTS) {
        const next = absolute(res.headers.location, url);
        if (next) return resolveUrl(next, { timeoutMs, redirects: redirects + 1 }).then(resolve);
      }
      resolve(url);
    });
    req.on('error', () => resolve(url));
    req.on('timeout', () => { req.destroy(); resolve(url); });
  });
}

// Downloads to disk. Rejects with err.code === 'TOO_LARGE' once maxBytes is passed.
function downloadFile(url, destPath, { referer, maxBytes = Infinity, timeoutMs = 90000, redirects = 0 } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => {
      if (settled) return; settled = true;
      file.destroy();
      fs.unlink(destPath, () => reject(err));
    };
    const file = fs.createWriteStream(destPath);
    file.on('error', fail);

    const headers = { 'User-Agent': UA };
    if (referer) headers.Referer = referer;
    const req = libFor(url).get(url, { timeout: timeoutMs, headers }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = absolute(res.headers.location, url);
        if (!next || redirects >= MAX_REDIRECTS) return fail(new Error('too many redirects'));
        settled = true;
        file.destroy();
        return downloadFile(next, destPath, { referer, maxBytes, timeoutMs, redirects: redirects + 1 }).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return fail(new Error(`HTTP ${res.statusCode}`)); }
      const declared = Number(res.headers['content-length'] || 0);
      if (declared && declared > maxBytes) { res.destroy(); return fail(Object.assign(new Error('TOO_LARGE'), { code: 'TOO_LARGE', size: declared })); }
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) { res.destroy(); fail(Object.assign(new Error('TOO_LARGE'), { code: 'TOO_LARGE', size: total })); }
      });
      res.on('error', fail);
      res.pipe(file);
      file.on('finish', () => { if (settled) return; settled = true; file.close(() => resolve(total)); });
    });
    req.on('error', fail);
    req.on('timeout', () => req.destroy(new Error('download timeout')));
  });
}

/** One HTTPS request with any method and body → { status, json } (json is null when the answer isn't JSON, e.g. a login page). */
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

module.exports = { UA, fetchJson, request, resolveUrl, downloadFile };
