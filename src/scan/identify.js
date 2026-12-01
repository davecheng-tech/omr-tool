// Identifies a sheet with no settings given: find four corner candidates
// that form a card, read the sheet-ID strip between the bottom two, build the
// layout it describes, and accept only if that layout verifies against the
// photo (fiducial sizes, hollow top-left, bubble outlines in place).
//
// The strip is read through a homography from the four fiducial centres to
// the unit square, so the card's size isn't needed until after decoding.

import { computeLayout } from '../layout.js';
import { cellU, decodeSheetId, ID_CELLS, ID_SPAN } from '../sheet-id.js';
import { fitHomography, applyH } from './homography.js';
import { sample } from './image.js';
import { convexClockwise, sizeCheck, verify, minFitIdentified, MIN_ORIENT_IDENTIFIED } from './fiducials.js';

const UNIT = [[0, 0], [1, 0], [1, 1], [0, 1]];
const MAX_OTHERS = 80; // solid candidates considered as corners
// Hard cap on corner sets read per photo, so a busy page can't stall a scan
// (on simulated sheets the right set came within 112 tries, median 1). Sheets
// without a strip then fall back to the settings given, if any.
const MAX_SETS = 1500;

// Returns { layout, best } or null. `best` is what fiducials.finish() takes.
// `stats` (optional) collects counts for debugging.
//
// Search order keeps this cheap on sheets with no strip (L1, or not a sheet):
// first bottom-corner pairs with strip-like marks between them (one scan
// along a line per pair), then the top corners that complete a card.
export function identifySheet(gray, cands, stats = {}) {
  Object.assign(stats, { pairs: 0, sets: 0, decoded: 0, sized: 0 });
  const solids = cands.filter((c) => !c.hollow).slice(0, MAX_OTHERS);
  const pairs = [];
  for (const bl of solids) {
    for (const br of solids) {
      if (bl === br || br.area > bl.area * 6 || br.area < bl.area / 6) continue;
      const score = stripLikely(gray, bl, br);
      if (score) pairs.push([bl, br, score]);
    }
  }
  // Most strip-like (and most similar-sized) pairs first.
  pairs.sort((p, q) => q[2] - p[2]);
  stats.pairs = pairs.length;
  if (!pairs.length) return null;
  const hollow = cands.filter((c) => c.hollow);
  // Usually the top-left mark shows its hole; if blur filled it, try solids.
  return search(gray, cands, pairs, hollow, solids, stats) ?? search(gray, cands, pairs, solids.slice(0, 8), solids, stats);
}

function search(gray, cands, pairs, rings, solids, stats) {
  const tried = new Set();
  const d = (p, q) => Math.hypot(p.cx - q.cx, p.cy - q.cy);
  for (const [bl, br] of pairs) {
    const bx = br.cx - bl.cx;
    const by = br.cy - bl.cy;
    for (const ring of rings) {
      if (stats.sets >= MAX_SETS) return null;
      if (ring === bl || ring === br || ring.area > bl.area * 10 || ring.area < bl.area / 10) continue;
      // Fiducial centres are >= 52 mm apart across and >= 15 mm down
      // (8.7 and 2.5 fiducial widths); allow for tilt.
      const side = Math.sqrt(ring.area);
      if (d(bl, br) < side * 4 || d(ring, bl) < side * 1.8) continue;
      // The left edge runs up from bottom-left, roughly at right angles to
      // the bottom edge (perspective skews it, but not past ~53 degrees), and
      // clockwise order puts it on the correct side.
      const lx = ring.cx - bl.cx;
      const ly = ring.cy - bl.cy;
      const cos = (lx * bx + ly * by) / (Math.hypot(lx, ly) * Math.hypot(bx, by));
      if (Math.abs(cos) > 0.6 || bx * ly - by * lx >= 0) continue;
      // A rectangle seen in perspective is roughly a parallelogram. Try
      // every candidate near the predicted top-right, nearest first: a filled
      // bubble can sit closer to that spot than the real corner does.
      // Steep shots shrink the far edge: scale the top edge by the apparent
      // size ratio of the top-left and bottom-left marks.
      const r = Math.min(2.5, Math.max(0.4, Math.sqrt(ring.area / bl.area)));
      const px = ring.cx + (br.cx - bl.cx) * r;
      const py = ring.cy + (br.cy - bl.cy) * r;
      const tol = 0.3 * Math.max(d(bl, br), d(ring, bl));
      const trs = solids
        .filter((c) => c !== bl && c !== br && Math.hypot(c.cx - px, c.cy - py) < tol)
        .sort((p, q) => Math.hypot(p.cx - px, p.cy - py) - Math.hypot(q.cx - px, q.cy - py));
      for (const tr of trs) {
        const ordered = [ring, tr, br, bl];
        if (!convexClockwise(ordered)) continue;
        const Hu = fitHomography(UNIT, ordered.map((c) => [c.cx, c.cy]));
        if (!Hu) continue;
        stats.sets++;
        const config = readStrip(gray, Hu);
        if (!config) continue;
        const key = JSON.stringify(config) + ordered.map((c) => cands.indexOf(c)).join();
        if (tried.has(key)) continue;
        tried.add(key);
        stats.decoded++;
        // A random strip of marks can pass the CRC by chance; the layout it
        // describes must also match what's printed.
        const layout = computeLayout(config);
        const set = sizeCheck(layout, ordered);
        if (set) stats.sized++;
        const diag = {};
        const best = set && verify(gray, layout, set, diag, minFitIdentified, MIN_ORIENT_IDENTIFIED);
        if (set) stats.last = diag;
        if (best) return { layout, best };
      }
    }
  }
  return null;
}

