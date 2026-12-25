'use strict';
// Embed maker pictures: saving uploads, sizing / placing them, and turning a column's picture into a bot emoji.
//
// Discord always stretches an embed picture to the full width. To get a small or centred one, the picture is
// drawn on a wide transparent strip, and the strip is what gets sent.
const fs = require('fs');
const crypto = require('crypto');
const R = require('../ui/render.js');
const media = require('../social/media.js');
const store = require('./store.js');

const MB = 1024 * 1024;
const MAX_INPUT = 100 * MB;               // bigger uploads are refused; everything under it is shrunk to fit
const MAX_STILL = 1 * MB, MAX_GIF = 8 * MB;   // what is kept and sent (a bot may upload 10 MB per file)
const MAX_PIXELS = 100e6;                 // a picture is unpacked in memory, 4 bytes per pixel
const MAX_SIDE = 1600;
const STRIP = 1000, GAP = 20;
const SHARP = 2;                          // the strip is drawn with twice as many pixels, so small pictures stay sharp
const FRACTION = { small: 0.18, medium: 0.45, full: 1, original: 1 };
const WIDE = 16 / 9;                      // Discord limits a picture's height, so a squarer one leaves empty space beside it

const sha = (x) => crypto.createHash('sha1').update(x).digest('hex').slice(0, 16);
class UserError extends Error {}          // the message is shown to the admin as it is

function canvasOrFail() {
  const c = R.canvas();
  if (!c) throw new UserError('Pictures need the canvas module, which is not installed on the bot\'s server.');
  return c;
}

async function download(att) {
  if (att.size > MAX_INPUT) throw new UserError(`**${att.name}** is over ${MAX_INPUT / MB} MB, which is too big even to compress.`);
  const res = await fetch(att.url, { signal: AbortSignal.timeout(90000) });
  if (!res.ok) throw new UserError(`I could not download **${att.name}** from Discord. Please try again.`);
  return Buffer.from(await res.arrayBuffer());
}

async function decode(buf, name) {
  if (buf.length > 24 && buf.toString('latin1', 1, 4) === 'PNG' && buf.readUInt32BE(16) * buf.readUInt32BE(20) > MAX_PIXELS) {
    throw new UserError(`**${name}** is ${buf.readUInt32BE(16)} × ${buf.readUInt32BE(20)} pixels, which is too large for me to open.`);
  }
  try {
    const img = await canvasOrFail().loadImage(buf);
    if (!img.width || !img.height) throw new Error('empty picture');
    return img;
  } catch (err) {
    if (err instanceof UserError) throw err;
    throw new UserError(`**${name}** is not a picture I can read. Use PNG, JPG, WEBP or GIF.`);
  }
}

const isGif = (buf) => buf.subarray(0, 4).toString('latin1') === 'GIF8';

/** A still picture as WEBP: at most MAX_SIDE pixels, and lower quality only when it is still too heavy. */
async function shrinkStill(img) {
  let side = MAX_SIDE, out;
  for (const quality of [92, 82, 70, 60]) {
    const k = Math.min(1, side / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
    const cv = canvasOrFail().createCanvas(w, h), g = cv.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, w, h);
    out = await cv.encode('webp', quality);
    if (out.length <= MAX_STILL) break;
    side = Math.round(side * 0.85);
  }
  return out;
}

/** A GIF that fits, still animated: made smaller step by step with ffmpeg. */
async function shrinkGif(buf, name) {
  if (buf.length <= MAX_GIF) return buf;
  const bin = await media.getFfmpeg();
  if (!bin) throw new UserError(`**${name}** is too big, and I can't compress GIFs because ffmpeg is not installed on the bot's server.`);
  const from = media.tmpPath('gif'), to = media.tmpPath('gif');
  try {
    fs.writeFileSync(from, buf);
    for (const [width, fps] of [[640, 20], [480, 15], [360, 12], [280, 10], [200, 8]]) {
      const filter = `fps=${fps},scale='min(${width},iw)':-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`;
      await media.run(bin, ['-y', '-loglevel', 'error', '-i', from, '-filter_complex', filter, '-loop', '0', to]);
      if (fs.statSync(to).size <= MAX_GIF) return fs.readFileSync(to);
    }
  } catch (err) {
    console.error('[EmbedMaker] GIF compression failed:', err.stderr || err.message);
    throw new UserError(`I could not compress **${name}**. Please try a shorter GIF.`);
  } finally { media.rm(from, to); }
  throw new UserError(`**${name}** is still too big after compressing. Please try a shorter GIF.`);
}

