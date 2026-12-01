import { computeLayout } from './layout.js';
import { configFromParams, configToParams } from './params.js';
import { scanImage } from './scan/index.js';
import { rectify } from './scan/rectify.js';

const MAX_SIDE = 4096; // keeps 48 MP photos under Safari's canvas limit
const REVIEW_PX_PER_MM = 6;

// Sheets from L2 on identify themselves. Settings in the URL (from the
// builder's Scan link) are only used for older L1 sheets with no ID strip.
const params = new URLSearchParams(location.search);
const fallback = params.has('q') ? computeLayout(configFromParams(params)) : null;
const results = document.getElementById('results');
const status = document.getElementById('status');

const legacy = document.getElementById('legacy-summary');
if (fallback) {
  const query = configToParams(fallback.config);
  legacy.textContent = `Older sheets will be read as: ${describe(fallback)}${fallback.config.title ? ` (“${fallback.config.title}”)` : ''}.`;
  document.getElementById('sheet-edit').href = `index.html?${query}`;
  document.getElementById('nav-builder').href = `index.html?${query}`;
} else {
  legacy.textContent = 'To read an older sheet, open this page with the Scan link from the sheet builder, with matching settings.';
}

function describe(layout) {
  const c = layout.config;
  return `${c.questions} Q · ${layout.choices.join('')}` +
    (c.versions ? ` · versions ${'ABCD'.slice(0, c.versions)}` : '') +
    (c.nameField ? '' : ' · no name box');
}

document.getElementById('photos').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  for (const [i, file] of files.entries()) {
    status.textContent = `Reading ${i + 1} of ${files.length}…`;
    await nextFrame();
    try {
      results.prepend(await scanFile(file));
    } catch (err) {
      results.prepend(errorCard(file.name, `Couldn't open this image (${err.message}).`));
    }
  }
  status.textContent = '';
});

async function scanFile(file) {
  const bitmap = await createImageBitmap(file); // applies EXIF rotation
  const s = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * s), Math.round(bitmap.height * s));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const res = scanImage(px, { fallback });
  if (!res.ok) return errorCard(file.name, REASONS[res.reason] ?? res.reason);
  return resultCard(file.name, px, res);
}

const REASONS = {
  'corner-squares-not-found': 'Couldn’t find the four corner squares. Make sure the whole card is in the photo.',
  'sheet-not-identified':
    'Couldn’t read the sheet’s ID strip (the small marks between the bottom corner squares). Retake the photo with the whole card in view and in focus.',
  'corner-squares-not-matched':
    'Couldn’t read the sheet’s ID strip, and the sheet doesn’t match the older-sheet settings either. Retake the photo, or check those settings.',
};

function resultCard(name, px, res) {
  const { layout } = res;
  const card = el('article', 'scan-card');
  const flagged = res.questions.filter((q) => q.status === 'ambiguous' || q.status === 'multiple');
  const versionNote = res.version
    ? ` · version ${res.version.marks.join('+') || '–'}${res.version.status === 'ok' || res.version.status === 'blank' ? '' : ' (check)'}`
    : '';
  card.append(el('h2', '', name));
  card.append(el('p', 'scan-meta', `${flagged.length ? `${flagged.length} to check` : 'All marks clear'}${versionNote}`));
  card.append(el('p', 'scan-meta', `Sheet: ${describe(layout)} · L${layout.config.layoutVersion}${res.identified ? '' : ' (older sheet: using the settings given)'}`));

  if (layout.nameBox) {
    const b = layout.nameBox;
    const crop = rectify(px, res.H, layout, 8, { x: b.x - 1, y: b.y - 0.6, w: b.w + 2, h: b.h + 1.2 });
    const cv = toCanvas(crop);
    cv.className = 'name-crop';
    cv.setAttribute('aria-label', 'Name box');
    card.append(cv);
  }

  const list = el('ol', 'answers');
  for (const q of res.questions) {
    const li = el('li', `ans ans-${q.status}`);
    li.append(el('span', 'ans-n', String(q.n)), el('span', 'ans-v', q.marks.join('+') || '–'));
    if (q.status === 'ambiguous' || q.status === 'multiple') li.title = q.status === 'multiple' ? 'More than one mark' : 'Unclear mark';
    list.append(li);
  }
  card.append(list);

  const details = el('details', 'review');
  details.append(el('summary', '', 'Straightened sheet'));
  const show = () => {
    if (details.open && !details.querySelector('canvas')) details.append(reviewCanvas(px, res));
  };
  details.addEventListener('toggle', show);
  card.append(details);
  // Open straight away when something needs a look.
  if (flagged.length || (res.version && res.version.status !== 'ok' && res.version.status !== 'blank')) {
    details.open = true;
    show();
  }
  return card;
}

// Straightened card with a ring on every bubble read as marked
// (green = clear, orange = needs a look).
function reviewCanvas(px, res) {
  const { layout } = res;
  const k = REVIEW_PX_PER_MM;
  const cv = toCanvas(rectify(px, res.H, layout, k));
  cv.className = 'review-img';
  const ctx = cv.getContext('2d');
  ctx.lineWidth = 2.5;
  const groups = res.measured.questions.map((m, i) => [m.bubbles, res.questions[i]]);
  if (res.version) groups.push([res.measured.version, res.version]);
  for (const [bubbles, d] of groups) {
    const clear = d.status === 'ok';
    for (const b of bubbles) {
      const marked = d.marks.includes(b.choice);
      if (!marked && clear) continue;
      if (!marked && d.status === 'blank') continue;
      ctx.strokeStyle = marked ? (clear ? '#1a9b3c' : '#e07b00') : 'rgba(224,123,0,0.45)';
      ctx.beginPath();
      ctx.arc(b.mm[0] * k, b.mm[1] * k, (layout.bubbleRadius + 0.6) * k, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
  return cv;
}

function errorCard(name, message) {
  const card = el('article', 'scan-card scan-error');
  card.append(el('h2', '', name), el('p', 'scan-meta', message));
  return card;
}

function toCanvas(img) {
  const cv = document.createElement('canvas');
  cv.width = img.width;
  cv.height = img.height;
  cv.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return cv;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function nextFrame() {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}
