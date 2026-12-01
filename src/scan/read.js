// Reads bubble darkness given the sheet-to-image homography.
//
// Each bubble is re-centred on its printed outline (absorbs paper curl and
// small fiducial errors), then measured as darkness relative to the paper
// immediately around it, so shadows and uneven light cancel out.

import { applyH } from './homography.js';
import { sample } from './image.js';

const SEARCH = 1.2;   // mm, max shift when re-centring a bubble
const STEP = 0.2;     // mm
const SMOOTH_R = 16;  // mm, neighbourhood for smoothing the shifts

export function measureBubbles(gray, H, layout) {
  const r = layout.bubbleRadius;
  const items = [];
  layout.questions.forEach((q, qi) => q.bubbles.forEach((b, bi) => items.push({ kind: 'q', qi, bi, x: b.x, y: b.y })));
  layout.versionBubbles.forEach((b, bi) => items.push({ kind: 'v', qi: -1, bi, x: b.x, y: b.y }));

  const pattern = makePattern(r);

  // 1. Best local shift for each bubble.
  for (const it of items) {
    let best = -Infinity;
    let bx = 0;
    let by = 0;
    for (let oy = -SEARCH; oy <= SEARCH + 1e-9; oy += STEP) {
      for (let ox = -SEARCH; ox <= SEARCH + 1e-9; ox += STEP) {
        const s = edgeScore(gray, H, it.x + ox, it.y + oy, pattern);
        if (s > best) { best = s; bx = ox; by = oy; }
      }
    }
    it.edge = best;
    it.ox = bx;
    it.oy = by;
  }

  // 2. Smooth the shifts: paper curl bends things gradually, while a
  //    scribbled bubble can pull its own estimate off-centre.
  for (const it of items) {
    const near = items.filter((o) => Math.hypot(o.x - it.x, o.y - it.y) <= SMOOTH_R);
    it.sx = median(near.map((o) => o.ox));
    it.sy = median(near.map((o) => o.oy));
  }

  // 3. Darkness inside each bubble, relative to the paper around it.
  for (const it of items) {
    const cx = it.x + it.sx;
    const cy = it.y + it.sy;
    const inner = pattern.inner.map(([dx, dy]) => sample(gray, ...applyH(H, cx + dx, cy + dy)));
    const outer = pattern.paper.map(([dx, dy]) => sample(gray, ...applyH(H, cx + dx, cy + dy)));
    const white = percentile(outer, 0.8);
    const vals = inner.filter(Number.isFinite);
    const mean = vals.reduce((s, v) => s + v, 0) / (vals.length || 1);
    it.white = white;
    it.dark = vals.length ? Math.max(0, 1 - mean / white) : NaN;
    it.cover = vals.length ? vals.filter((v) => v < white * 0.6).length / vals.length : NaN;
    it.cx = cx;
    it.cy = cy;
  }

  const questions = layout.questions.map((q) => ({ n: q.n, bubbles: [] }));
  const version = [];
  for (const it of items) {
    const rec = {
      choice: it.kind === 'q' ? layout.questions[it.qi].bubbles[it.bi].choice : layout.versionBubbles[it.bi].choice,
      dark: it.dark,
      cover: it.cover,
      white: it.white,
      shift: [it.sx, it.sy],
      mm: [it.cx, it.cy],
      at: applyH(H, it.cx, it.cy),
    };
    if (it.kind === 'q') questions[it.qi].bubbles.push(rec);
    else version.push(rec);
  }
  return { questions, version };
}

function makePattern(r) {
  const ring = [];
  const outside = [];
  const N = 20;
  for (let i = 0; i < N; i++) {
    const t = (i / N) * 2 * Math.PI;
    ring.push([(r - 0.15) * Math.cos(t), (r - 0.15) * Math.sin(t)]);
    outside.push([(r + 0.5) * Math.cos(t), (r + 0.5) * Math.sin(t)]);
  }
  const inner = [];
  const ri = r * 0.68;
  for (let y = -ri; y <= ri + 1e-9; y += 0.3) {
    for (let x = -ri; x <= ri + 1e-9; x += 0.3) {
      if (x * x + y * y <= ri * ri) inner.push([x, y]);
    }
  }
  const paper = [];
  for (const rr of [r + 0.5, r + 0.8]) {
    for (let i = 0; i < 24; i++) {
      const t = (i / 24) * 2 * Math.PI;
      paper.push([rr * Math.cos(t), rr * Math.sin(t)]);
    }
  }
  return { ring, outside, inner, paper };
}

// High when a dark circle of the bubble's radius sits on lighter paper.
function edgeScore(gray, H, cx, cy, p) {
  let a = 0;
  let b = 0;
  for (let i = 0; i < p.ring.length; i++) {
    a += sample(gray, ...applyH(H, cx + p.ring[i][0], cy + p.ring[i][1]));
    b += sample(gray, ...applyH(H, cx + p.outside[i][0], cy + p.outside[i][1]));
  }
  const s = (b - a) / p.ring.length;
  return Number.isFinite(s) ? s : -Infinity;
}

function median(a) {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function percentile(a, p) {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y);
  if (!s.length) return NaN;
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}
