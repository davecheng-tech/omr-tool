// Runs the scanner off the main thread for live camera frames.
// In:  { id, width, height, buffer (RGBA ArrayBuffer) }
// Out: { id, res } where res is scanImage()'s result, or { id, error }.

import { scanImage } from './index.js';

self.onmessage = (e) => {
  const { id, width, height, buffer } = e.data;
  try {
    const rgba = { width, height, data: new Uint8ClampedArray(buffer) };
    const res = scanImage(rgba);
    // Candidates are only for debugging; keep messages small.
    delete res.candidates;
    self.postMessage({ id, res });
  } catch (err) {
    self.postMessage({ id, error: err.message });
  }
};
