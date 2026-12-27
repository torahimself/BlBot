'use strict';
// Runs in its own process (started by scanner.js), so checking pictures never freezes the bot, and a crash or a full
// memory here never takes the bot down. Media is read from Discord into memory only: nothing is written to disk.

const http = require('http');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { spawn } = require('child_process');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const ort = require('onnxruntime-node');
const models = require('./models.js');
const { animation, webpFrames } = require('./animation.js');
const { decide, needsStyle, needsAge, worst } = require('./decide.js');

const THREADS = Number(process.env.BL_AI_THREADS) || 2;
// Rows of the tagger's selected_tags.csv (v3): the first four are its rating.
const TAGS = { general: 0, sensitive: 1, questionable: 2, explicit: 3, loli: 273, child: 690, aged_down: 576, shota: 1354, baby: 2923, kindergarten_uniform: 3528 };

// If the server ever runs out of memory, the system should stop this process (and its ffmpeg), never the bot.
try { require('fs').writeFileSync('/proc/self/oom_score_adj', '1000'); } catch (_) { /* not Linux */ }

// Only one model is in memory at a time (about 330 MB at most, instead of 600). Loading one again takes a fraction of a second.
let loaded = null;                      // { name, session }
async function session(name) {
  if (loaded && loaded.name === name) return loaded.session;
  if (loaded) { const old = loaded; loaded = null; await old.session.release(); }
  const s = await ort.InferenceSession.create(models.file(name), {
    intraOpNumThreads: THREADS, interOpNumThreads: 1, enableCpuMemArena: false, enableMemPattern: false,
    extra: { session: { disable_prepacking: '1', use_device_allocator_for_initializers: '1' } },
  });
  loaded = { name, session: s };
  return s;
}

// ─── Picture → model input ──────────────────────────────────────────────────
function pixels(img, size, square) {
  const c = createCanvas(size, size), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, size, size);
  x.imageSmoothingQuality = 'high';
  if (square) { const k = size / Math.max(img.width, img.height), w = img.width * k, h = img.height * k; x.drawImage(img, (size - w) / 2, (size - h) / 2, w, h); }
  else x.drawImage(img, 0, 0, size, size);
  return x.getImageData(0, 0, size, size).data;
}
async function runModel(name, tensor) {
  const s = await session(name);
  const out = await s.run({ [s.inputNames[0]]: tensor });
  return out[s.outputNames[0]].data;
}
async function tag(img) {
  const n = 448, px = pixels(img, n, true), d = new Float32Array(n * n * 3);
  for (let i = 0, j = 0; i < px.length; i += 4) { d[j++] = px[i + 2]; d[j++] = px[i + 1]; d[j++] = px[i]; }     // BGR, 0-255
  const p = await runModel('tagger', new ort.Tensor('float32', d, [1, n, n, 3]));
  return Object.fromEntries(Object.entries(TAGS).map(([k, i]) => [k, p[i]]));
}
/** RGB from -1 to 1, one colour after the other */
function rgbInput(img, n) {
  const px = pixels(img, n, false), d = new Float32Array(3 * n * n), a = n * n;
  for (let i = 0, j = 0; i < px.length; i += 4, j++) { d[j] = px[i] / 127.5 - 1; d[a + j] = px[i + 1] / 127.5 - 1; d[2 * a + j] = px[i + 2] / 127.5 - 1; }
  return new ort.Tensor('float32', d, [1, 3, n, n]);
}
const softmax = (x) => { const m = Math.max(...x), e = Array.from(x, (q) => Math.exp(q - m)), s = e.reduce((a, b) => a + b, 0); return e.map((q) => q / s); };

async function scorePicture(img, sure) {
  const s = await tag(img), t = rgbInput(img, 224);
  s.nsfw = softmax(await runModel('nsfw', t))[1];
  if (s.nsfw >= 0.5) s.nsfw = Math.min(s.nsfw, softmax(await runModel('nsfw2', rgbInput(img, 384)))[1]);      // both must see it
  if (needsStyle(s, sure)) s.real = (await runModel('style', rgbInput(img, 384)))[1];
  if (needsAge(s)) { const a = softmax(await runModel('age', t)); s.ageKid = a[0] + a[1]; s.ageTeen = a[2]; }
  return s;
}

// ─── Getting the frames ─────────────────────────────────────────────────────
async function getBuffer(url, max) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get('content-length')) > max) { await res.body.cancel(); throw new Error('picture too big'); }
  const parts = []; let size = 0;
  for await (const c of res.body) { size += c.length; if (size > max) throw new Error('picture too big'); parts.push(c); }
  return Buffer.concat(parts);
}

// The bundled ffmpeg is a static build that crashes when it has to look up a host name, so it can't open Discord links
// itself. It asks this small relay on 127.0.0.1 instead, which passes on only the parts it wants. Nothing touches the disk.
const relayed = new Map();              // id → address
let relay = null, relaySeq = 0;
function startRelay() {
  if (relay) return relay;
  relay = new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const url = relayed.get(req.url.slice(1)), stop = new AbortController();
      if (!url) { res.writeHead(404); return res.end(); }
      res.on('close', () => stop.abort());
      try {
        const up = await fetch(url, { headers: req.headers.range ? { Range: req.headers.range } : {}, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(60000)]) });
        const head = {};
        for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) if (up.headers.get(h) && !(h === 'content-length' && up.headers.get('content-encoding'))) head[h] = up.headers.get(h);
        res.writeHead(up.status, head);
        if (!up.body) return res.end();
        await pipeline(Readable.fromWeb(up.body), res);
      } catch (_) { res.destroy(); }     // ffmpeg closed it early, or Discord did
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { server.unref(); resolve(server.address().port); });
  });
  return relay;
}

