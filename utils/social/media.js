'use strict';

// ffmpeg helpers: probing, shrinking a video to fit Discord's upload limit,
// turning a TikTok photo slideshow into a sliding video, and silent clip → GIF.
//
// ffmpeg is looked up in this order:  FFMPEG_PATH env → the optional
// "ffmpeg-static" npm package → "ffmpeg" on the PATH. When none works every
// function here reports "unavailable" and callers fall back gracefully
// (photos are posted as a gallery, videos are posted as-is or as a link).

const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { execFile } = require('child_process');

function candidates() {
  const list = [];
  if (process.env.FFMPEG_PATH) list.push(process.env.FFMPEG_PATH);
  try { const p = require('ffmpeg-static'); if (p) list.push(p); } catch { /* optional */ }
  list.push('ffmpeg');
  return list;
}

let ffmpegBin;          // undefined = not checked yet, null = unavailable
let checking = null;

function run(bin, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024 * 20 }, (err, stdout, stderr) => {
      if (err) { err.stderr = String(stderr || ''); return reject(err); }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

async function getFfmpeg() {
  if (ffmpegBin !== undefined) return ffmpegBin;
  if (checking) return checking;
  checking = (async () => {
    for (const bin of candidates()) {
      try { await run(bin, ['-hide_banner', '-version'], 8000); ffmpegBin = bin; console.log(`[Media] ffmpeg found (${bin}) — slideshows, GIFs and video shrinking enabled.`); return bin; } catch { /* next */ }
    }
    ffmpegBin = null;
    console.warn('[Media] ffmpeg not found — TikTok slideshows will post as photos, big videos as links. (Optional: npm i ffmpeg-static)');
    return null;
  })();
  return checking;
}

function tmpPath(ext) {
  return path.join(os.tmpdir(), `blbot_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`);
}

function rm(...files) { for (const f of files) { if (f) try { fs.unlinkSync(f); } catch { /* gone */ } } }

// Reads duration / streams from `ffmpeg -i` (works without ffprobe, which
// ffmpeg-static doesn't ship).
async function probe(file) {
  const bin = await getFfmpeg();
  if (!bin) return null;
  let text = '';
  try { await run(bin, ['-hide_banner', '-i', file], 15000); } catch (err) { text = err.stderr || ''; }
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  const duration = d ? (+d[1]) * 3600 + (+d[2]) * 60 + parseFloat(d[3]) : 0;
  return {
    duration,
    hasVideo: /Stream #\S+.*: Video: (?!mjpeg|png)/.test(text),   // cover art isn't "video"
    hasAudio: /Stream #\S+.*: Audio:/.test(text),
  };
}

// Re-encodes a video so it fits under maxBytes. Returns the new file path or null.
async function shrinkToFit(input, maxBytes) {
  const bin = await getFfmpeg();
  if (!bin) return null;
  const info = await probe(input);
  if (!info || !info.duration || !info.hasVideo) return null;

  for (const factor of [0.88, 0.7]) {
    const totalKbps = Math.floor((maxBytes * 8 * factor) / info.duration / 1000);
    const audioKbps = info.hasAudio ? (totalKbps > 600 ? 96 : 64) : 0;
    const videoKbps = totalKbps - audioKbps;
    if (videoKbps < 120) return null; // would look awful: post a link instead
    const height = videoKbps > 1500 ? 720 : videoKbps > 700 ? 540 : 360;
    const out = tmpPath('mp4');
    try {
      await run(bin, [
        '-hide_banner', '-y', '-i', input,
        '-vf', `scale=-2:'min(${height},ih)'`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', `${videoKbps}k`,
        '-maxrate', `${Math.floor(videoKbps * 1.2)}k`, '-bufsize', `${videoKbps * 2}k`,
        ...(audioKbps ? ['-c:a', 'aac', '-b:a', `${audioKbps}k`] : ['-an']),
        '-movflags', '+faststart', '-pix_fmt', 'yuv420p', out,
      ], Math.max(120000, info.duration * 4000));
      if (fs.statSync(out).size <= maxBytes) return out;
      rm(out);
    } catch (err) {
      rm(out);
      console.warn(`[Media] shrink failed: ${String(err.stderr || err.message).split('\n').slice(-2).join(' ').slice(0, 200)}`);
      return null;
    }
  }
  return null;
}

// Builds a vertical video where each photo slides in from the right, with the
// post's sound underneath. images = local file paths, audio = local path or null.
async function slideshowVideo(images, audio, { perSlide = 2.6, transition = 0.45, width = 720, height = 1280 } = {}) {
  const bin = await getFfmpeg();
  if (!bin || !images.length) return null;
  const n = images.length;
  const out = tmpPath('mp4');
  const total = n * perSlide - (n - 1) * transition;

  const args = ['-hide_banner', '-y'];
  for (const img of images) args.push('-loop', '1', '-t', String(perSlide), '-i', img);
  if (audio) args.push('-i', audio);

  const parts = [];
  for (let i = 0; i < n; i++) {
    // Blurred, zoomed copy of the photo as the background, the photo itself on top.
    parts.push(
      `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},boxblur=20:2,eq=brightness=-0.15[bg${i}]`,
      `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease[fg${i}]`,
      `[bg${i}][fg${i}]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=30,format=yuv420p[v${i}]`,
    );
  }
  let last = 'v0';
  for (let i = 1; i < n; i++) {
    const offset = (i * (perSlide - transition)).toFixed(3);
    const label = i === n - 1 ? 'vout' : `x${i}`;
    parts.push(`[${last}][v${i}]xfade=transition=slideleft:duration=${transition}:offset=${offset}[${label}]`);
    last = label;
  }
  if (n === 1) parts.push('[v0]null[vout]');

  args.push('-filter_complex', parts.join(';'), '-map', '[vout]');
  if (audio) args.push('-map', `${n}:a:0`, '-c:a', 'aac', '-b:a', '128k', '-af', `afade=t=out:st=${Math.max(0, total - 1).toFixed(2)}:d=1`);
  args.push('-t', total.toFixed(3), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out);

  try {
    await run(bin, args, Math.max(180000, n * 20000));
    return out;
  } catch (err) {
    rm(out);
    console.warn(`[Media] slideshow failed: ${String(err.stderr || err.message).split('\n').slice(-3).join(' ').slice(0, 300)}`);
    return null;
  }
}

// Silent mp4 → looping GIF (palette method). Returns a path or null.
async function toGif(input, { fps = 15, width = 480 } = {}) {
  const bin = await getFfmpeg();
  if (!bin) return null;
  const palette = tmpPath('png');
  const out = tmpPath('gif');
  try {
    await run(bin, ['-hide_banner', '-y', '-i', input, '-vf', `fps=${fps},scale='min(${width},iw)':-1:flags=lanczos,palettegen`, palette], 60000);
    await run(bin, ['-hide_banner', '-y', '-i', input, '-i', palette, '-filter_complex',
      `fps=${fps},scale='min(${width},iw)':-1:flags=lanczos[x];[x][1:v]paletteuse`, out], 90000);
    return out;
  } catch (err) {
    rm(out);
    console.warn(`[Media] GIF conversion failed: ${String(err.stderr || err.message).split('\n').pop().slice(0, 200)}`);
    return null;
  } finally {
    rm(palette);
  }
}

// Discord upload limit for a server: 10 MB normally, 50 MB at boost level 2,
// 100 MB at level 3. UPLOAD_LIMIT_MB in .env overrides it.
function uploadLimit(guild) {
  const env = Number(process.env.UPLOAD_LIMIT_MB);
  if (env > 0) return Math.floor(env * 1024 * 1024);
  const tier = guild?.premiumTier ?? 0;
  const mb = tier >= 3 ? 100 : tier === 2 ? 50 : 10;
  return mb * 1024 * 1024;
}

module.exports = { uploadLimit, getFfmpeg, probe, shrinkToFit, slideshowVideo, toGif, tmpPath, rm, run };
