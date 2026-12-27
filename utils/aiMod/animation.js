'use strict';
// Pictures that move: finding out that they do, and reading the frames of an animated WebP.

const { createCanvas, loadImage } = require('@napi-rs/canvas');

/** Does a file that calls itself a picture move? 'ffmpeg' (GIF, animated PNG), 'webp' or null */
function animation(buf) {
  if (buf.length < 8) return null;
  if (buf.toString('latin1', 0, 4) === 'GIF8') return 'ffmpeg';
  if (buf.readUInt32BE(0) === 0x89504e47) { const at = buf.indexOf('acTL'), data = buf.indexOf('IDAT'); return at > 0 && at < data ? 'ffmpeg' : null; }
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 16) === 'WEBPVP8X' && buf[20] & 2) return 'webp';
  return null;
}

/** Frames of an animated WebP, which ffmpeg can't read: each one is taken out and put on the picture so far. */
async function* webpFrames(buf, count) {
  const u24 = (at) => buf.readUIntLE(at, 3), chunks = [];
  for (let at = 12; at + 8 <= buf.length;) { const size = buf.readUInt32LE(at + 4); if (buf.toString('latin1', at, at + 4) === 'ANMF') chunks.push([at + 8, Math.min(buf.length, at + 8 + size)]); at += 8 + size + (size & 1); }
  const width = u24(24) + 1, height = u24(27) + 1, scale = Math.min(1, 640 / Math.max(width, height));
  const canvas = createCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))), x = canvas.getContext('2d');
  x.scale(scale, scale); x.fillStyle = '#fff'; x.fillRect(0, 0, width, height);
  const total = Math.min(chunks.length, 300), wanted = new Set(Array.from({ length: Math.min(count, total) }, (_, i) => Math.floor((i * total) / Math.min(count, total))));
  for (let i = 0; i < total; i++) {
    const [from, to] = chunks[i], fx = u24(from) * 2, fy = u24(from + 3) * 2, w = u24(from + 6) + 1, h = u24(from + 9) + 1, flags = buf[from + 15], body = buf.subarray(from + 16, to);
    const head = Buffer.alloc(30); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(22 + body.length, 4); head.write('WEBPVP8X', 8, 'latin1'); head.writeUInt32LE(10, 16);
    head[20] = 0x10; head.writeUIntLE(w - 1, 24, 3); head.writeUIntLE(h - 1, 27, 3);
    const frame = await loadImage(Buffer.concat([head, body]));
    if (flags & 2) { x.fillStyle = '#fff'; x.fillRect(fx, fy, w, h); }        // this frame replaces what was there
    x.drawImage(frame, fx, fy, w, h);
    if (wanted.has(i)) yield canvas.toBuffer('image/jpeg', 90);
    if (flags & 1) { x.fillStyle = '#fff'; x.fillRect(fx, fy, w, h); }        // it is cleared before the next one
  }
}

module.exports = { animation, webpFrames };
