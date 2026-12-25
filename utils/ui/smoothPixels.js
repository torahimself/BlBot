'use strict';
// Enlarges a pixel-art sprite with smooth edges instead of blocks (the xBR idea: find the direction of each edge from the
// neighbouring pixels and blend along it). The icons are only 32-34 px wide, so drawing them at any other size with
// plain scaling makes them look rough or blurry next to the sharp text.
//   enlarge(rgba, size, passes) → { data: Uint8ClampedArray (RGBA), size }   each pass doubles the size

const EQ = 15;                                   // colours closer than this count as the same

function twice(src, n) {                         // src: premultiplied RGBA floats
  const N = n * 2, out = new Float32Array(N * N * 4);
  const yuv = new Float32Array(n * n * 4);
  for (let i = 0; i < n * n * 4; i += 4) {
    const r = src[i], g = src[i + 1], b = src[i + 2], y = 0.299 * r + 0.587 * g + 0.114 * b;
    yuv[i] = y; yuv[i + 1] = (b - y) * 0.564; yuv[i + 2] = (r - y) * 0.713; yuv[i + 3] = src[i + 3];
  }
  const clamp = (v) => (v < 0 ? 0 : v >= n ? n - 1 : v);
  const d = (a, b) => Math.abs(yuv[a] - yuv[b]) + 0.3 * (Math.abs(yuv[a + 1] - yuv[b + 1]) + Math.abs(yuv[a + 2] - yuv[b + 2])) + Math.abs(yuv[a + 3] - yuv[b + 3]);
  const eq = (a, b) => d(a, b) < EQ;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const E = (y * n + x) * 4;
    for (let k = 0; k < 4; k++) { const o = ((y * 2 + (k >> 1)) * N + x * 2 + (k & 1)) * 4; for (let c = 0; c < 4; c++) out[o + c] = src[E + c]; }
    // The same rule for each corner, with the neighbourhood turned a quarter each time.
    for (let t = 0, ux = 1, uy = 0; t < 4; t++, [ux, uy] = [-uy, ux]) {
      const at = (a, b) => (clamp(y + a * uy + b * ux) * n + clamp(x + a * ux - b * uy)) * 4;   // a: «right», b: «down»
      const F = at(1, 0), H = at(0, 1);
      if (eq(E, F) || eq(E, H)) continue;
      const B = at(0, -1), D = at(-1, 0), C = at(1, -1), G = at(-1, 1), I = at(1, 1);
      const F4 = at(2, 0), H5 = at(0, 2), I4 = at(2, 1), I5 = at(1, 2);
      const e = d(E, C) + d(E, G) + d(I, H5) + d(I, F4) + 4 * d(H, F);
      const i = d(H, D) + d(H, I5) + d(F, I4) + d(F, B) + 4 * d(E, I);
      if (e > i) continue;
      const px = d(E, F) <= d(E, H) ? F : H;
      const blend = (cx, cy, w) => {              // corner (cx, cy) in the turned frame, −1 or 1 each
        const rx = cx * ux - cy * uy, ry = cx * uy + cy * ux;
        const o = ((y * 2 + (ry > 0 ? 1 : 0)) * N + x * 2 + (rx > 0 ? 1 : 0)) * 4;
        for (let c = 0; c < 4; c++) out[o + c] += (src[px + c] - out[o + c]) * w;
      };
      const edge = e < i && ((!eq(F, B) && !eq(F, C)) || (!eq(H, D) && !eq(H, G))
        || (eq(E, I) && ((!eq(F, F4) && !eq(F, I4)) || (!eq(H, H5) && !eq(H, I5)))) || eq(E, G) || eq(E, C));
      if (!edge) { blend(1, 1, 0.5); continue; }
      const ke = d(F, G), ki = d(H, C);
      const left = 2 * ke <= ki && !eq(E, G) && !eq(D, G), up = ke >= 2 * ki && !eq(E, C) && !eq(B, C);
      if (left && up) { blend(1, 1, 0.875); blend(-1, 1, 0.25); blend(1, -1, 0.25); }
      else if (left) { blend(1, 1, 0.75); blend(-1, 1, 0.25); }
      else if (up) { blend(1, 1, 0.75); blend(1, -1, 0.25); }
      else blend(1, 1, 0.5);
    }
  }
  return out;
}

function enlarge(rgba, size, passes = 3) {
  let p = new Float32Array(size * size * 4), n = size;
  for (let i = 0; i < p.length; i += 4) { const a = rgba[i + 3] / 255; p[i] = rgba[i] * a; p[i + 1] = rgba[i + 1] * a; p[i + 2] = rgba[i + 2] * a; p[i + 3] = rgba[i + 3]; }
  for (let k = 0; k < passes; k++) { p = twice(p, n); n *= 2; }
  const data = new Uint8ClampedArray(p.length);
  for (let i = 0; i < p.length; i += 4) { const a = p[i + 3] / 255; if (!a) continue; data[i] = p[i] / a; data[i + 1] = p[i + 1] / a; data[i + 2] = p[i + 2] / a; data[i + 3] = p[i + 3]; }
  return { data, size: n };
}

module.exports = { enlarge };
