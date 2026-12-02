import { computeLayout } from './layout.js';
import { configToParams } from './params.js';
import { scanImage } from './scan/index.js';
import { rectify } from './scan/rectify.js';
import { quizzes, papers, newId, persist, IMAGE_PX_PER_MM } from './store.js';
import { gradePaper, needsReview, unclearCount, paperVersion, expectsCombo, responseOf, parseResponses, formatResponse, formatResponses, parseKeyText, keyFromScan as readKeySheet } from './grade.js';
import { loadPhoto, toJpeg, nextFrame } from './photo.js';
import { analyze, responseList, lowDisc, needsLook } from './analysis.js';
import { ymdhm } from './dates.js';
import { scoresCsv, itemAnalysisCsv, downloadBackup, download, slug, today } from './export.js';
import { LiveScanner, listCameras, preferredCamera, cameraError, unlockSounds, playSound, setSound } from './camera.js';

const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';

const quizId = new URLSearchParams(location.search).get('id');
let quiz = quizId ? await quizzes.get(quizId) : null;
if (!quiz) {
  document.querySelector('main').innerHTML = '<p class="hint">Quiz not found. <a href="quizzes.html">All quizzes</a></p>';
  throw new Error('quiz not found');
}
persist();
const layout = computeLayout(quiz.sheet);
const N = quiz.points.length;
// Versions only show in the UI when the sheet has version bubbles; a quiz
// without them still has one internal key named "A".
const multiVersion = quiz.versions.length > 1;
const forVersion = (v, text) => (multiVersion ? `Version ${v}: ${text}` : text.charAt(0).toUpperCase() + text.slice(1));
let list = []; // papers, newest first
let keyVersion = quiz.versions[0];
const imageUrls = new Map(); // paper id -> object URL

// ── Header and tabs ─────────────────────────────────────────────────────

const titleInput = $('quiz-title');
titleInput.value = quiz.title;
document.title = quiz.title;
titleInput.addEventListener('change', async () => {
  quiz.title = titleInput.value.trim() || 'Untitled quiz';
  document.title = quiz.title;
  await saveQuiz();
});

function renderMeta() {
  const c = layout.config;
  const sheet = `${c.questions} Q · ${layout.choices.join('')}${c.versions ? ` · versions ${quiz.versions.join('')}` : ''}`;
  $('quiz-meta').innerHTML = '';
  $('quiz-meta').append(
    `${sheet} · ${list.length} paper${list.length === 1 ? '' : 's'} · `,
    Object.assign(document.createElement('a'), { href: `index.html?${configToParams({ ...c, title: quiz.title })}`, textContent: 'Print sheets' }),
  );
}

for (const tab of document.querySelectorAll('[role="tab"]')) {
  tab.addEventListener('click', () => showTab(tab.dataset.tab));
}
function showTab(name) {
  for (const t of document.querySelectorAll('[role="tab"]')) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  $('tab-papers').hidden = name !== 'papers';
  $('tab-results').hidden = name !== 'results';
  $('tab-key').hidden = name !== 'key';
  if (name === 'key') renderKey();
  else if (name === 'results') renderResults();
  else renderPapers();
}

async function saveQuiz() {
  await quizzes.put(quiz);
}

// ── Scanning papers ─────────────────────────────────────────────────────

const REASONS = {
  'corner-squares-not-found': 'Corner squares not found.',
  'sheet-not-identified': 'Can’t read the ID strip.',
};

$('scan-input').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  $('scan-errors').replaceChildren();
  for (const [i, file] of files.entries()) {
    $('scan-status').textContent = `Reading ${i + 1} of ${files.length}…`;
    await nextFrame();
    try {
      const paper = await scanPaper(file);
      if (paper) {
        await papers.put(paper);
        list.unshift(paper);
        renderPapers();
      }
    } catch (err) {
      scanError(file.name, `Couldn’t open this image (${err.message}).`);
    }
  }
  $('scan-status').textContent = files.length ? `Added ${files.length} photo${files.length === 1 ? '' : 's'}.` : '';
});

