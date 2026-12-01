import { computeLayout, CHOICE_SETS, VERSION_LABELS } from '../src/layout.js';
import { renderSVG } from '../src/render-svg.js';
import { scanImage } from '../src/scan/index.js';
import { fitHomography, invertH, applyH } from '../src/scan/homography.js';
import { readStrip, explainSet } from '../src/scan/identify.js';
import { toGray } from '../src/scan/image.js';
import { findCandidates } from '../src/scan/fiducials.js';

const params = new URLSearchParams(location.search);
const rand = mulberry32(Number(params.get('seed') ?? 1));
const COUNT = Number(params.get('n') ?? 40);
const PHOTO = Number(params.get('px') ?? 1600); // long side of the fake photo
const debug = params.has('debug');
const out = document.getElementById('out');
const lines = [];

const pick = (a) => a[Math.floor(rand() * a.length)];
const only = params.has('only') ? new Set(params.get('only').split(',').map(Number)) : null;
const QS = [1, 2, 3, 5, 10, 16, 20, 25, 30, 40, 50, 60, 75, 100];

// Cards must fit a letter page inside 10 mm margins (the builder warns otherwise).
const PRINTABLE = { w: 195.9, h: 259.4 };

let pass = 0;
let fail = 0;
let skipped = 0;
for (let i = 0; i < COUNT; i++) {
  const config = {
    title: rand() < 0.5 ? 'Unit Quiz' : '',
    questions: pick(QS),
    choiceSet: pick(Object.keys(CHOICE_SETS)),
    columns: rand() < 0.7 ? 'auto' : String(1 + Math.floor(rand() * 4)),
    versions: pick([0, 0, 2, 3, 4]),
    nameField: rand() < 0.8,
  };
  const layout = computeLayout(config);
  if (layout.width > PRINTABLE.w || layout.height > PRINTABLE.h) { skipped++; continue; }
  const answers = layout.questions.map(() => (rand() < 0.1 ? null : pick(layout.choices)));
  const version = layout.config.versions ? VERSION_LABELS[Math.floor(rand() * layout.config.versions)] : undefined;
  if (only && !only.has(i)) { fakePhoto(await rasterize(renderSVG(layout, { answers, version }), layout, 10)); continue; }
  const card = await rasterize(renderSVG(layout, { answers, version }), layout, 10);
  const { photo, rotation, Hcard } = fakePhoto(card);

  const res = scanImage(photo);
  const label = `#${i} ${layout.config.questions}Q ${layout.config.choiceSet} cols=${layout.columns} v=${layout.config.versions} name=${layout.config.nameField ? 1 : 0} title=${config.title ? 1 : 0} rot=${Math.round(rotation)}°`;
  const problems = [];
  if (!res.ok) problems.push(`not read: ${res.reason} ${JSON.stringify(res.idStats ?? {})} cands=${res.candidates.length} hollow=${res.candidates.filter((c) => c.hollow).length}`);
  else {
    const c = res.layout.config;
    const same = c.questions === layout.config.questions && c.choiceSet === layout.config.choiceSet &&
      res.layout.columns === layout.columns && c.versions === layout.config.versions && c.nameField === layout.config.nameField;
    if (!same) problems.push(`wrong sheet: ${JSON.stringify(c)}`);
    else {
      res.questions.forEach((q, k) => {
        const got = q.marks.length === 1 && q.status === 'ok' ? q.marks[0] : q.status === 'blank' ? null : `?${q.status}:${q.marks.join('+')}`;
        if (got !== answers[k]) problems.push(`Q${q.n} ${got ?? '-'} != ${answers[k] ?? '-'}`);
      });
      if (version) {
        const v = res.version.status === 'ok' ? res.version.marks[0] : `?${res.version.status}`;
        if (v !== version) problems.push(`version ${v} != ${version}`);
      }
    }
  }
  if (problems.length && debug) {
    // Where the fiducials really are, and can the strip be read from there?
    const F = layout.fiducials;
    const pts = ['tl', 'tr', 'br', 'bl'].map((k) => applyH(Hcard, F[k].cx * 10, F[k].cy * 10));
    const Hu = fitHomography([[0, 0], [1, 0], [1, 1], [0, 1]], pts);
    const gray = toGray(photo);
    const cands = findCandidates(gray);
    const near = pts.map(([x, y]) => {
      const c = cands.find((q) => Math.hypot(q.cx - x, q.cy - y) < 6);
      return c ? `${c.hollow ? 'H' : 'S'}${Math.round(Math.hypot(c.cx - x, c.cy - y))}` : 'missing';
    });
    const ordered = pts.map(([x, y]) => cands.find((q) => Math.hypot(q.cx - x, q.cy - y) < 6));
    if (ordered.every(Boolean)) problems.push(`explain ${JSON.stringify(explainSet(gray, cands, ordered))}`);
    problems.push(`true-corner strip read: ${readStrip(gray, Hu) ? 'OK' : 'FAIL'}; candidates at corners: ${near.join(' ')}`);
  }
  if (params.get('save') === String(i)) await saveImage(`synthetic-${i}.jpg`, photo);
  if (problems.length) {
    fail++;
    lines.push(`<span class="bad">FAIL ${label}: ${problems.slice(0, 8).join('; ')}</span>`);
    if (debug) await saveImage(`synthetic-${i}.jpg`, photo);
  } else {
    pass++;
    lines.push(`ok   ${label}  (${Math.round(res.timings.candidates + res.timings.identify + res.timings.rest)} ms, sets ${res.idStats.sets})`);
  }
}
lines.push(`\nTOTAL ${pass} passed, ${fail} failed (${skipped} unprintable configs skipped)`);
out.innerHTML = lines.join('\n');
fetch('/results', { method: 'POST', body: out.textContent }).catch(() => {});

