// Planar homographies (3x3, row-major, h[8] = 1).
//
// H maps a point in sheet millimetres to image pixels:
//   [u v w]^T = H [x y 1]^T,  pixel = (u / w, v / w)

export function applyH(h, x, y) {
  const w = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
}

// Exact fit from 4 point pairs, or a least-squares fit from more.
// src/dst are arrays of [x, y]. Returns null when degenerate.
export function fitHomography(src, dst, weights) {
  // Normal equations A^T A h = A^T b for the 8 unknowns.
  const ata = new Float64Array(64);
  const atb = new Float64Array(8);
  // Normalise coordinates for numerical stability.
  const ns = normaliser(src);
  const nd = normaliser(dst);
  for (let i = 0; i < src.length; i++) {
    const wgt = weights ? weights[i] : 1;
    if (!(wgt > 0)) continue;
    const [x, y] = ns.fwd(src[i]);
    const [u, v] = nd.fwd(dst[i]);
    const r1 = [x, y, 1, 0, 0, 0, -u * x, -u * y];
    const r2 = [0, 0, 0, x, y, 1, -v * x, -v * y];
    accumulate(ata, atb, r1, u, wgt);
    accumulate(ata, atb, r2, v, wgt);
  }
  const sol = solve(ata, atb, 8);
  if (!sol) return null;
  const hn = [...sol, 1];
  // Undo normalisation: H = Nd^-1 * Hn * Ns
  return normalise(mul3(mul3(nd.inv, hn), ns.mat));
}

export function invertH(h) {
  const [a, b, c, d, e, f, g, k, i] = h;
  const A = e * i - f * k;
  const B = -(d * i - f * g);
  const C = d * k - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  const inv = [
    A, -(b * i - c * k), b * f - c * e,
    B, a * i - c * g, -(a * f - c * d),
    C, -(a * k - b * g), a * e - b * d,
  ].map((v) => v / det);
  return normalise(inv);
}

function accumulate(ata, atb, r, t, w) {
  for (let i = 0; i < 8; i++) {
    if (r[i] === 0) continue;
    for (let j = 0; j < 8; j++) ata[i * 8 + j] += w * r[i] * r[j];
    atb[i] += w * r[i] * t;
  }
}

function normaliser(pts) {
  let mx = 0;
  let my = 0;
  for (const [x, y] of pts) { mx += x; my += y; }
  mx /= pts.length;
  my /= pts.length;
  let d = 0;
  for (const [x, y] of pts) d += Math.hypot(x - mx, y - my);
  const s = d > 0 ? (Math.SQRT2 * pts.length) / d : 1;
  return {
    fwd: ([x, y]) => [(x - mx) * s, (y - my) * s],
    mat: [s, 0, -s * mx, 0, s, -s * my, 0, 0, 1],
    inv: [1 / s, 0, mx, 0, 1 / s, my, 0, 0, 1],
  };
}

function mul3(a, b) {
  const r = new Array(9);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    }
  }
  return r;
}

function normalise(h) {
  const s = h[8];
  return h.map((v) => v / s);
}

// Gaussian elimination with partial pivoting. m is n*n row-major.
function solve(m, b, n) {
  const a = Float64Array.from(m);
  const x = Float64Array.from(b);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r * n + c]) > Math.abs(a[p * n + c])) p = r;
    if (Math.abs(a[p * n + c]) < 1e-12) return null;
    if (p !== c) {
      for (let k = 0; k < n; k++) [a[c * n + k], a[p * n + k]] = [a[p * n + k], a[c * n + k]];
      [x[c], x[p]] = [x[p], x[c]];
    }
    for (let r = c + 1; r < n; r++) {
      const f = a[r * n + c] / a[c * n + c];
      if (f === 0) continue;
      for (let k = c; k < n; k++) a[r * n + k] -= f * a[c * n + k];
      x[r] -= f * x[c];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = x[r];
    for (let k = r + 1; k < n; k++) s -= a[r * n + k] * x[k];
    x[r] = s / a[r * n + r];
  }
  return Array.from(x);
}
