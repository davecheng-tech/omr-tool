import { computeLayout } from '../src/layout.js';
import { scanImage } from '../src/scan/index.js';
import { SHEETS, CONDITIONS, L2_SHEETS, L2_CONDITIONS } from './expected.js';

const params = new URLSearchParams(location.search);
const only = params.get('only');
const raw = params.has('raw');
const debug = params.has('debug');
// e.g. ?scale=0.4 to simulate a lower-resolution camera.
const scale = Number(params.get('scale')) || 1;
const out = document.getElementById('out');
const lines = [];
const log = (s) => { lines.push(s); };

async function loadPixels(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  data.img = img;
  return data;
}

// Overlay: fiducial candidates (blue), chosen corners (red), sampled bubble
// centres (green = marked, orange = flagged, grey = blank).
async function saveDebug(name, px, res) {
  const s = 1400 / Math.max(px.width, px.height);
  const c = document.createElement('canvas');
  c.width = Math.round(px.width * s);
  c.height = Math.round(px.height * s);
  const ctx = c.getContext('2d');
  ctx.drawImage(px.img, 0, 0, c.width, c.height);
  ctx.lineWidth = 2;
  for (const cand of res.candidates ?? res.fiducials?.candidates ?? []) {
    ctx.strokeStyle = '#06f';
    ctx.beginPath();
    cand.quad.forEach(([x, y], i) => (i ? ctx.lineTo(x * s, y * s) : ctx.moveTo(x * s, y * s)));
    ctx.closePath();
    ctx.stroke();
  }
  if (res.ok) {
    ctx.fillStyle = '#e00';
    for (const [k, [x, y]] of Object.entries(res.corners)) {
      ctx.beginPath();
      ctx.arc(x * s, y * s, k === 'tl' ? 9 : 5, 0, 7);
      ctx.fill();
    }
    const groups = [...res.measured.questions.map((q, i) => [q.bubbles, res.questions[i]]), [res.measured.version, res.version]];
    for (const [bubbles, d] of groups) {
      if (!d) continue;
      for (const b of bubbles) {
        const marked = d.marks.includes(b.choice);
        ctx.strokeStyle = marked ? (d.status === 'ok' || d.status === 'multiple' ? '#0a0' : '#f80') : 'rgba(120,120,120,0.8)';
        ctx.beginPath();
        ctx.arc(b.at[0] * s, b.at[1] * s, marked ? 6 : 3, 0, 7);
        ctx.stroke();
      }
    }
  }
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
  await fetch(`/results/${name}.jpg`, { method: 'POST', body: blob }).catch(() => {});
}

const totals = { correct: 0, flagged: 0, wrong: 0, failed: 0 };