function ffmpeg(bin, args, { max = 60 * 1024 * 1024, timeoutMs = 45000 } = {}) {
  return new Promise((resolve) => {
    const p = spawn(bin, ['-hide_banner', '-nostdin', '-threads', '1', '-protocol_whitelist', 'http,tcp,pipe', ...args], { stdio: ['ignore', 'pipe', 'pipe'], env: {} });
    const out = []; let size = 0, err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', (c) => { size += c.length; if (size > max) p.kill('SIGKILL'); else out.push(c); });
    p.stderr.on('data', (c) => { if (err.length < 20000) err += c; });
    p.on('error', () => { clearTimeout(timer); resolve({ out: Buffer.alloc(0), err: 'ffmpeg missing' }); });
    p.on('close', (code, signal) => { clearTimeout(timer); if (signal) err += `\nffmpeg stopped (${signal})`; resolve({ out: Buffer.concat(out), err }); });
  });
}

/** Splits ffmpeg's stream of JPEGs into pictures. */
function splitJpegs(buf) {
  const list = []; let from = 0;
  for (;;) {
    const a = buf.indexOf(Buffer.from([0xff, 0xd8, 0xff]), from); if (a < 0) break;
    const b = buf.indexOf(Buffer.from([0xff, 0xd9]), a); if (b < 0) break;
    list.push(buf.subarray(a, b + 2)); from = b + 2;
  }
  return list;
}

let lastProblem = '';
/** Up to `count` pictures spread over a GIF or video, one after the other (so checking can stop early). */
async function* videoFrames(source, bin, count) {
  const id = String(++relaySeq), url = `http://127.0.0.1:${await startRelay()}/${id}`;
  relayed.set(id, source);
  try { yield* framesOf(url, bin, count); } finally { relayed.delete(id); }
}
async function* framesOf(url, bin, count) {
  const scale = "scale='min(640,iw)':-2";
  const jpeg = ['-an', '-sn', '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '4', 'pipe:1'];
  const { err } = await ffmpeg(bin, ['-i', url], { timeoutMs: 20000 });
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
  const len = d ? d[1] * 3600 + d[2] * 60 + Number(d[3]) : 0;
  let got = 0, why = err;
  if (len > 4) {
    for (let i = 0; i < count; i++) {
      const at = (len * (i + 0.5)) / count;
      const f = splitJpegs((await ffmpeg(bin, ['-ss', at.toFixed(2), '-i', url, '-frames:v', '1', '-vf', scale, ...jpeg])).out);
      if (f[0]) { got++; yield f[0]; }
    }
  }
  if (!got) {      // short clips and GIFs: a few frames a second, then an even pick
    const rate = len > 0 ? Math.max(1, Math.min(8, count / len)) : 2;
    const r = await ffmpeg(bin, ['-i', url, '-vf', `fps=${rate.toFixed(2)},${scale}`, '-frames:v', '60', ...jpeg]);
    const all = splitJpegs(r.out); why = r.err || why;
    const step = Math.max(1, all.length / count);
    for (let i = 0; i < all.length && got < count; i += step) { got++; yield all[Math.floor(i)]; }
  }
  if (!got) lastProblem = String(why).trim().split('\n').pop().replace(/https?:\S+/g, '[link]').slice(0, 150);
}

async function checkItem(item, o) {
  let result = null, frames = 0, sexual = 0;
  const look = async (buf) => { const img = await loadImage(buf); frames++; const scores = await scorePicture(img, o.sure); sexual = Math.max(sexual, scores.questionable + scores.explicit, scores.nsfw); result = worst(result, { ...decide(scores, o.sure), scores }); };
  const lookAll = async (list) => { for await (const f of list) { await look(f); if (result.action === 'delete') break; } };
  const moving = item.kind === 'video'; lastProblem = '';
  if (moving) { if (o.ffmpeg) await lookAll(videoFrames(item.url, o.ffmpeg, o.frames)); }
  else {
    try {
      const buf = await getBuffer(item.url, o.maxImageBytes).catch((e) => { if (!item.full) throw e; return getBuffer(item.full, o.maxImageBytes); });
      const how = animation(buf);
      try {
        if (how === 'webp') await lookAll(webpFrames(buf, o.frames));
        else if (how === 'ffmpeg' && o.ffmpeg) await lookAll(videoFrames(item.url, o.ffmpeg, o.frames));
      } catch (_) { /* the first frame then */ }
      if (!frames) await look(buf);
    } catch (e) { if (!item.still) throw e; lastProblem = e.message; }
  }
  // Nothing readable: Discord's own still copy.
  if (!frames && item.still) await look(await getBuffer(item.still, o.maxImageBytes));
  if (!frames) throw new Error(`no picture could be read from this ${item.what || item.kind}${lastProblem ? `: ${lastProblem}` : ''}`);
  return { ...result, sexual, frames };
}

process.on('message', async ({ id, item, options }) => {
  try { process.send({ id, result: await checkItem(item, options) }); } catch (e) { process.send({ id, error: String(e.message || e).replace(/https?:\S+/g, '[link]').slice(0, 200) }); }
});
process.on('disconnect', () => process.exit(0));
if (process.send) process.send({ ready: true });

module.exports = { TAGS, splitJpegs, scorePicture, videoFrames, checkItem };
