// Finds the card's four corner fiducials and returns the homography from
// sheet millimetres to image pixels.
//
// 1. Shrink the photo, adaptive-threshold it, and keep dark blobs whose
//    shape is a (perspective-distorted) square. Filled bubbles are circles
//    and fail the squareness test.
// 2. Try sets of four candidates in every rotation. A set fits when the
//    fiducial sizes predicted by its homography match the measured blob
//    sizes (this also rejects a sheet of the wrong layout) and exactly one
//    corner, the top-left, has a hollow centre.

import { shrink, adaptiveThreshold, components, sample } from './image.js';
import { fitHomography, applyH } from './homography.js';

const WORK_SIZE = 1400; // longest side of the detection image, px
const MAX_CANDIDATES = 200;
const MAX_SIZE_ERR = 0.6; // sum over the 4 corners of |log(measured / predicted area)|
const MIN_FIT = 0.2;      // see bubbleFit()

export function findFiducials(gray, layout) {
  const factor = Math.max(1, Math.floor(Math.max(gray.width, gray.height) / WORK_SIZE));
  const small = shrink(gray, factor);
  const cands = findSquares(small, factor);
  if (cands.length < 4) {
    return { ok: false, reason: 'corner-squares-not-found', candidates: cands };
  }
  const pool = cands.slice(0, MAX_CANDIDATES);
  // Usually the top-left mark shows its hole; if blur filled it, try every
  // blob as the top-left and let the full-resolution hollowness check decide.
  const best = pickFour(pool, pool.filter((c) => c.hollow), layout, gray) ?? pickFour(pool, pool, layout, gray);
  if (!best) return { ok: false, reason: 'corner-squares-not-matched', candidates: cands };

  // Re-centre each fiducial on the full-resolution image, then refit.
  const keys = ['tl', 'tr', 'br', 'bl'];
  const src = keys.map((k) => [layout.fiducials[k].cx, layout.fiducials[k].cy]);
  const dst = keys.map((k, i) => refineCentre(gray, best.H, layout.fiducials[k]) ?? best.pts[i]);
  const H = fitHomography(src, dst) ?? best.H;
  return {
    ok: true,
    H,
    corners: Object.fromEntries(keys.map((k, i) => [k, dst[i]])),
    score: best.score,
    fit: best.fit,
    sizeErr: best.sizeErr,
    candidates: cands,
  };
}

function findSquares(small, factor) {
  const maxDim = Math.max(small.width, small.height);
  const mask = adaptiveThreshold(small, Math.round(maxDim / 40), 0.72);
  const minA = (maxDim / 160) ** 2;
  const maxA = (maxDim / 6) ** 2;
  const w = small.width;
  const out = [];
  components(mask, (px, n) => {
    if (n < minA || n > maxA) return;
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      sx += px[i] % w;
      sy += Math.floor(px[i] / w);
    }
    const cx = sx / n;
    const cy = sy / n;
    const quad = extremeQuad(px, n, w, cx, cy);
    if (!quad) return;
    const area = polyArea(quad);
    if (area < minA * 0.5) return;
    const solidity = n / area;
    if (solidity < 0.7 || solidity > 1.2) return;
    const sides = quad.map((p, i) => Math.hypot(...sub(quad[(i + 1) % 4], p)));
    if (Math.max(...sides) / Math.min(...sides) > 2.5) return;
    const d1 = Math.hypot(...sub(quad[2], quad[0]));
    const d2 = Math.hypot(...sub(quad[3], quad[1]));
    if (Math.max(d1, d2) / Math.min(d1, d2) > 1.6) return;
    // Hollow: the blob's own centre isn't part of it.
    const ci = Math.round(cy) * w + Math.round(cx);
    const hollow = solidity < 0.95 && !mask.data[ci];
    const toFull = ([x, y]) => [(x + 0.5) * factor - 0.5, (y + 0.5) * factor - 0.5];
    out.push({
      cx: toFull([cx, cy])[0],
      cy: toFull([cx, cy])[1],
      area: area * factor * factor,
      solidity,
      hollow,
      quad: quad.map(toFull),
    });
  });
  // Most square-like first: solid squares ~1.0, the ring ~0.84.
  out.sort((a, b) => quality(b) - quality(a));
  return out;
}

function quality(c) {
  return -Math.min(Math.abs(c.solidity - 1), Math.abs(c.solidity - 0.84));
}

