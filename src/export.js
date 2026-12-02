// CSV exports and backup files. Everything is a file the teacher downloads;
// nothing is sent anywhere.

import { gradePaper, needsReview, responseOf, formatResponse, formatResponses } from './grade.js';
import { analyze, responseList } from './analysis.js';
import { computeLayout } from './layout.js';
import { quizzes, papers } from './store.js';
import { ymd, ymdhm } from './dates.js';
import { VERSION } from './version.js';

export const BACKUP_FORMAT = 1;

// ── CSV ──────────────────────────────────────────────────────────────────

// RFC 4180 quoting, and a leading ' on anything a spreadsheet would run as a
// formula (=, +, -, @), since labels are typed by people.
function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

export function scoresCsv(quiz, list) {
  const n = quiz.points.length;
  // Version column only when the sheet has version bubbles.
  const multi = quiz.versions.length > 1;
  const head = ['#', 'Label', 'Photo', 'Scanned', ...(multi ? ['Version'] : []), 'Score', 'Max', 'Percent', 'To check'];
  for (let q = 1; q <= n; q++) head.push(`Q${q}`);
  const rows = [head];
  [...list].sort((a, b) => a.createdAt - b.createdAt).forEach((paper, i) => {
    const g = gradePaper(quiz, paper);
    const row = [
      i + 1,
      paper.label ?? '',
      paper.source ?? '',
      ymdhm(paper.createdAt),
      ...(multi ? [g.version ?? ''] : []),
      g.score ?? '',
      g.max ?? '',
      g.max ? ((100 * g.score) / g.max).toFixed(1) : '',
      needsReview(paper, quiz) || '',
    ];
    for (let q = 0; q < n; q++) row.push(formatResponse(responseOf(paper.answers[q] ?? [])));
    rows.push(row);
  });
  return toCsv(rows);
}

export function itemAnalysisCsv(quiz, list) {
  const choices = computeLayout(quiz.sheet).choices;
  const groups = quiz.versions.length > 1 ? [null, ...quiz.versions] : [null];
  const multi = groups.length > 1;
  const rows = [[...(multi ? ['Version'] : []), 'Papers', 'Question', 'Key', 'Percent correct', 'Discrimination', 'Points', 'Responses']];
  for (const v of groups) {
    const a = analyze(quiz, list, v);
    for (const item of a.items) {
      const key = v ? formatResponses(quiz.key[v][item.q])
        : quiz.versions.map((x) => (quiz.versions.length > 1 ? `${x}: ` : '') + (formatResponses(quiz.key[x][item.q]) || '-')).join('; ');
      const responses = responseList(item, choices).map((r) => `${r.response ? formatResponse(r.response) : 'blank'}=${r.count}${r.accepted ? '*' : ''}`).join(' ');
      rows.push([
        ...(multi ? [v ?? 'All'] : []),
        a.n,
        item.q + 1,
        key,
        item.pCorrect == null ? '' : (100 * item.pCorrect).toFixed(1),
        item.disc == null ? '' : item.disc.toFixed(2),
        item.points,
        responses,
      ]);
    }
  }
  return toCsv(rows);
}

// ── Backup and restore ───────────────────────────────────────────────────

// quizIds: the quizzes to include, or null for everything on this device.
export async function makeBackup(quizIds = null) {
  const all = await quizzes.all();
  const chosen = quizIds ? all.filter((q) => quizIds.includes(q.id)) : all;
  const outPapers = [];
  for (const quiz of chosen) {
    for (const paper of await papers.byQuiz(quiz.id)) {
      outPapers.push({ ...paper, image: paper.image ? await blobToDataUrl(paper.image) : null });
    }
  }
  return {
    app: 'omr-tool',
    format: BACKUP_FORMAT,
    appVersion: VERSION,
    exportedAt: new Date().toISOString(),
    note: 'Contains student answer sheets and name images. Store it like other student records.',
    quizzes: chosen,
    papers: outPapers,
  };
}

// Restores quizzes and papers by id: restoring the same backup twice changes
// nothing, and a newer copy of a paper replaces the older one.
// Returns { quizzes, papers } counts.
export async function restoreBackup(data) {
  if (data?.app !== 'omr-tool' || !Array.isArray(data.quizzes) || !Array.isArray(data.papers)) {
    throw new Error('This isn’t an omr-tool backup file.');
  }
  if (data.format > BACKUP_FORMAT) throw new Error('This backup was made by a newer version of the app.');
  for (const quiz of data.quizzes) await quizzes.put(quiz);
  const known = new Set(data.quizzes.map((q) => q.id));
  let n = 0;
  for (const paper of data.papers) {
    if (!known.has(paper.quizId)) continue;
    await papers.put({ ...paper, image: paper.image ? dataUrlToBlob(paper.image) : null });
    n++;
  }
  return { quizzes: data.quizzes.length, papers: n };
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// Decoded by hand: the app's security policy blocks fetch(), even of data URLs.
function dataUrlToBlob(url) {
  const [head, b64] = url.split(',');
  const type = head.match(/^data:([^;]+)/)?.[1] ?? 'application/octet-stream';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

// ── Files ────────────────────────────────────────────────────────────────

export function download(content, filename, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'quiz';
export const today = () => ymd();

const LAST_BACKUP = 'omr-tool:last-backup';
export function noteBackup() {
  try { localStorage.setItem(LAST_BACKUP, new Date().toISOString()); } catch { /* private mode */ }
}
export function lastBackup() {
  try { return localStorage.getItem(LAST_BACKUP); } catch { return null; }
}

export async function downloadBackup(quizIds, filename) {
  const data = await makeBackup(quizIds);
  download(JSON.stringify(data), filename, 'application/json');
  if (!quizIds) noteBackup();
  return data;
}