async function scanPaper(file) {
  const px = await loadPhoto(file);
  const res = scanImage(px);
  if (!res.ok) return scanError(file.name, REASONS[res.reason] ?? res.reason);
  const problem = sheetProblem(res);
  if (problem) return scanError(file.name, problem);
  return buildPaper(px, res, file.name);
}

// Any sheet with the same choices and at least as many questions works.
function sheetProblem(res) {
  const got = res.layout.config;
  if (got.choiceSet !== layout.config.choiceSet || got.questions < N) {
    return `Wrong sheet (${got.questions}Q ${got.choiceSet}; quiz is ${N}Q ${layout.config.choiceSet}).`;
  }
  return null;
}

async function buildPaper(px, res, source) {
  const got = res.layout.config;
  const image = await toJpeg(rectify(px, res.H, res.layout, IMAGE_PX_PER_MM));
  return {
    id: newId(),
    quizId: quiz.id,
    createdAt: Date.now(),
    source,
    sheet: got,
    version: res.version?.marks.length === 1 ? res.version.marks[0] : null,
    versionStatus: res.version?.status ?? null,
    answers: res.questions.map((q) => q.marks),
    statuses: res.questions.map((q) => q.status),
    bubbleMm: res.measured.questions.map((q) => q.bubbles.map((b) => b.mm.map(round1))),
    versionMm: res.measured.version.map((b) => b.mm.map(round1)),
    image,
    label: '',
  };
}

function scanError(name, message) {
  const p = document.createElement('p');
  p.className = 'scan-error-line';
  p.textContent = `${name}: ${message}`;
  $('scan-errors').append(p);
  return null;
}

const round1 = (v) => Math.round(v * 10) / 10;

// ── Papers list ─────────────────────────────────────────────────────────

function imageUrl(paper) {
  if (!imageUrls.has(paper.id)) imageUrls.set(paper.id, URL.createObjectURL(paper.image));
  return imageUrls.get(paper.id);
}

function renderPapers() {
  renderMeta();
  const warning = keyWarning();
  $('key-warning').textContent = warning;
  $('key-warning').hidden = !warning;
  $('papers-empty').hidden = list.length > 0;
  $('papers').hidden = list.length === 0;
  $('th-version').hidden = !multiVersion;
  const body = $('papers').tBodies[0];
  body.replaceChildren();
  for (const paper of list) {
    const g = gradePaper(quiz, paper);
    const check = needsReview(paper, quiz);
    const tr = document.createElement('tr');
    tr.tabIndex = 0;
    tr.addEventListener('click', () => openReview(paper.id));
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') openReview(paper.id); });
    const nameTd = document.createElement('td');
    nameTd.append(nameCrop(paper));
    if (paper.label) nameTd.append(Object.assign(document.createElement('div'), { className: 'paper-label', textContent: paper.label }));
    const pct = g.max ? `${Math.round((100 * g.score) / g.max)}%` : '–';
    tr.append(
      nameTd,
      cell(g.score == null ? '?' : `${g.score} / ${g.max}`),
      cell(g.score == null ? '–' : pct),
      ...(multiVersion ? [cell(paperVersion(quiz, paper) ?? 'missing', 'col-version')] : []),
      cell(check ? `${check} to check` : '', check ? 'warn-text' : ''),
    );
    body.append(tr);
  }
}

// Missing key answers are easy to miss (e.g. an unclear mark on a scanned
// key sheet is left blank), and those questions silently go unscored.
function keyWarning() {
  const parts = [];
  for (const v of quiz.versions) {
    const missing = quiz.key[v].map((a, i) => (a.length ? null : i + 1)).filter(Boolean);
    if (missing.length === N) parts.push(quiz.versions.length > 1 ? `version ${v} has no key` : 'no answer key yet');
    else if (missing.length) parts.push(`${quiz.versions.length > 1 ? `version ${v}: ` : ''}Q${missing.join(', Q')} ${missing.length === 1 ? 'has' : 'have'} no key answer`);
  }
  return parts.length ? `Key: ${parts.join('; ')} (not scored).` : '';
}

