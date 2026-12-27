'use strict';
// Queue in front of the picture checker (worker.js). One item at a time; the checker process starts when there is
// something to check and stops after a quiet while, which gives its memory back.

const { fork, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const config = require('../../config.js');
const models = require('./models.js');

const cfg = () => (config.aiMod && config.aiMod.media) || {};
const MB = 1048576;
let lowMemory = false, retry = null;
let status = 'off', child = null, idle = null, queue = [], current = null, seq = 0, ffmpeg = null, crashes = 0;
const seen = new Map();                 // address without its expiring part → result (memory only)
const stats = { checked: 0, failed: 0, skipped: 0, last: 0 };

/** Memory this server may still use, in MB (host's container limit when there is one). */
function freeMemory() {
  const num = (f) => { try { const n = Number(fs.readFileSync(f, 'utf8').trim()); return n > 0 && n < 2 ** 50 ? n : null; } catch (_) { return null; } };
  const os = require('os');
  const limit = Number(process.env.SERVER_MEMORY) * MB || num('/sys/fs/cgroup/memory.max') || num('/sys/fs/cgroup/memory/memory.limit_in_bytes');
  const used = num('/sys/fs/cgroup/memory.current') || num('/sys/fs/cgroup/memory/memory.usage_in_bytes') || process.memoryUsage().rss;
  // Files the system keeps in memory count as "used" there but are given back when needed.
  let cached = 0; try { cached = Number((/^(?:inactive_file|total_inactive_file) (\d+)/m.exec(fs.readFileSync(fs.existsSync('/sys/fs/cgroup/memory.stat') ? '/sys/fs/cgroup/memory.stat' : '/sys/fs/cgroup/memory/memory.stat', 'utf8')) || [])[1]) || 0; } catch (_) {}
  const free = limit ? Math.min(limit - used + cached, os.freemem() + cached) : os.freemem();
  return Math.round(free / MB);
}

// npm skips an optional package quietly when it fails, and only a changed package.json makes the start command install
// again, so the bot checks for itself.
const ROOT = path.join(__dirname, '../..');
const installed = () => fs.existsSync(path.join(ROOT, 'node_modules/onnxruntime-node/package.json'));
/** Runs npm install in the bot's folder. → what went wrong, or ''. */
function install() {
  return new Promise((resolve) => {
    const { BOT_TOKEN, ...env } = process.env;
    execFile('npm', ['install', '--no-audit', '--no-fund', '--include=optional'], { cwd: ROOT, timeout: 10 * 60000, maxBuffer: 20 * MB, env: { ...env, ONNXRUNTIME_NODE_INSTALL: 'skip' } },
      (err, out, errOut) => resolve(err ? (String(errOut || '').split('\n').filter((l) => /npm (error|ERR!)/.test(l)).slice(0, 8).join(' | ') || err.message) : ''));
  });
}

async function start() {
  if (!cfg().enabled) return (status = 'off');
  if (!installed()) {
    status = 'installing onnxruntime-node';
    console.log('[AiMod] onnxruntime-node is missing, installing it now (about 300 MB, once)…');
    const problem = await install();
    if (!installed()) { console.error(`[AiMod] the install failed, so pictures are NOT checked: ${problem || 'npm did not say why'}`); return (status = 'onnxruntime-node could not be installed (see the console)'); }
    console.log('[AiMod] onnxruntime-node is installed');
  }
  status = 'downloading models';
  try { await models.ensure(); } catch (e) {
    console.error('[AiMod] model download failed, trying again in 30 minutes:', e.message);
    setTimeout(start, 30 * 60 * 1000).unref();
    return (status = 'model download failed, trying again');
  }
  ffmpeg = await require('../social/media.js').getFfmpeg();
  status = 'on';
  console.log(`[AiMod] picture check is on${ffmpeg ? '' : ' (no ffmpeg: only the cover of a video is checked)'}`);
  next();
  return status;
}

function stopChild() { const c = child; child = null; clearTimeout(idle); if (c) c.kill('SIGKILL'); }

function startChild() {
  child = fork(path.join(__dirname, 'worker.js'), [], { env: { ...process.env, BOT_TOKEN: '', BL_AI_THREADS: String(cfg().threads || 2),
    // Gives memory back to the system right after each picture instead of keeping it (half the use, measured).
    MALLOC_ARENA_MAX: '1', MALLOC_TRIM_THRESHOLD_: '131072', MALLOC_MMAP_THRESHOLD_: '131072' }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const mine = child;
  mine.on('message', (m) => { if (mine === child && current && m.id === current.id) finish(m.error ? null : m.result, m.error); });
  const gone = () => { if (mine !== child) return; child = null; crashes++;
    if (!current) return;
    // Stopped halfway (usually to free memory): the file gets one more try.
    if (!current.again && crashes < 5) { const job = current; current = null; clearTimeout(job.timer); job.again = true; queue.unshift(job); setTimeout(next, 3000); } else finish(null, 'the checker stopped');
  };
  mine.on('exit', gone); mine.on('error', gone);
}

function finish(result, error) {
  const job = current; if (!job) return;
  current = null; clearTimeout(job.timer);
  if (result) { crashes = 0; stats.checked++; stats.last = Date.now(); if (seen.size > 5000) seen.clear(); seen.set(key(job.item.url), result); }
  else { stats.failed++; console.warn(`[AiMod] a file could not be checked: ${error}`); }
  job.resolve(result);
  if (crashes >= 5) {
    stopChild(); status = 'stopped after 5 crashes in a row, trying again in an hour'; console.error(`[AiMod] picture check ${status}`);
    for (const j of queue.splice(0)) j.resolve(null);
    setTimeout(() => { crashes = 0; start(); }, 3600000).unref();
    return;
  }
  next();
}

function next() {
  if (current || status !== 'on') return;
  // The checker only starts when there is room for it; until then files wait here.
  if (queue.length && !child) {
    const free = freeMemory(), need = cfg().minFreeMb || 500;
    if (free < need) {
      if (!lowMemory) console.warn(`[AiMod] only ${free} MB of memory free, ${need} MB needed: pictures wait until there is more.`);
      lowMemory = true;
      if (!retry) { retry = setTimeout(() => { retry = null; next(); }, 30000); retry.unref(); }
      return;
    }
    if (lowMemory) console.log('[AiMod] enough memory again, checking the waiting pictures');
    lowMemory = false;
  }
  current = queue.shift() || null;
  clearTimeout(idle);
  if (!current) { idle = setTimeout(stopChild, (cfg().idleMinutes || 10) * 60000); idle.unref(); return; }
  if (!child) startChild();
  current.timer = setTimeout(() => { stopChild(); finish(null, 'took too long'); }, cfg().timeoutMs || 180000);
  child.send({ id: current.id, item: current.item, options: { ffmpeg, frames: cfg().videoFrames || 8, limits: cfg().limits || {}, maxImageBytes: 60 * MB } }, (e) => { if (e && current) finish(null, e.message); });
}

const key = (url) => String(url).split('?')[0];

/** Checks one file. → { action, kind, score, frames } or null when it could not be checked. */
function check(item) {
  const hit = seen.get(key(item.url));
  if (hit) return Promise.resolve(hit);
  if (!/^(on|downloading models|installing onnxruntime-node)$/.test(status) || queue.length >= (cfg().maxQueue || 300)) { stats.skipped++; return Promise.resolve(null); }
  return new Promise((resolve) => { queue.push({ id: ++seq, item, resolve }); next(); });
}

const info = () => ({ status: lowMemory ? `waiting for free memory (${freeMemory()} MB free, ${cfg().minFreeMb || 500} MB needed)` : status, waiting: queue.length + (current ? 1 : 0), ffmpeg: !!ffmpeg, ...stats });
module.exports = { start, check, info, freeMemory, stop: stopChild };