// Cheap pre-check along the straight line between two candidates: the strip's
// start and end cells (always dark) should be near the expected fractions,
// with blank paper between them and the fiducials. Returns a score (higher =
// more strip-like) or 0.
//
// Perspective compresses the far end of the line. The two marks' apparent
// sizes give the foreshortening: with k = (area_b / area_a)^(1/4), a point at
// fraction u of the way along the card lies at t = u / (u + k(1 - u)) of the
// way along the image line (a 1-D projective map with that scale ratio).
function stripLikely(gray, a, b) {
  const k = (b.area / a.area) ** 0.25;
  const vals = [];
  for (let u = 0.04; u <= 0.96 + 1e-9; u += 0.005) {
    const t = u / (u + k * (1 - u));
    vals.push([u, sample(gray, a.cx + (b.cx - a.cx) * t, a.cy + (b.cy - a.cy) * t)]);
  }
  const sorted = vals.map((v) => v[1]).filter(Number.isFinite).sort((x, y) => x - y);
  if (sorted.length < vals.length * 0.9) return 0;
  const paper = sorted[Math.floor(sorted.length * 0.8)];
  const darkest = (u0, w) => Math.min(...vals.filter(([u]) => Math.abs(u - u0) <= w).map(([, v]) => v));
  const lightest = (u0, w) => Math.max(...vals.filter(([u]) => Math.abs(u - u0) <= w).map(([, v]) => v));
  const start = darkest(cellU(0), 0.035);
  const end = darkest(cellU(ID_CELLS - 1), 0.035);
  // Between each fiducial's edge (u <= ~0.06 on the narrowest card) and the
  // strip (u >= 0.1) there is only paper.
  const gapA = lightest(0.08, 0.02);
  const gapB = lightest(0.92, 0.02);
  // Compare each end with the paper beside it: light can fall off a lot
  // along a long card. The global check only rules out dark regions.
  if (!(start < gapA * 0.7 && end < gapB * 0.7 && gapA > paper * 0.7 && gapB > paper * 0.7)) return 0;
  const sizeMatch = Math.min(a.area, b.area) / Math.max(a.area, b.area);
  return (2 - start / gapA - end / gapB) + sizeMatch;
}

// Samples the ID cells in unit-square coordinates (u along BL -> BR, v = 1 on
// the bottom fiducial line). Tries small offsets to absorb centroid error.
export function readStrip(gray, Hu) {
  const [a, b] = ID_SPAN;
  const pitch = (b - a) / ID_CELLS;
  // Offsets are planned in u units; k converts them to v units (the card's
  // height/width differ, so one unit of v is a different length).
  const len = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const k = len(applyH(Hu, 0, 1), applyH(Hu, 1, 1)) / len(applyH(Hu, 0, 0), applyH(Hu, 0, 1));
  for (const dv of [0, -0.25 * pitch, 0.25 * pitch]) {
    for (const du of [0, -0.15 * pitch, 0.15 * pitch]) {
      const config = readAt(gray, Hu, du, dv * k, pitch, k);
      if (config) return config;
    }
  }
  return null;
}