/** Saves one uploaded picture, compressed when needed, and returns its file name. GIFs stay animated. */
async function saveUpload(att) {
  const buf = await download(att);
  const img = await decode(buf, att.name);
  store.load();
  const gif = isGif(buf);
  const out = gif ? await shrinkGif(buf, att.name) : await shrinkStill(img);
  const name = `${sha(out)}.${gif ? 'gif' : 'webp'}`;
  fs.writeFileSync(store.filePath(name), out);
  return name;
}

/**
 * A square or tall picture made wide enough to fill the embed: the whole picture in the middle, a blurred copy of it
 * on both sides. Wide pictures, GIFs and pictures with see-through parts are sent as they are.
 */
async function fill(file) {
  if (file.endsWith('.gif')) return file;
  const name = `${sha(`fill ${file}`)}.webp`;
  if (fs.existsSync(store.filePath(name))) return name;
  const c = canvasOrFail();
  const img = await decode(fs.readFileSync(store.filePath(file)), 'A saved picture');
  if (img.width / img.height >= WIDE * 0.95) return file;
  const probe = c.createCanvas(32, 32).getContext('2d');
  probe.drawImage(img, 0, 0, 32, 32);
  const px = probe.getImageData(0, 0, 32, 32).data;
  for (let i = 3; i < px.length; i += 4) if (px[i] < 250) return file;

  const H = Math.min(900, Math.max(450, img.height)), W = Math.round(H * WIDE);
  const w4 = Math.round(W / 4), h4 = Math.round(H / 4);                 // the blur is drawn small and stretched
  const back = c.createCanvas(w4, h4), b = back.getContext('2d');
  const cover = (w4 * 1.4) / img.width;                    // drawn past the edges, where a blur fades out
  b.filter = 'blur(10px)';
  b.drawImage(img, (w4 - img.width * cover) / 2, (h4 - img.height * cover) / 2, img.width * cover, img.height * cover);
  b.filter = 'none';
  b.fillStyle = 'rgba(0,0,0,0.35)';
  b.fillRect(0, 0, w4, h4);
  const cv = c.createCanvas(W, H), g = cv.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(back, 0, 0, W, H);
  const w = img.width * (H / img.height);
  g.drawImage(img, (W - w) / 2, 0, w, H);
  fs.writeFileSync(store.filePath(name), await cv.encode('webp', 90));
  return name;
}

/** The file to send for a picture block: the upload itself, or a strip with the pictures sized and placed on it. */
async function layout(files, size = 'full', align = 'center') {
  if (files.length === 1 && size === 'original') return files[0];
  if (files.length === 1 && size === 'full') return fill(files[0]);
  const name = `${sha(JSON.stringify([files, size, align, SHARP]))}.webp`;
  if (fs.existsSync(store.filePath(name))) return name;
  const c = canvasOrFail();
  const imgs = [];
  for (const f of files) imgs.push(await decode(fs.readFileSync(store.filePath(f)), 'A saved picture'));
  const n = imgs.length;
  const cell = Math.min(STRIP * FRACTION[size], (STRIP - GAP * (n - 1)) / n);
  const heights = imgs.map(i => i.height * (cell / i.width));
  const H = Math.max(1, Math.round(Math.max(...heights)));
  const group = cell * n + GAP * (n - 1);
  let x = align === 'left' ? 0 : align === 'right' ? STRIP - group : (STRIP - group) / 2;
  const cv = c.createCanvas(STRIP * SHARP, H * SHARP);
  const g = cv.getContext('2d');
  g.scale(SHARP, SHARP); g.imageSmoothingQuality = 'high';
  imgs.forEach((img, i) => { g.drawImage(img, x, (H - heights[i]) / 2, cell, heights[i]); x += cell + GAP; });
  fs.writeFileSync(store.filePath(name), await cv.encode('webp', 92));
  return name;
}

