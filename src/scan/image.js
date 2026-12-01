// Minimal greyscale image helpers. No DOM, so this also runs in a worker.
// A Gray is { width, height, data: Uint8Array } with one byte per pixel.

export function toGray(rgba) {
  const { width, height, data } = rgba;
  const out = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    // Rec. 601 luma, integer approximation.
    out[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  }
  return { width, height, data: out };
}

// Box-filter shrink by an integer factor.
export function shrink(gray, factor) {
  if (factor <= 1) return gray;
  const w = Math.floor(gray.width / factor);
  const h = Math.floor(gray.height / factor);
  const out = new Uint8Array(w * h);
  const src = gray.data;
  const W = gray.width;
  const n = factor * factor;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let dy = 0; dy < factor; dy++) {
        let i = (y * factor + dy) * W + x * factor;
        for (let dx = 0; dx < factor; dx++) s += src[i++];
      }
      out[y * w + x] = s / n;
    }
  }
  return { width: w, height: h, data: out };
}

// Pixels noticeably darker than their neighbourhood mean become 1.
export function adaptiveThreshold(gray, radius, ratio) {
  const { width: w, height: h, data } = gray;
  const ii = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += data[y * w + x];
      ii[(y + 1) * (w + 1) + x + 1] = ii[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h, y + radius + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w, x + radius + 1);
      const sum = ii[y1 * (w + 1) + x1] - ii[y0 * (w + 1) + x1] - ii[y1 * (w + 1) + x0] + ii[y0 * (w + 1) + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      out[y * w + x] = data[y * w + x] < mean * ratio ? 1 : 0;
    }
  }
  return { width: w, height: h, data: out };
}

// Bilinear sample; out-of-range reads return NaN.
export function sample(gray, x, y) {
  const { width: w, height: h, data } = gray;
  if (!(x >= 0 && y >= 0 && x <= w - 1 && y <= h - 1)) return NaN;
  const x0 = Math.min(Math.floor(x), w - 2);
  const y0 = Math.min(Math.floor(y), h - 2);
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * w + x0;
  const top = data[i] + (data[i + 1] - data[i]) * fx;
  const bot = data[i + w] + (data[i + w + 1] - data[i + w]) * fx;
  return top + (bot - top) * fy;
}

// Connected components (8-connected) of a binary mask. Calls visit(pixels, n)
// for each component, where pixels is a reused Int32Array of flat indices.
export function components(mask, visit) {
  const { width: w, height: h } = mask;
  const m = Uint8Array.from(mask.data);
  const stack = new Int32Array(w * h);
  for (let start = 0; start < m.length; start++) {
    if (!m[start]) continue;
    let n = 0;
    let top = 0;
    stack[top++] = start;
    m[start] = 0;
    // Pixels are pushed once, so the popped order fills `stack` from the front.
    const pixels = stack;
    let read = 0;
    while (read < top) {
      const p = pixels[read++];
      n++;
      const x = p % w;
      const y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (m[q]) {
            m[q] = 0;
            stack[top++] = q;
          }
        }
      }
    }
    visit(pixels, n);
  }
}