function readAt(gray, Hu, du, dv, pitch, k) {
  const at = (u, v) => sample(gray, ...applyH(Hu, u + du, v + dv));
  const s = pitch * 0.12;
  const sv = s * k;
  const cell = (i) => {
    const u = cellU(i);
    const vals = [at(u, 1), at(u - s, 1 - sv), at(u + s, 1 - sv), at(u - s, 1 + sv), at(u + s, 1 + sv)];
    return vals.reduce((x, y) => x + y, 0) / vals.length;
  };
  // Quick reject: the start and end cells are always dark, and the paper
  // just inside the strip's ends is light.
  const edge = Math.max(at(ID_SPAN[0], 1), at(ID_SPAN[1], 1));
  if (!(cell(0) < edge * 0.75 && cell(ID_CELLS - 1) < edge * 0.75)) return null;
  const cells = [];
  for (let i = 0; i < ID_CELLS; i++) {
    const u = cellU(i);
    const vals = [at(u, 1), at(u - s, 1 - sv), at(u + s, 1 - sv), at(u - s, 1 + sv), at(u + s, 1 + sv)];
    if (vals.some((v) => !Number.isFinite(v))) return null;
    cells.push(vals.reduce((x, y) => x + y, 0) / vals.length);
  }
  // Paper level at each cell boundary. Glare on toner or a shadow can make
  // one end of the strip much lighter, so each cell is compared with the
  // brightest paper among the nearby boundaries, not one global level.
  const gaps = [];
  for (let i = 0; i <= ID_CELLS; i++) gaps.push(at(ID_SPAN[0] + i * pitch, 1));
  if (gaps.some((v) => !Number.isFinite(v))) return null;
  const contrast = cells.map((v, i) => {
    const near = gaps.slice(Math.max(0, i - 2), Math.min(gaps.length, i + 4));
    return 1 - v / Math.max(...near);
  });
  // Printed cells are crisp: contrasts fall into two clearly separated
  // groups (ink, paper). Random marks under the line give a continuum.
  const sorted = [...contrast].sort((x, y) => x - y);
  let gap = 0;
  let thr = 0;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sorted[i - 1] > gap) {
      gap = sorted[i] - sorted[i - 1];
      thr = (sorted[i] + sorted[i - 1]) / 2;
    }
  }
  const range = sorted[sorted.length - 1] - sorted[0];
  if (!(sorted[sorted.length - 1] > 0.3 && gap > 0.1 && gap > range * 0.35)) return null;
  return decodeSheetId(contrast.map((c) => (c > thr ? 1 : 0)));
}

// Debug aid: why would `search` skip this ordered set (TL, TR, BR, BL)?
export function explainSet(gray, cands, ordered) {
  const [ring, tr, br, bl] = ordered;
  const d = (p, q) => Math.hypot(p.cx - q.cx, p.cy - q.cy);
  const side = Math.sqrt(ring.area);
  const px = tr.cx + bl.cx - ring.cx;
  const py = tr.cy + bl.cy - ring.cy;
  const out = {
    ringHollow: ring.hollow,
    areas: ordered.map((c) => +(c.area / ring.area).toFixed(2)),
    trSides: +(d(ring, tr) / side).toFixed(1),
    blSides: +(d(ring, bl) / side).toFixed(1),
    brOff: +(Math.hypot(br.cx - px, br.cy - py) / Math.max(d(ring, tr), d(ring, bl))).toFixed(2),
    convex: convexClockwise(ordered),
    othersHollow: [tr, br, bl].map((c) => c.hollow),
    stripLikely: +stripLikely(gray, bl, br).toFixed(2),
  };
  const bx = br.cx - bl.cx;
  const by = br.cy - bl.cy;
  const lx = ring.cx - bl.cx;
  const ly = ring.cy - bl.cy;
  out.cos = +((lx * bx + ly * by) / (Math.hypot(lx, ly) * Math.hypot(bx, by))).toFixed(2);
  out.cross = Math.sign(bx * ly - by * lx);
  out.trOff = +(Math.hypot(tr.cx - (ring.cx + bx), tr.cy - (ring.cy + by)) / Math.max(d(bl, br), d(ring, bl))).toFixed(2);
  const Hu = fitHomography(UNIT, ordered.map((c) => [c.cx, c.cy]));
  const config = readStrip(gray, Hu);
  out.strip = Boolean(config);
  if (config) {
    const layout = computeLayout(config);
    const set = sizeCheck(layout, ordered);
    out.sized = Boolean(set);
    if (set) {
      const diag = {};
      verify(gray, layout, set, diag, minFitIdentified, MIN_ORIENT_IDENTIFIED);
      out.diag = diag;
    }
  }
  return out;
}
