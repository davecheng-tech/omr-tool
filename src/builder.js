import { computeLayout, CHOICE_SETS, VERSION_LABELS } from './layout.js';
import { renderSVG, parseKey } from './render-svg.js';
import { configToParams } from './params.js';
import { quizzes, makeQuiz } from './store.js';

const LETTER = { w: 215.9, h: 279.4, margin: 10 };
const PRINT_GAP = 4;

const form = document.getElementById('sheet-form');
const preview = document.getElementById('preview');
const previewMeta = document.getElementById('preview-meta');
const perPageSelect = document.getElementById('per-page');
const keyVersionField = document.getElementById('key-version-field');
const keyStatus = document.getElementById('key-status');
const typstSnippet = document.getElementById('typst-snippet');
const printArea = document.getElementById('print-area');
const scanLink = document.getElementById('nav-scan');

let current = null; // { layout, svg, fill }

// Sheet settings can be shared as a URL (no student data is ever in it).
applyParams(new URLSearchParams(location.search));
form.addEventListener('input', update);
form.addEventListener('change', update);
update();

document.getElementById('btn-print').addEventListener('click', printSheets);
document.getElementById('btn-quiz').addEventListener('click', async () => {
  const c = current.layout.config;
  const quiz = makeQuiz(c.title, { ...c, title: '' });
  await quizzes.put(quiz);
  location.href = `quiz.html?id=${encodeURIComponent(quiz.id)}`;
});
document.getElementById('btn-svg').addEventListener('click', () => {
  download(new Blob([current.svg], { type: 'image/svg+xml' }), `${baseName()}.svg`);
});
document.getElementById('btn-png').addEventListener('click', async () => {
  download(await svgToPng(current.svg, current.layout, 300), `${baseName()}.png`);
});

function readConfig() {
  const d = new FormData(form);
  return {
    title: d.get('title').trim(),
    questions: d.get('questions'),
    columns: d.get('columns'),
    choiceSet: d.get('choiceSet'),
    versions: d.get('versions'),
    nameField: d.get('nameField') === 'on',
  };
}

function update() {
  const layout = computeLayout(readConfig());
  const fill = readFill(layout);
  const svg = renderSVG(layout, fill);
  current = { layout, svg, fill };

  preview.innerHTML = svg;
  const c = layout.config;
  previewMeta.textContent =
    `${c.questions} questions · ${layout.choices.join('')} · ${layout.columns} col · ` +
    `${layout.width.toFixed(1)} × ${layout.height.toFixed(1)} mm`;
  const tooBig = layout.width > LETTER.w - 2 * LETTER.margin || layout.height > LETTER.h - 2 * LETTER.margin;
  if (tooBig) previewMeta.textContent += ' · Too big for one letter page: use more columns.';
  previewMeta.classList.toggle('warn', tooBig);
  typstSnippet.textContent = `#image("${baseName()}.svg", width: ${layout.width}mm)`;
  updatePerPage(layout);
  const query = configToParams(c);
  history.replaceState(null, '', `?${query}`);
  scanLink.href = `scan.html?${query}`;
}

function readFill(layout) {
  const d = new FormData(form);
  const raw = d.get('key') ?? '';

  // Keep the version picker in step with the number of version bubbles.
  const n = layout.config.versions;
  const sel = form.elements.keyVersion;
  if (sel.options.length !== n) {
    sel.replaceChildren(...VERSION_LABELS.slice(0, n).map((v) => new Option(v, v)));
  }
  keyVersionField.hidden = n === 0;

  if (!raw.trim()) {
    keyStatus.textContent = '';
    return {};
  }
  const answers = parseKey(raw, layout.choices, layout.config.questions);
  const given = answers.filter(Boolean).length;
  keyStatus.textContent = `${given} of ${layout.config.questions} answers marked.`;
  return { answers, version: n ? sel.value : undefined };
}

function fitPerPage(layout) {
  const usableW = LETTER.w - 2 * LETTER.margin;
  const usableH = LETTER.h - 2 * LETTER.margin;
  const across = Math.floor((usableW + PRINT_GAP) / (layout.width + PRINT_GAP));
  const down = Math.floor((usableH + PRINT_GAP) / (layout.height + PRINT_GAP));
  return Math.max(1, across * down);
}

function updatePerPage(layout) {
  const max = fitPerPage(layout);
  const prev = Number(perPageSelect.value) || max;
  const opts = [];
  for (let i = 1; i <= max; i++) opts.push(new Option(String(i), String(i)));
  perPageSelect.replaceChildren(...opts);
  perPageSelect.value = String(Math.min(prev, max));
}

function printSheets() {
  const { layout, svg } = current;
  const n = Number(perPageSelect.value) || 1;
  printArea.replaceChildren();
  for (let i = 0; i < n; i++) {
    const cell = document.createElement('div');
    cell.className = 'print-card';
    cell.innerHTML = svg;
    printArea.append(cell);
  }
  printArea.style.setProperty('--card-w', `${layout.width}mm`);
  window.print();
}

async function svgToPng(svg, layout, dpi) {
  const pxW = Math.round((layout.width / 25.4) * dpi);
  const pxH = Math.round((layout.height / 25.4) * dpi);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = pxW;
    canvas.height = pxH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, pxW, pxH);
    ctx.drawImage(img, 0, 0, pxW, pxH);
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

function baseName() {
  const c = current?.layout.config ?? readConfig();
  const slug = (c.title || 'bubble-sheet').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const keyed = current?.fill?.answers ? '-key' + (current.fill.version ? `-${current.fill.version}` : '') : '';
  return `${slug}-${c.questions}q-${c.choiceSet.toLowerCase()}${keyed}`;
}

function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function applyParams(p) {
  const el = form.elements;
  if (p.has('title')) el.title.value = p.get('title');
  if (p.has('q')) el.questions.value = p.get('q');
  if (CHOICE_SETS[p.get('c')]) el.choiceSet.value = p.get('c');
  if (p.has('cols')) el.columns.value = p.get('cols');
  if (p.has('v')) el.versions.value = p.get('v');
  if (p.get('name') === '0') el.nameField.checked = false;
  if (p.has('key')) el.key.value = p.get('key');
}
