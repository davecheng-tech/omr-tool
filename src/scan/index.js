// Still-image scanner entry point. DOM-free: give it RGBA pixels
// ({ width, height, data }) and a layout from layout.js.

import { toGray } from './image.js';
import { findFiducials } from './fiducials.js';
import { measureBubbles } from './read.js';
import { classify } from './classify.js';

export function scanImage(rgba, layout) {
  const gray = toGray(rgba);
  const fid = findFiducials(gray, layout);
  if (!fid.ok) return { ok: false, reason: fid.reason, fiducials: fid };
  const measured = measureBubbles(gray, fid.H, layout);
  const read = classify(measured, layout);
  return { ok: true, H: fid.H, corners: fid.corners, candidates: fid.candidates, fit: fid.fit, sizeErr: fid.sizeErr, ...read };
}
