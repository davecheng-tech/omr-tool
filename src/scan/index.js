// Still-image scanner entry point. DOM-free: give it RGBA pixels
// ({ width, height, data }).
//
// Sheets from layout v2 on carry an ID strip, so no settings are needed.
// For older sheets (L1) pass `fallback`, a layout from layout.js; it's tried
// at every known layout version.
//
// Result: { ok, layout, identified, questions, version, ... }
//   identified: true when the layout was read from the sheet itself.

import { computeLayout, LAYOUT_VERSIONS } from '../layout.js';
import { toGray } from './image.js';
import { findCandidates, findFiducials, finish } from './fiducials.js';
import { identifySheet } from './identify.js';
import { measureBubbles } from './read.js';
import { classify } from './classify.js';

export function scanImage(rgba, { fallback = null } = {}) {
  const t = [performance.now()];
  const gray = toGray(rgba);
  const cands = findCandidates(gray);
  t.push(performance.now());
  if (cands.length < 4) return { ok: false, reason: 'corner-squares-not-found', candidates: cands };

  let layout = null;
  let fid = null;
  const idStats = {};
  const id = identifySheet(gray, cands, idStats);
  t.push(performance.now());
  if (id) {
    layout = id.layout;
    fid = finish(gray, layout, id.best, cands);
  } else if (fallback) {
    const own = fallback.config.layoutVersion;
    for (const v of [own, ...LAYOUT_VERSIONS.filter((x) => x !== own)]) {
      const candidate = v === own ? fallback : computeLayout({ ...fallback.config, layoutVersion: v });
      const f = findFiducials(gray, candidate, cands);
      if (f.ok) {
        layout = candidate;
        fid = f;
        break;
      }
    }
  }
  if (!fid) {
    return { ok: false, reason: fallback ? 'corner-squares-not-matched' : 'sheet-not-identified', candidates: cands, idStats };
  }

  const measured = measureBubbles(gray, fid.H, layout);
  const read = classify(measured, layout);
  t.push(performance.now());
  return {
    timings: { candidates: t[1] - t[0], identify: t[2] - t[1], rest: t[3] - t[2], hollow: cands.filter((c) => c.hollow).length, count: cands.length },
    idStats,
    ok: true,
    layout,
    identified: Boolean(id),
    H: fid.H,
    corners: fid.corners,
    candidates: cands,
    fit: fid.fit,
    sizeErr: fid.sizeErr,
    ...read,
  };
}