// Four extreme points of a blob, in order around it. Works at any rotation.
function extremeQuad(px, n, w, cx, cy) {
  const pt = (i) => [px[i] % w, Math.floor(px[i] / w)];
  let p1 = null;
  let best = -1;
  for (let i = 0; i < n; i++) {
    const [x, y] = pt(i);
    const d = (x - cx) ** 2 + (y - cy) ** 2;
    if (d > best) { best = d; p1 = [x, y]; }
  }
  let p3 = null;
  best = -1;
  for (let i = 0; i < n; i++) {
    const [x, y] = pt(i);
    const d = (x - p1[0]) ** 2 + (y - p1[1]) ** 2;
    if (d > best) { best = d; p3 = [x, y]; }
  }
  const [ax, ay] = sub(p3, p1);
  let p2 = null;
  let p4 = null;
  let hi = 0;
  let lo = 0;
  for (let i = 0; i < n; i++) {
    const [x, y] = pt(i);
    const c = ax * (y - p1[1]) - ay * (x - p1[0]);
    if (c > hi) { hi = c; p2 = [x, y]; }
    if (c < lo) { lo = c; p4 = [x, y]; }
  }
  if (!p2 || !p4) return null;
  // Pixel centres sit half a pixel inside the true outline; push corners out.
  return [p1, p2, p3, p4].map(([x, y]) => {
    const dx = x - cx;
    const dy = y - cy;
    const len = Math.hypot(dx, dy) || 1;
    return [x + (dx / len) * 0.7, y + (dy / len) * 0.7];
  });
}

function pickFour(cands, rings, layout, gray) {
  const F = layout.fiducials;
  const keys = ['tl', 'tr', 'br', 'bl'];
  const src = keys.map((k) => [F[k].cx, F[k].cy]);

  const sets = [];
  const dist = (p, q) => Math.hypot(p.cx - q.cx, p.cy - q.cy);
  const mmDist = (a, b) => Math.hypot(F[a].cx - F[b].cx, F[a].cy - F[b].cy);
  for (const ring of rings) {
    // The hollow mark's size gives a rough scale, which says roughly how far
    // away each other corner must be. Generous bounds allow for perspective.
    const pxPerMm = Math.sqrt(ring.area) / F.tl.size;
    const near = (c, key) => {
      const r = dist(ring, c) / (mmDist('tl', key) * pxPerMm);
      return r > 0.5 && r < 2;
    };
    const others = cands.filter((c) => c !== ring && !c.hollow && c.area < ring.area * 4 && c.area > ring.area / 4);
    const TR = others.filter((c) => near(c, 'tr'));
    const BR = others.filter((c) => near(c, 'br'));
    const BL = others.filter((c) => near(c, 'bl'));
    for (const tr of TR) {
      for (const br of BR) {
        if (br === tr) continue;
        for (const bl of BL) {
          if (bl === tr || bl === br) continue;
          const ordered = [ring, tr, br, bl];
          if (!convexClockwise(ordered)) continue;
          const pts = ordered.map((q) => [q.cx, q.cy]);
          const H = fitHomography(src, pts);
          if (!H) continue;
          let sizeErr = 0;
          for (let i = 0; i < 4 && sizeErr < MAX_SIZE_ERR; i++) {
            const pred = polyArea(squareCorners(F[keys[i]]).map(([x, y]) => applyH(H, x, y)));
            sizeErr += Math.abs(Math.log(ordered[i].area / pred));
          }
          if (sizeErr < MAX_SIZE_ERR) sets.push({ H, pts, sizeErr });
        }
      }
    }
  }
  // Cheap filter first, then the expensive check on the most plausible sets.
  sets.sort((p, q) => p.sizeErr - q.sizeErr);
  let best = null;
  for (const s of sets.slice(0, 24)) {
    const holes = keys.map((k) => hollowness(gray, s.H, F[k], layout.fidHole));
    s.orient = holes[0] - Math.max(holes[1], holes[2], holes[3]);
    if (s.orient < 0.15) continue;
    s.fit = bubbleFit(gray, s.H, layout);
    s.score = s.fit - s.sizeErr * 0.05;
    if (!best || s.score > best.score) best = s;
  }
  // Correct sheets score ~0.4-0.6 on the test photos; a wrong layout ~0.1.
  return best && best.fit > MIN_FIT ? best : null;
}