/**
 * A picture on top of a column. Discord has no picture slot inside a column, only emojis, so the picture is
 * uploaded once as one of the bot's own emojis (these do not use the server's emoji slots).
 */
async function toIcon(client, att) {
  const buf = await download(att);
  const img = await decode(buf, att.name);
  const moving = isGif(buf) || isMovingWebp(buf);
  const name = `${moving ? 'ema' : 'em'}_${sha(buf)}`;
  const icons = store.load().icons;
  const tag = (e) => `<${e.animated ? 'a' : ''}:${name}:${e.id}>`;
  if (icons[name]) return tag(icons[name]);
  const all = await client.application.emojis.fetch();
  let emoji = all.find(e => e.name === name);
  if (!emoji) {
    const attachment = moving ? await movingIcon(buf, att.name) : await stillIcon(img);
    emoji = await client.application.emojis.create({ attachment, name });
  }
  icons[name] = { id: emoji.id, animated: !!emoji.animated };
  store.save();
  return tag(emoji);
}

const ICON = 128, MAX_ICON = 256 * 1024;  // Discord's limits for an emoji
const isMovingWebp = (buf) => buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP' && buf.subarray(0, 64).includes('ANIM');
const dataUri = (type, buf) => `data:image/${type};base64,${buf.toString('base64')}`;

async function stillIcon(img) {
  const k = Math.min(ICON / img.width, ICON / img.height);
  const cv = canvasOrFail().createCanvas(ICON, ICON);
  const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, (ICON - img.height * k) / 2, img.width * k, img.height * k);   // left-aligned, like the text under it
  return cv.encode('png');
}

/** A GIF (or moving WEBP) as an emoji that still moves: sent as it is when small enough, otherwise compressed. */
async function movingIcon(buf, name) {
  if (buf.length <= MAX_ICON) return dataUri(isGif(buf) ? 'gif' : 'webp', buf);
  if (!isGif(buf)) throw new UserError(`**${name}** is a moving WEBP over 256 KB, which I can't compress. Please upload it as a GIF.`);
  const bin = await media.getFfmpeg();
  if (!bin) throw new UserError(`**${name}** is over 256 KB, and I can't compress GIFs because ffmpeg is not installed on the bot's server.`);
  const from = media.tmpPath('gif'), to = media.tmpPath('gif');
  try {
    fs.writeFileSync(from, buf);
    for (const [size, fps, colors] of [[ICON, 20, 128], [ICON, 12, 64], [96, 12, 64], [64, 10, 64], [48, 8, 32], [48, 5, 16]]) {
      const filter = `fps=${fps},scale=${size}:${size}:force_original_aspect_ratio=decrease:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`;
      await media.run(bin, ['-y', '-loglevel', 'error', '-i', from, '-filter_complex', filter, '-loop', '0', to]);
      if (fs.statSync(to).size <= MAX_ICON) return dataUri('gif', fs.readFileSync(to));
    }
  } catch (err) {
    console.error('[EmbedMaker] GIF emote failed:', err.stderr || err.message);
    throw new UserError(`I could not turn **${name}** into a moving emote. Please try another GIF.`);
  } finally { media.rm(from, to); }
  throw new UserError(`**${name}** is too long for a moving emote. Please use a shorter GIF.`);
}

/** An invisible, very flat picture. Discord makes a box with a full-width picture a fixed width, so this lines boxes up. */
async function spacer() {
  const name = 'spacer.png';
  if (!fs.existsSync(store.filePath(name))) fs.writeFileSync(store.filePath(name), await canvasOrFail().createCanvas(STRIP, 8).encode('png'));
  return name;
}

/** A plain labelled picture for the Help example, or null without the canvas module. */
function sample(label) {
  if (!R.canvas()) return null;
  const cv = R.canvas().createCanvas(1000 * SHARP, 160 * SHARP), g = cv.getContext('2d');
  g.scale(SHARP, SHARP);
  g.fillStyle = '#ff8a1f'; g.fillRect(0, 0, 1000, 160);
  g.fillStyle = '#ffffff'; g.font = `bold 64px ${R.FAMILY || 'BLCairo'}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(label, 500, 80);
  return cv.toBuffer('image/png');
}

module.exports = { spacer, sample, saveUpload, layout, toIcon, UserError };