async function rasterize(svg, layout, pxPerMm) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = Math.round(layout.width * pxPerMm);
  c.height = Math.round(layout.height * pxPerMm);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return ctx.getImageData(0, 0, c.width, c.height);
}

// Places the card in a photo with random rotation, scale, perspective,
// a desk-coloured background, uneven lighting, blur and sensor noise.
function fakePhoto(card) {
  const W = PHOTO;
  const H = Math.round(PHOTO * 0.75);
  // Like a teacher would, keep the whole card in frame.
  for (;;) {
    const p = place(card, W, H);
    if (p.dst.every(([x, y]) => x > 8 && y > 8 && x < W - 8 && y < H - 8)) return render(card, W, H, p);
  }
}

function place(card, W, H) {
  const rotation = rand() * 360;
  const t = (rotation * Math.PI) / 180;
  const fill = 0.45 + rand() * 0.4; // card size relative to the short side
  const s = (fill * Math.min(W, H)) / Math.max(card.width, card.height);
  const cx = W / 2 + (rand() - 0.5) * W * 0.15;
  const cy = H / 2 + (rand() - 0.5) * H * 0.15;
  const jitter = () => (rand() - 0.5) * 0.12 * Math.max(card.width, card.height) * s;
  const src = [[0, 0], [card.width, 0], [card.width, card.height], [0, card.height]];
  const dst = src.map(([x, y]) => {
    const dx = (x - card.width / 2) * s;
    const dy = (y - card.height / 2) * s;
    return [cx + dx * Math.cos(t) - dy * Math.sin(t) + jitter(), cy + dx * Math.sin(t) + dy * Math.cos(t) + jitter()];
  });
  return { src, dst, rotation };
}

function render(card, W, H, { src, dst, rotation }) {
  const Hcard = fitHomography(src, dst);
  const Hinv = invertH(Hcard);
  const data = new Uint8ClampedArray(W * H * 4);
  const gx = rand() * W;
  const gy = rand() * H;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [u, v] = applyH(Hinv, x, y);
      let r;
      let g;
      let b;
      if (u >= 0 && v >= 0 && u < card.width - 1 && v < card.height - 1) {
        const i = ((v | 0) * card.width + (u | 0)) * 4;
        r = card.data[i] * 0.92; g = card.data[i + 1] * 0.92; b = card.data[i + 2] * 0.9;
      } else {
        const n = 110 + 40 * rand();
        r = n; g = n; b = n + 5;
      }
      // Light falls off away from a random point.
      const light = 1 - 0.45 * Math.min(1, Math.hypot(x - gx, y - gy) / (W * 1.1));
      const o = (y * W + x) * 4;
      const noise = (rand() - 0.5) * 16;
      data[o] = r * light + noise;
      data[o + 1] = g * light + noise;
      data[o + 2] = b * light + noise;
      data[o + 3] = 255;
    }
  }
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  c.getContext('2d').putImageData(new ImageData(data, W, H), 0, 0);
  const b = document.createElement('canvas');
  b.width = W;
  b.height = H;
  const bctx = b.getContext('2d', { willReadFrequently: true });
  bctx.filter = `blur(${(0.4 + rand() * 0.8).toFixed(2)}px)`;
  bctx.drawImage(c, 0, 0);
  return { photo: bctx.getImageData(0, 0, W, H), rotation, Hcard };
}

async function saveImage(name, px) {
  const c = document.createElement('canvas');
  c.width = px.width;
  c.height = px.height;
  c.getContext('2d').putImageData(px, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  await fetch(`/results/${name}`, { method: 'POST', body: blob }).catch(() => {});
}

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