// Mean contrast of the printed bubble outlines where H says they should be:
// clearly positive for the right corners, near zero for a wrong guess.
function bubbleFit(gray, H, layout) {
  const all = layout.questions.flatMap((q) => q.bubbles);
  const step = Math.max(1, Math.floor(all.length / 60));
  const r = layout.bubbleRadius - 0.15;
  let total = 0;
  let n = 0;
  for (let i = 0; i < all.length; i += step) {
    const b = all[i];
    let best = -Infinity;
    for (const ox of [-0.4, 0, 0.4]) {
      for (const oy of [-0.4, 0, 0.4]) {
        let ring = 0;
        let out = 0;
        for (let t = 0; t < 12; t++) {
          const a = (t / 12) * 2 * Math.PI;
          const c = Math.cos(a);
          const s = Math.sin(a);
          ring += sample(gray, ...applyH(H, b.x + ox + r * c, b.y + oy + r * s));
          out += sample(gray, ...applyH(H, b.x + ox + (r + 0.7) * c, b.y + oy + (r + 0.7) * s));
        }
        const v = (out - ring) / Math.max(out, 1);
        if (v > best) best = v;
      }
    }
    if (Number.isFinite(best)) { total += best; n++; }
  }
  return n ? total / n : 0;
}

function squareCorners(f) {
  return [[f.x, f.y], [f.x + f.size, f.y], [f.x + f.size, f.y + f.size], [f.x, f.y + f.size]];
}

// How much lighter the centre of a fiducial is than its body: ~0.5+ for the
// hollow orientation mark, ~0 for solid ones.
function hollowness(gray, H, f, hole) {
  const centre = [];
  const body = [];
  const step = hole / 4;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      centre.push(sample(gray, ...applyH(H, f.cx + dx * step, f.cy + dy * step)));
    }
  }
  const rb = (hole / 2 + f.size / 2) / 2; // midway through the dark band
  for (let i = 0; i < 8; i++) {
    const t = (i / 8) * 2 * Math.PI;
    body.push(sample(gray, ...applyH(H, f.cx + rb * Math.cos(t), f.cy + rb * Math.sin(t))));
  }
  const c = median(centre);
  const b = median(body);
  if (!Number.isFinite(c) || !Number.isFinite(b)) return -1;
  return (c - b) / Math.max(c, 1);
}

// Centroid of the dark pixels inside the predicted fiducial square.
function refineCentre(gray, H, f) {
  const pad = f.size * 0.18;
  const corners = [
    [f.x - pad, f.y - pad], [f.x + f.size + pad, f.y - pad],
    [f.x + f.size + pad, f.y + f.size + pad], [f.x - pad, f.y + f.size + pad],
  ].map(([x, y]) => applyH(H, x, y));
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const x1 = Math.min(gray.width - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(gray.height - 1, Math.ceil(Math.max(...ys)));
  if (x1 - x0 < 4 || y1 - y0 < 4) return null;
  // Threshold halfway between the dark body and the surrounding paper.
  const vals = [];
  for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) vals.push(gray.data[y * gray.width + x]);
  vals.sort((a, b) => a - b);
  const dark = vals[Math.floor(vals.length * 0.1)];
  const light = vals[Math.floor(vals.length * 0.95)];
  if (light - dark < 30) return null;
  const thr = (dark + light) / 2;
  // The ring's hole is symmetric, so it doesn't bias the centroid.
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!insideQuad(corners, x, y)) continue;
      const v = gray.data[y * gray.width + x];
      if (v < thr) {
        const wgt = (thr - v) / thr;
        sx += x * wgt;
        sy += y * wgt;
        n += wgt;
      }
    }
  }
  return n > 0 ? [sx / n, sy / n] : null;
}

function insideQuad(q, x, y) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i];
    const [bx, by] = q[(i + 1) % 4];
    const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (c !== 0) {
      if (sign === 0) sign = Math.sign(c);
      else if (Math.sign(c) !== sign) return false;
    }
  }
  return true;
}

// True if the 4 candidates, in this order, go clockwise on screen (y down)
// around a convex quadrilateral, i.e. the sheet is not mirrored or twisted.
function convexClockwise(q) {
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    if ((b.cx - a.cx) * (c.cy - b.cy) - (b.cy - a.cy) * (c.cx - b.cx) <= 0) return false;
  }
  return true;
}

function polyArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    s += x1 * y2 - x2 * y1;
  }
  return Math.abs(s) / 2;
}

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1]];
}

function median(a) {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y);
  if (!s.length) return NaN;
  return s[Math.floor(s.length / 2)];
}