function cell(text, cls = '') {
  const td = document.createElement('td');
  td.textContent = text;
  if (cls) td.className = cls;
  return td;
}

// The name box, cut from the stored straightened image.
function nameCrop(paper) {
  const pl = computeLayout(paper.sheet);
  const box = pl.nameBox ?? { x: 0, y: 0, w: pl.width, h: 12 };
  const k = IMAGE_PX_PER_MM;
  const cv = document.createElement('canvas');
  cv.className = 'name-thumb';
  cv.width = Math.round((box.w + 2) * k);
  cv.height = Math.round((box.h + 1.2) * k);
  const img = new Image();
  img.onload = () => cv.getContext('2d').drawImage(img, (box.x - 1) * k, (box.y - 0.6) * k, cv.width, cv.height, 0, 0, cv.width, cv.height);
  img.src = imageUrl(paper);
  return cv;
}

// ── Review / override ───────────────────────────────────────────────────

const dialog = $('review');
let current = null;

function openReview(id) {
  current = list.find((p) => p.id === id);
  renderReview();
  if (!dialog.open) dialog.showModal();
}

$('rv-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', renderPapers);
$('rv-prev').addEventListener('click', () => step(-1));
$('rv-next').addEventListener('click', () => step(1));
function step(d) {
  const i = list.indexOf(current) + d;
  if (i >= 0 && i < list.length) openReview(list[i].id);
}
$('rv-label').addEventListener('change', async () => {
  current.label = $('rv-label').value.trim();
  await papers.put(current);
});
$('rv-delete').addEventListener('click', async () => {
  if (!confirm('Delete this paper?')) return;
  await papers.delete(current.id);
  list = list.filter((p) => p !== current);
  dialog.close();
});

