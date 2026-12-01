import { quizzes, papers, persist, deleteAllData, makeQuiz } from './store.js';
import { downloadBackup, restoreBackup, lastBackup, today } from './export.js';
import { keyFromScan } from './grade.js';
import { scanImage } from './scan/index.js';
import { loadPhoto } from './photo.js';
import { captureSheet } from './capture-dialog.js';
import { playSound } from './camera.js';

// ── New quiz from an answer key: the ID strip gives the sheet settings ──

const keyNewStatus = document.getElementById('key-new-status');

async function quizFromKey(res) {
  if (!res?.ok) {
    keyNewStatus.textContent = 'Can’t read the sheet.';
    return;
  }
  if (!res.identified) {
    keyNewStatus.textContent = 'Older sheet (no ID strip): create the quiz from Sheets.';
    return;
  }
  const sheet = res.layout.config;
  const quiz = makeQuiz('', sheet);
  quiz.title = `Quiz ${new Date().toLocaleDateString()}`;
  const v = res.version?.status === 'ok' && quiz.versions.includes(res.version.marks[0]) ? res.version.marks[0] : quiz.versions[0];
  const { key, unclear } = keyFromScan(res, sheet.questions);
  quiz.key[v] = key;
  await quizzes.put(quiz);
  const got = key.filter((a) => a.length).length;
  const message = `New quiz from key: ${sheet.questions}Q ${sheet.choiceSet}${sheet.versions ? `, version ${v}` : ''}. Read ${got} answer${got === 1 ? '' : 's'}` +
    (unclear.length ? `; ${unclear.length} unclear (highlighted).` : '.');
  try { sessionStorage.setItem('omr-tool:new-quiz', JSON.stringify({ message, unclear, version: v })); } catch { /* ignore */ }
  location.href = `quiz.html?id=${encodeURIComponent(quiz.id)}&tab=key`;
}

document.getElementById('key-new-cam').addEventListener('click', async () => {
  keyNewStatus.textContent = '';
  const shot = await captureSheet({ prompt: 'Show the answer key.' });
  if (!shot) return;
  playSound(shot.res.ok && shot.res.identified ? 'ok' : 'error');
  await quizFromKey(shot.res);
});

document.getElementById('key-new-photo').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  keyNewStatus.textContent = 'Reading…';
  await quizFromKey(scanImage(await loadPhoto(file)));
});

const backupStatus = document.getElementById('backup-status');
function showLastBackup() {
  const t = lastBackup();
  document.getElementById('last-backup').textContent = t
    ? `Last backup: ${new Date(t).toLocaleString()}`
    : 'Last backup: never';
}
showLastBackup();

document.getElementById('backup-all').addEventListener('click', async () => {
  backupStatus.textContent = 'Preparing backup…';
  try {
    const data = await downloadBackup(null, `omr-tool-backup-${today()}.json`);
    backupStatus.textContent = `Backup saved: ${data.quizzes.length} quiz${data.quizzes.length === 1 ? '' : 'zes'}, ${data.papers.length} paper${data.papers.length === 1 ? '' : 's'}. `;
    showLastBackup();
  } catch (err) {
    backupStatus.textContent = `Backup failed: ${err.message}`;
  }
});

document.getElementById('restore').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  backupStatus.textContent = 'Restoring…';
  try {
    const data = JSON.parse(await file.text());
    if (!confirm(`Restore ${data.quizzes?.length ?? 0} quiz(zes) and ${data.papers?.length ?? 0} paper(s) from ${file.name}? Matching quizzes are replaced.`)) {
      backupStatus.textContent = '';
      return;
    }
    const r = await restoreBackup(data);
    sessionStorage.setItem('omr-tool:restored', `Restored ${r.quizzes} quiz${r.quizzes === 1 ? '' : 'zes'} and ${r.papers} paper${r.papers === 1 ? '' : 's'}.`);
    location.reload();
  } catch (err) {
    backupStatus.textContent = `Couldn’t restore: ${err instanceof SyntaxError ? 'the file isn’t a backup (not valid JSON).' : err.message}`;
  }
});
try {
  const msg = sessionStorage.getItem('omr-tool:restored');
  if (msg) { backupStatus.textContent = msg; sessionStorage.removeItem('omr-tool:restored'); }
} catch { /* ignore */ }

document.getElementById('delete-all').addEventListener('click', async () => {
  if (!confirm('Delete all quizzes and papers? This can’t be undone.')) return;
  try {
    await deleteAllData();
    location.reload();
  } catch (err) {
    alert(`Couldn’t delete: ${err.message}`);
  }
});

const listEl = document.getElementById('quiz-list');
const all = (await quizzes.all()).sort((a, b) => b.createdAt - a.createdAt);
document.getElementById('quiz-empty').hidden = all.length > 0;

for (const quiz of all) {
  const n = (await papers.byQuiz(quiz.id)).length;
  const li = document.createElement('li');
  const a = Object.assign(document.createElement('a'), { href: `quiz.html?id=${encodeURIComponent(quiz.id)}`, textContent: quiz.title });
  const meta = Object.assign(document.createElement('span'), {
    className: 'hint',
    textContent: `${quiz.points.length} Q · ${n} paper${n === 1 ? '' : 's'} · ${new Date(quiz.createdAt).toLocaleDateString()}`,
  });
  const del = Object.assign(document.createElement('button'), { type: 'button', className: 'danger small', textContent: 'Delete' });
  del.addEventListener('click', async () => {
    if (!confirm(`Delete “${quiz.title}” and its ${n} paper${n === 1 ? '' : 's'}?`)) return;
    await quizzes.delete(quiz.id);
    li.remove();
  });
  li.append(a, meta, del);
  listEl.append(li);
}

const kept = await persist();
document.getElementById('storage-note').textContent = kept
  ? ''
  : 'Storage isn’t guaranteed in this browser (Safari may clear it after a week unused). Back up.';