const runs = [
  ...Object.entries(SHEETS).map(([k, v]) => [k, v, CONDITIONS]),
  ...Object.entries(L2_SHEETS).map(([k, v]) => [k, v, L2_CONDITIONS]),
];
for (const [sheet, spec, conditions] of runs) {
  const layout = computeLayout(spec.config);
  for (const cond of conditions) {
    const name = `${sheet}-${cond}`;
    if (only && !name.startsWith(only)) continue;
    let px;
    try {
      px = await loadPixels(`../test-photos/${name}.jpg`);
    } catch {
      log(`${name}: (no photo)`);
      continue;
    }
    const t0 = performance.now();
    let res;
    try {
      res = scanImage(px, spec.identify ? {} : { fallback: layout });
    } catch (err) {
      totals.failed++;
      log(`<span class="bad">${name}: ERROR ${err.message}\n${err.stack}</span>`);
      continue;
    }
    const ms = Math.round(performance.now() - t0);
    if (debug) await saveDebug(name, px, res);
    if (!res.ok) {
      totals.failed++;
      log(`<span class="bad">${name}: FAILED ${res.reason}</span> ${JSON.stringify(res.idStats ?? {})} cands=${res.candidates?.length ?? 0} hollow=${res.candidates?.filter((c) => c.hollow).length ?? 0}`);
      continue;
    }
    if (raw) {
      log(`${name}  ${ms} ms`);
      const fmt = (b) => `${b.choice}${(b.dark * 100).toFixed(0).padStart(3)}/${(b.cover * 100).toFixed(0).padStart(3)}`;
      const m = res.measured;
      m.questions.forEach((q, i) => log(`  ${String(q.n).padStart(2)} exp ${String(spec.answers[i] ?? '-').padEnd(3)} ${q.bubbles.map(fmt).join('  ')}`));
      if (m.version.length) log(`  v  exp ${String(spec.version ?? '-').padEnd(3)} ${m.version.map(fmt).join('  ')}`);
      continue;
    }
    const issues = [];
    let c = 0;
    let f = 0;
    let w = 0;
    const check = (label, got, expected) => {
      const exp = expected ?? null;
      const ans = got.marks.length > 1 ? got.marks.join('+') : (got.marks[0] ?? null);
      if (got.status === 'ok' || got.status === 'blank') {
        if (ans === exp) c++;
        else { w++; issues.push(`<span class="bad">${label}: read ${ans ?? '-'} expected ${exp ?? '-'}</span>`); }
      } else if (got.status === 'multiple' && ans === exp) {
        c++;
      } else {
        f++;
        issues.push(`<span class="flag">${label}: ${got.status} ${ans ?? '-'} (expected ${exp ?? '-'})</span>`);
      }
    };
    // L1 sheets have no ID strip; reading one would be a false positive.
    // L2 sheets must identify as exactly the printed settings.
    if (!spec.identify && res.identified) { w++; issues.push('<span class="bad">identified an ID strip on an L1 sheet</span>'); }
    if (spec.identify) {
      const c = res.layout.config;
      const e = layout.config;
      if (c.questions !== e.questions || c.choiceSet !== e.choiceSet || c.versions !== e.versions || c.nameField !== e.nameField || res.layout.columns !== layout.columns) {
        w++;
        issues.push(`<span class="bad">identified as the wrong sheet: ${JSON.stringify(c)}</span>`);
      }
    }
    res.questions.forEach((q, i) => check(`Q${q.n}`, q, spec.answers[i]));
    if (layout.versionBubbles.length) check('version', res.version, spec.version);
    totals.correct += c;
    totals.flagged += f;
    totals.wrong += w;
    log(`${name}: ${c} correct, ${f} flagged, ${w} wrong  (${ms} ms, fit ${res.fit.toFixed(2)}) ${JSON.stringify(res.timings, (k, v) => (typeof v === "number" ? Math.round(v) : v))} ${JSON.stringify(res.idStats)}${issues.length ? '\n    ' + issues.join('\n    ') : ''}`);
  }
}
// Wrong layout for the photo: must be rejected, never read.
if (!only && !raw) {
  for (const [photo, sheet] of [['s1-flat', 's4'], ['s4-flat', 's1'], ['s5-flat', 's1'], ['s1-angle', 's5']]) {
    const res = scanImage(await loadPixels(`../test-photos/${photo}.jpg`), { fallback: computeLayout(SHEETS[sheet].config) });
    if (res.ok) {
      totals.wrong++;
      log(`<span class="bad">${photo} read as ${sheet}: ACCEPTED (should be rejected) fit ${res.fit.toFixed(3)} size ${res.sizeErr.toFixed(2)}</span>`);
    } else {
      log(`${photo} read as ${sheet}: rejected (${res.reason})`);
    }
  }
}
log(`\nTOTAL ${totals.correct} correct, ${totals.flagged} flagged, ${totals.wrong} wrong, ${totals.failed} photos failed`);
out.innerHTML = lines.join('\n');
document.title = 'done';

// Lets a headless run (tests/run.sh) collect the report.
fetch('/results', { method: 'POST', body: out.textContent }).catch(() => {});