function renderReview() {
  const paper = current;
  const pl = computeLayout(paper.sheet);
  const g = gradePaper(quiz, paper);
  const i = list.indexOf(paper);
  $('rv-score').textContent = g.score == null ? 'No version: tap a version bubble' : `${g.score} / ${g.max}`;
  $('rv-meta').textContent = `Paper ${i + 1} of ${list.length} · ${paper.source}`;
  $('rv-prev').disabled = i <= 0;
  $('rv-next').disabled = i >= list.length - 1;
  $('rv-label').value = paper.label ?? '';

  // Straightened sheet with tappable rings over every bubble.
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  const img = Object.assign(document.createElement('img'), { src: imageUrl(paper), alt: 'Straightened answer sheet' });
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${pl.width} ${pl.height}`);
  const r = pl.bubbleRadius + 0.55;
  for (let q = 0; q < N; q++) {
    const item = g.items[q];
    pl.questions[q].bubbles.forEach((b, j) => {
      const [x, y] = paper.bubbleMm[q]?.[j] ?? [b.x, b.y];
      const marked = paper.answers[q].includes(b.choice);
      // Dashed ring: the key's first accepted answer (C+D lights both).
      const isKey = (item?.accepted[0] ?? '').includes(b.choice);
      const c = document.createElementNS(SVG, 'circle');
      c.setAttribute('cx', x);
      c.setAttribute('cy', y);
      c.setAttribute('r', r);
      // Unscored (no key answer) or ungraded (no version): neutral blue.
      const scored = item && item.possible > 0;
      c.setAttribute('class', `ring${marked ? (scored ? (item.correct ? ' good' : ' bad') : ' marked') : ''}${!marked && isKey ? ' key' : ''}${paper.statuses[q] === 'ambiguous' || (paper.statuses[q] === 'multiple' && !expectsCombo(quiz, q)) ? ' flag' : ''}`);
      c.addEventListener('click', () => setAnswer(q, b.choice));
      svg.append(c);
    });
  }
  pl.versionBubbles.forEach((b, j) => {
    const [x, y] = paper.versionMm[j] ?? [b.x, b.y];
    const c = document.createElementNS(SVG, 'circle');
    c.setAttribute('cx', x);
    c.setAttribute('cy', y);
    c.setAttribute('r', r);
    c.setAttribute('class', `ring${paper.version === b.choice ? ' marked' : ''}${quiz.versions.length > 1 && !paperVersion(quiz, paper) ? ' flag' : ''}`);
    c.addEventListener('click', () => setVersion(b.choice));
    svg.append(c);
  });
  wrap.append(img, svg);
  $('rv-sheet').replaceChildren(wrap);

  const ol = $('rv-answers');
  ol.replaceChildren();
  for (let q = 0; q < N; q++) {
    const item = g.items[q];
    const li = document.createElement('li');
    const st = paper.statuses[q];
    const flag = st === 'ambiguous' || (st === 'multiple' && !expectsCombo(quiz, q));
    li.className = `ans ${flag ? 'ans-ambiguous' : ''}`;
    const v = Object.assign(document.createElement('span'), { className: 'ans-v', textContent: formatResponse(responseOf(paper.answers[q])) || '–' });
    if (item?.possible) v.classList.add(item.correct ? 'good-text' : 'bad-text');
    else if (item) li.title = 'No key answer: not scored';
    li.append(Object.assign(document.createElement('span'), { className: 'ans-n', textContent: String(q + 1) }), v);
    if (flag) li.title = st === 'multiple' ? 'More than one mark' : 'Unclear mark';
    ol.append(li);
  }
}

const flagged = (s) => s === 'ambiguous' || s === 'multiple';

// Tap replaces the answer (or clears it). On questions whose key expects
// several bubbles, tap toggles one bubble so combinations can be built.
async function setAnswer(q, choice) {
  const was = current.answers[q];
  if (expectsCombo(quiz, q)) {
    current.answers[q] = was.includes(choice) ? was.filter((c) => c !== choice) : [...was, choice].sort();
  } else {
    current.answers[q] = was.length === 1 && was[0] === choice ? [] : [choice];
  }
  current.statuses[q] = 'override';
  await papers.put(current);
  renderReview();
}

async function setVersion(choice) {
  current.version = current.version === choice ? null : choice;
  current.versionStatus = 'override';
  await papers.put(current);
  renderReview();
}

// ── Answer key ──────────────────────────────────────────────────────────

const unclear = new Set(); // "version:question" left blank by a key-sheet scan

function renderKey() {
  const seg = $('key-versions');
  seg.hidden = quiz.versions.length < 2;
  seg.replaceChildren(...quiz.versions.map((v) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: `Version ${v}` });
    b.setAttribute('aria-pressed', String(v === keyVersion));
    b.addEventListener('click', () => { keyVersion = v; renderKey(); });
    return b;
  }));

  const key = quiz.key[keyVersion];
  const grid = $('key-grid');
  grid.replaceChildren();
  for (let q = 0; q < N; q++) {
    const row = document.createElement('div');
    // One column in question order, grouped in fives like the printed sheet.
    row.className = `key-row${q % 5 === 0 && q ? ' group-start' : ''}${key[q].length ? '' : ' key-empty'}`;
    row.append(Object.assign(document.createElement('span'), { className: 'ans-n', textContent: String(q + 1) }));
    for (const choice of layout.choices) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'key-bubble', textContent: choice });
      b.setAttribute('aria-label', `Question ${q + 1} ${choice}`);
      b.addEventListener('click', async () => {
        // Letter buttons edit the first accepted answer: tap C then D for
        // C+D. Further alternatives are typed in the box (C / D).
        const first = key[q][0] ?? '';
        const next = first.includes(choice) ? first.replace(choice, '') : responseOf([...first, choice]);
        key[q] = [next, ...key[q].slice(1)].filter((r, i, all) => r && all.indexOf(r) === i);
        await rowChanged();
      });
      row.append(b);
    }
    const text = Object.assign(document.createElement('input'), { type: 'text', className: 'key-text', value: formatResponses(key[q]), spellcheck: false });
    text.setAttribute('aria-label', `Question ${q + 1} accepted answers`);
    text.setAttribute('autocapitalize', 'characters');
    text.placeholder = 'e.g. C / C+D';
    text.addEventListener('change', async () => {
      key[q] = parseResponses(text.value, layout.choices);
      await rowChanged();
    });
    row.append(text);
    const showFirst = () => {
      for (const btn of row.querySelectorAll('.key-bubble')) btn.setAttribute('aria-pressed', String((key[q][0] ?? '').includes(btn.textContent)));
    };
    showFirst();
    const rowChanged = async () => {
      showFirst();
      text.value = formatResponses(key[q]);
      row.classList.toggle('key-empty', !key[q].length);
      unclear.delete(`${keyVersion}:${q}`);
      row.querySelector('.key-note')?.remove();
      await saveQuiz();
    };
    const pts = Object.assign(document.createElement('input'), { type: 'number', min: 0, step: 0.5, value: quiz.points[q], className: 'key-points' });
    pts.setAttribute('aria-label', `Question ${q + 1} points`);
    pts.addEventListener('change', async () => {
      quiz.points[q] = Math.max(0, Number(pts.value) || 0);
      await saveQuiz();
    });
    row.append(pts, Object.assign(document.createElement('span'), { className: 'hint', textContent: 'pt' }));
    if (unclear.has(`${keyVersion}:${q}`)) row.append(Object.assign(document.createElement('span'), { className: 'key-note', textContent: 'unclear on key sheet: tap the answer' }));
    grid.append(row);
  }
}

// Replacing a whole key (paste or key-sheet scan) asks first if the key
// already has answers, and can be undone.
let undo = null; // { version, key }
const answered = (v) => quiz.key[v].filter((a) => a.length).length;

function confirmReplace(v) {
  const n = answered(v);
  return !n || confirm(`Replace version ${v}’s key (${n} answer${n === 1 ? '' : 's'} set)?`);
}

async function replaceKey(v, newKey, message) {
  undo = { version: v, key: quiz.key[v].map((a) => [...a]) };
  quiz.key[v] = newKey;
  await saveQuiz();
  keyVersion = v;
  renderKey();
  showKeyStatus(message, true);
}

function showKeyStatus(message, withUndo = false) {
  const el = $('key-status');
  el.replaceChildren(message);
  if (withUndo && undo) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'small', textContent: 'Undo' });
    b.addEventListener('click', async () => {
      quiz.key[undo.version] = undo.key;
      keyVersion = undo.version;
      undo = null;
      await saveQuiz();
      renderKey();
      showKeyStatus(forVersion(keyVersion, 'key restored.'));
    });
    el.append(' ', b);
  }
}

$('key-apply').addEventListener('click', async () => {
  const parsed = parseKeyText($('key-paste').value, layout.choices, N);
  const n = parsed.filter((a) => a.length).length;
  if (!n) {
    showKeyStatus('Paste a key first.');
    return;
  }
  if (!confirmReplace(keyVersion)) return;
  await replaceKey(keyVersion, parsed, forVersion(keyVersion, `${n} of ${N} answers set.`));
  $('key-paste').value = '';
});

$('key-scan').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  showKeyStatus('Reading key sheet…');
  await nextFrame();
  const res = scanImage(await loadPhoto(file));
  if (!res.ok) {
    showKeyStatus(REASONS[res.reason] ?? res.reason);
    return;
  }
  await keyFromScan(res);
});

$('key-cam').addEventListener('click', () => openCamera('key'));

// Fills a version's key from a scanned key sheet. Returns false if skipped.
async function keyFromScan(res) {
  const problem = sheetProblem(res);
  if (problem) {
    showKeyStatus(problem);
    return false;
  }
  // A bubbled version on the key sheet picks which key it fills.
  const v = res.version?.status === 'ok' && quiz.versions.includes(res.version.marks[0]) ? res.version.marks[0] : keyVersion;
  if (!confirmReplace(v)) {
    showKeyStatus('Key sheet not used.');
    return false;
  }
  for (const k of [...unclear]) if (k.startsWith(`${v}:`)) unclear.delete(k);
  const { key: newKey, unclear: uq } = readKeySheet(res, N);
  for (const q of uq) unclear.add(`${v}:${q}`);
  const nUnclear = uq.length;
  const got = newKey.filter((a) => a.length).length;
  await replaceKey(v, newKey, forVersion(v, `read ${got} of ${N}`) +
    (nUnclear ? `; ${nUnclear} unclear (highlighted).` : '.'));
  return true;
}


// ── Results: stats and item analysis ────────────────────────────────────

let resVersion = null; // null = all papers

function renderResults() {
  renderMeta();
  const multi = quiz.versions.length > 1;
  const seg = $('res-versions');
  seg.hidden = !multi;
  seg.replaceChildren(...[null, ...quiz.versions].map((v) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: v ? `Version ${v}` : 'All versions' });
    b.setAttribute('aria-pressed', String(v === resVersion));
    b.addEventListener('click', () => { resVersion = v; renderResults(); });
    return b;
  }));

  const a = analyze(quiz, list, resVersion);
  const fmt = (x, d = 1) => (x == null ? '–' : Number.isInteger(x) ? String(x) : x.toFixed(d));
  const pts = (k) => fmt(a.score[k]);
  const pc = (k) => (a.percent[k] == null ? '–' : `${a.percent[k].toFixed(1)}%`);
  const stats = [
    ['Papers', String(a.n), ''],
    ['Mean', pts('mean'), pc('mean')],
    ['Median', pts('median'), pc('median')],
    ['Min', pts('min'), pc('min')],
    ['Max', pts('max'), pc('max')],
    ['SD', pts('sd'), pc('sd')],
  ];
  $('res-stats').replaceChildren(...stats.map(([label, big, small]) => {
    const d = document.createElement('div');
    d.className = 'stat';
    d.append(
      Object.assign(document.createElement('span'), { className: 'stat-label', textContent: label }),
      Object.assign(document.createElement('strong'), { textContent: big }),
      Object.assign(document.createElement('span'), { className: 'stat-sub', textContent: small }),
    );
    return d;
  }));

  const canAccept = !multi || resVersion;
  const ungraded = list.length - analyze(quiz, list, null).n;
  $('res-hint').textContent = [
    a.n ? '' : 'No graded papers yet.',
    ungraded ? `${ungraded} paper${ungraded === 1 ? ' isn’t' : 's aren’t'} included (no version or no key): see Papers.` : '',
  ].filter(Boolean).join(' ');
  $('res-hint').hidden = !$('res-hint').textContent;

  const body = $('res-items').tBodies[0];
  body.replaceChildren();
  for (const item of a.items) {
    const tr = document.createElement('tr');
    if (needsLook(item)) tr.className = 'weak';
    // All versions: one key if they agree, else each labelled ("A: C · B: D").
    const perVersion = quiz.versions.map((v) => formatResponses(quiz.key[v][item.q]) || '–');
    const keyText = item.accepted ? formatResponses(item.accepted)
      : new Set(perVersion).size === 1 ? perVersion[0]
        : quiz.versions.map((v, i) => `${v}: ${perVersion[i]}`).join(' · ');
    const pcTd = document.createElement('td');
    if (item.pCorrect != null) {
      const bar = Object.assign(document.createElement('span'), { className: 'bar' });
      const fill = Object.assign(document.createElement('span'), { className: 'bar-fill' });
      fill.style.width = `${Math.round(item.pCorrect * 100)}%`;
      bar.append(fill);
      pcTd.append(Object.assign(document.createElement('span'), { className: 'pct', textContent: `${Math.round(item.pCorrect * 100)}%` }), bar);
    } else pcTd.textContent = '–';
    const discTd = cell(item.disc == null ? '–' : item.disc.toFixed(2), !lowDisc(item) ? '' : item.disc < 0 ? 'bad-text' : 'warn-text');
    const respTd = document.createElement('td');
    respTd.className = 'resp-cell';
    for (const r of responseList(item, layout.choices)) {
      const chip = Object.assign(document.createElement('button'), { type: 'button', className: `resp${r.accepted ? ' ok' : ''}${r.count ? '' : ' zero'}` });
      chip.append(Object.assign(document.createElement('span'), { className: 'resp-r', textContent: r.response ? formatResponse(r.response) : 'blank' }), ` ${r.count}`);
      if (r.accepted) chip.title = 'Accepted as correct';
      if (canAccept && !r.accepted && r.response && r.count) {
        chip.title = 'Accept this answer as correct too';
        chip.addEventListener('click', () => acceptResponse(item.q, r.response));
      } else if (canAccept && quiz.key[resVersion ?? quiz.versions[0]][item.q].indexOf(r.response) > 0) {
        // Extra accepted answers can be taken back; the first is the key itself.
        chip.title = 'Stop accepting this answer';
        chip.addEventListener('click', () => unacceptResponse(item.q, r.response));
      } else chip.disabled = true;
      respTd.append(chip);
    }
    tr.append(cell(String(item.q + 1)), cell(keyText || '–'), pcTd, discTd, cell(String(item.points)), respTd);
    body.append(tr);
  }
}

const questionLabel = (v, q) => `${quiz.versions.length > 1 ? `version ${v}, ` : ''}Q${q + 1}`;

async function acceptResponse(q, response) {
  const v = resVersion ?? quiz.versions[0];
  if (!confirm(`Also accept ${formatResponse(response)} for ${questionLabel(v, q)}?`)) return;
  quiz.key[v][q] = [...quiz.key[v][q], response];
  await saveQuiz();
  renderResults();
}

async function unacceptResponse(q, response) {
  const v = resVersion ?? quiz.versions[0];
  if (!confirm(`Stop accepting ${formatResponse(response)} for ${questionLabel(v, q)}?`)) return;
  quiz.key[v][q] = quiz.key[v][q].filter((r) => r !== response);
  await saveQuiz();
  renderResults();
}

// ── Export ──────────────────────────────────────────────────────────────

const fileBase = () => `${slug(quiz.title)}-${today()}`;
$('exp-scores').addEventListener('click', () => download(scoresCsv(quiz, list), `${fileBase()}-scores.csv`, 'text/csv'));
$('exp-items').addEventListener('click', () => download(itemAnalysisCsv(quiz, list), `${fileBase()}-item-analysis.csv`, 'text/csv'));
$('exp-backup').addEventListener('click', () => downloadBackup([quiz.id], `${fileBase()}-backup.json`));

// ── Live camera ─────────────────────────────────────────────────────────

const camDialog = $('camera');
let scanner = null;
let camSaved = 0;

function camStatus(text, tone = '') {
  $('cam-status').textContent = text;
  $('cam-status').className = `cam-status${tone ? ` ${tone}` : ''}`;
}

let camMode = 'papers'; // or 'key': capture one key sheet, then close

$('cam-open').addEventListener('click', () => openCamera('papers'));

async function openCamera(mode) {
  unlockSounds(); // must happen during the click
  camMode = mode;
  camSaved = 0;
  $('cam-last').replaceChildren(mode === 'key'
    ? Object.assign(document.createElement('strong'), { textContent: 'Show the answer key.' })
    : '');
  camDialog.showModal();
  scanner = new LiveScanner({
    video: $('cam-video'),
    overlay: $('cam-overlay'),
    auto: $('cam-auto').checked,
    onStatus: camStatus,
    onCapture: onCameraCapture,
  });
  try {
    await startCamera(null);
  } catch (err) {
    camStatus(cameraError(err), 'warn');
  }
}

// Starts the saved/preferred camera; labels only appear after permission,
// so the list is filled after the first start.
async function startCamera(deviceId) {
  let id = deviceId;
  if (!id) id = preferredCamera(await listCameras())?.deviceId || null;
  let info;
  try {
    info = await scanner.start(id);
  } catch (err) {
    if (!id) throw err;
    info = await scanner.start(null); // saved camera gone: use any
  }
  const cams = await listCameras();
  const sel = $('cam-select');
  sel.replaceChildren(...cams.map((c, i) => new Option(c.label || `Camera ${i + 1}`, c.deviceId)));
  sel.value = scanner.deviceId ?? '';
  camStatus(`${info.label || 'Camera'} (${info.width}×${info.height}). Looking for a sheet…`);
}

$('cam-select').addEventListener('change', async (e) => {
  try {
    await startCamera(e.target.value);
  } catch (err) {
    camStatus(cameraError(err), 'warn');
  }
});
$('cam-auto').addEventListener('change', (e) => { if (scanner) scanner.auto = e.target.checked; });
try { $('cam-sound').checked = localStorage.getItem('omr-tool:sound') !== 'off'; } catch { /* ignore */ }
setSound($('cam-sound').checked);
$('cam-sound').addEventListener('change', (e) => {
  setSound(e.target.checked);
  try { localStorage.setItem('omr-tool:sound', e.target.checked ? 'on' : 'off'); } catch { /* ignore */ }
  if (e.target.checked) playSound('ok');
});
$('cam-capture').addEventListener('click', () => scanner?.captureNow());
$('cam-close').addEventListener('click', () => camDialog.close());
camDialog.addEventListener('close', () => {
  scanner?.stop();
  scanner = null;
  if (camMode === 'papers') renderPapers();
});

async function onCameraCapture(px, res) {
  if (camMode === 'key') {
    camDialog.close();
    const used = await keyFromScan(res);
    playSound(used ? (unclear.size ? 'check' : 'ok') : 'error');
    return;
  }
  const problem = sheetProblem(res);
  if (problem) {
    playSound('error');
    camStatus(`Not saved: ${problem}`, 'warn');
    return;
  }
  const paper = await buildPaper(px, res, `camera ${ymdhm(Date.now(), true)}`);
  await papers.put(paper);
  list.unshift(paper);
  camSaved++;
  const g = gradePaper(quiz, paper);
  const check = needsReview(paper, quiz);
  const card = document.createElement('div');
  card.className = 'cam-card';
  card.append(
    nameCrop(paper),
    Object.assign(document.createElement('strong'), { textContent: g.score == null ? 'version?' : `${g.score} / ${g.max}` }),
    Object.assign(document.createElement('span'), { className: 'warn-text', textContent: check ? `${check} to check` : '' }),
  );
  $('cam-last').replaceChildren(card, Object.assign(document.createElement('span'), { className: 'hint', textContent: `${camSaved} saved this session` }));
  const nUnclear = unclearCount(paper, quiz);
  const noVersion = g.score == null;
  playSound(nUnclear || noVersion ? 'check' : 'ok');
  camStatus(
    nUnclear ? `Saved. ${nUnclear} unclear.`
      : noVersion ? 'Saved. No version.'
        : 'Saved. Next sheet.',
    nUnclear || noVersion ? 'warn' : 'ok',
  );
}

// ── Start ───────────────────────────────────────────────────────────────

list = (await papers.byQuiz(quiz.id)).sort((a, b) => b.createdAt - a.createdAt);
renderPapers();
// quiz.html?id=…&paper=… opens that paper's review (also: &tab=key).
const params = new URLSearchParams(location.search);
if (['key', 'results'].includes(params.get('tab'))) showTab(params.get('tab'));
// Arriving from "New quiz from answer key": show what was read, name it.
try {
  const note = sessionStorage.getItem('omr-tool:new-quiz');
  if (note) {
    sessionStorage.removeItem('omr-tool:new-quiz');
    const { message, unclear: uq = [], version } = JSON.parse(note);
    for (const q of uq) unclear.add(`${version}:${q}`);
    keyVersion = version ?? keyVersion;
    showTab('key');
    showKeyStatus(message);
    titleInput.focus();
    titleInput.select();
  }
} catch { /* ignore */ }
if (params.has('paper') && list.some((p) => p.id === params.get('paper'))) openReview(params.get('paper'));
