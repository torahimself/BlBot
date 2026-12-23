'use strict';
// Embed maker pictures: saving uploads, sizing / placing them, and turning a column's picture into a bot emoji.
//
// Discord always stretches an embed picture to the full width. To get a small or centred one, the picture is
// drawn on a wide transparent strip, and the strip is what gets sent.
const fs = require('fs');
const crypto = require('crypto');
const R = require('../ui/render.js');
const store = require('./store.js');

const MAX_BYTES = 10 * 1024 * 1024;       // what a bot may upload to a server without boosts
const MAX_SIDE = 1600;
const STRIP = 1000, GAP = 20;
const FRACTION = { small: 0.18, medium: 0.45, full: 1 };

const sha = (x) => crypto.createHash('sha1').update(x).digest('hex').slice(0, 16);
class UserError extends Error {}          // the message is shown to the admin as it is

function canvasOrFail() {
  const c = R.canvas();
  if (!c) throw new UserError('Pictures need the canvas module, which is not installed on the bot\'s server.');
  return c;
}

async function download(att) {
  if (att.size > MAX_BYTES) throw new UserError(`**${att.name}** is over 10 MB. Please use a smaller file.`);
  const res = await fetch(att.url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new UserError(`I could not download **${att.name}** from Discord. Please try again.`);
  return Buffer.from(await res.arrayBuffer());
}

async function decode(buf, name) {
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

/** Saves one uploaded picture and returns its file name. GIFs are kept as they are so they stay animated. */
async function saveUpload(att) {
  const buf = await download(att);
  const img = await decode(buf, att.name);
  store.load();
  let out = buf, ext = 'gif';
  if (!isGif(buf)) {
    const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
    const cv = canvasOrFail().createCanvas(w, h);
    cv.getContext('2d').drawImage(img, 0, 0, w, h);
    out = await cv.encode('webp', 92);
    ext = 'webp';
  }
  const name = `${sha(out)}.${ext}`;
  fs.writeFileSync(store.filePath(name), out);
  return name;
}

/** The file to send for a picture block: the upload itself, or a strip with the pictures sized and placed on it. */
async function layout(files, size = 'full', align = 'center') {
  if (files.length === 1 && size === 'full') return files[0];
  const name = `${sha(JSON.stringify([files, size, align]))}.webp`;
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
  const cv = c.createCanvas(STRIP, H);
  const g = cv.getContext('2d');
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
  const S = 128, k = Math.min(S / img.width, S / img.height);
  const cv = canvasOrFail().createCanvas(S, S);
  cv.getContext('2d').drawImage(img, 0, (S - img.height * k) / 2, img.width * k, img.height * k);   // left-aligned, like the text under it
  const png = await cv.encode('png');
  const name = `em_${sha(png)}`;
  const icons = store.load().icons;
  if (icons[name]) return `<:${name}:${icons[name]}>`;
  const all = await client.application.emojis.fetch();
  const emoji = all.find(e => e.name === name) || await client.application.emojis.create({ attachment: png, name });
  icons[name] = emoji.id;
  store.save();
  return `<:${name}:${emoji.id}>`;
}

/** A plain labelled picture for the Help example, or null without the canvas module. */
function sample(label) {
  if (!R.canvas()) return null;
  const cv = R.canvas().createCanvas(1000, 160), g = cv.getContext('2d');
  g.fillStyle = '#ff8a1f'; g.fillRect(0, 0, 1000, 160);
  g.fillStyle = '#ffffff'; g.font = `bold 64px ${R.FAMILY || 'BLCairo'}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(label, 500, 80);
  return cv.toBuffer('image/png');
}

module.exports = { sample, saveUpload, layout, toIcon, UserError };
