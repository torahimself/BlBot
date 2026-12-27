'use strict';
// Queue in front of the picture checker (worker.js). One item at a time; the checker process starts when there is
// something to check and stops after a quiet while, which gives its memory back.

const { fork } = require('child_process');
const fs = require('fs');
const path = require('path');
const config = require('../../config.js');
const models = require('./models.js');

const cfg = () => (config.aiMod && config.aiMod.media) || {};
const MB = 1048576;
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

async function start() {
  if (!cfg().enabled) return (status = 'off');
  try { require.resolve('onnxruntime-node'); } catch (_) { console.error('[AiMod] onnxruntime-node is not installed: pictures are NOT checked. Run npm install.'); return (status = 'onnxruntime-node is not installed'); }
  if (freeMemory() < (cfg().minFreeMb || 900)) { console.error(`[AiMod] only ${freeMemory()} MB of memory free, ${cfg().minFreeMb || 900} MB needed: pictures are NOT checked.`); return (status = `not enough memory (${freeMemory()} MB free, ${cfg().minFreeMb || 900} MB needed)`); }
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
  child = fork(path.join(__dirname, 'worker.js'), [], { env: { ...process.env, BOT_TOKEN: '', BL_AI_THREADS: String(cfg().threads || 2) }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const mine = child;
  mine.on('message', (m) => { if (mine === child && current && m.id === current.id) finish(m.error ? null : m.result, m.error); });
  const gone = () => { if (mine !== child) return; child = null; crashes++; if (current) finish(null, 'the checker stopped'); };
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
  if (!/^(on|downloading models)$/.test(status) || queue.length >= (cfg().maxQueue || 300)) { stats.skipped++; return Promise.resolve(null); }
  return new Promise((resolve) => { queue.push({ id: ++seq, item, resolve }); next(); });
}

const info = () => ({ status, waiting: queue.length + (current ? 1 : 0), ffmpeg: !!ffmpeg, ...stats });
module.exports = { start, check, info, freeMemory, stop: stopChild };
