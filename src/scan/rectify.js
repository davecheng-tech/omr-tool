// Perspective-corrects part of a photo into sheet coordinates.
// DOM-free: returns { width, height, data } RGBA, ready for new ImageData().

import { applyH } from './homography.js';

// region: { x, y, w, h } in sheet mm (default: the whole card).
export function rectify(rgba, H, layout, pxPerMm = 8, region = null) {
  const r = region ?? { x: 0, y: 0, w: layout.width, h: layout.height };
  const width = Math.max(1, Math.round(r.w * pxPerMm));
  const height = Math.max(1, Math.round(r.h * pxPerMm));
  const out = new Uint8ClampedArray(width * height * 4);
  const { width: W, height: Ht, data } = rgba;
  for (let y = 0; y < height; y++) {
    const my = r.y + (y + 0.5) / pxPerMm;
    for (let x = 0; x < width; x++) {
      const [u, v] = applyH(H, r.x + (x + 0.5) / pxPerMm, my);
      const o = (y * width + x) * 4;
      out[o + 3] = 255;
      if (!(u >= 0 && v >= 0 && u < W - 1 && v < Ht - 1)) {
        out[o] = out[o + 1] = out[o + 2] = 255;
        continue;
      }
      const x0 = u | 0;
      const y0 = v | 0;
      const fx = u - x0;
      const fy = v - y0;
      const i = (y0 * W + x0) * 4;
      const j = i + W * 4;
      for (let c = 0; c < 3; c++) {
        const top = data[i + c] + (data[i + 4 + c] - data[i + c]) * fx;
        const bot = data[j + c] + (data[j + 4 + c] - data[j + c]) * fx;
        out[o + c] = top + (bot - top) * fy;
      }
    }
  }
  return { width, height, data: out };
}
