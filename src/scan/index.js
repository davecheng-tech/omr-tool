// Still-image scanner entry point. DOM-free: give it RGBA pixels
// ({ width, height, data }). The sheet's ID strip says which layout it is,
// so no settings are needed.
//
// Result: { ok, layout, questions, version, measured, corners, H, fit, ... }
//   or { ok: false, reason: 'corner-squares-not-found' | 'sheet-not-identified' }

import { toGray } from './image.js';
import { findCandidates, finish } from './fiducials.js';
import { identifySheet } from './identify.js';
import { measureBubbles } from './read.js';
import { classify } from './classify.js';

export function scanImage(rgba) {
  const t = [performance.now()];
  const gray = toGray(rgba);
  const cands = findCandidates(gray);
  t.push(performance.now());
  if (cands.length < 4) return { ok: false, reason: 'corner-squares-not-found', candidates: cands };

  const idStats = {};
  const id = identifySheet(gray, cands, idStats);
  t.push(performance.now());
  if (!id) return { ok: false, reason: 'sheet-not-identified', candidates: cands, idStats };

  const { layout } = id;
  const fid = finish(gray, layout, id.best, cands);
  const measured = measureBubbles(gray, fid.H, layout);
  const read = classify(measured, layout);
  t.push(performance.now());
  return {
    ok: true,
    layout,
    identified: true,
    H: fid.H,
    corners: fid.corners,
    candidates: cands,
    fit: fid.fit,
    sizeErr: fid.sizeErr,
    timings: { candidates: t[1] - t[0], identify: t[2] - t[1], rest: t[3] - t[2], hollow: cands.filter((c) => c.hollow).length, count: cands.length },
    idStats,
    ...read,
  };
}
