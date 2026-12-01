import { quizzes, papers, persist, deleteAllData } from './store.js';
import { downloadBackup, restoreBackup, lastBackup, today } from './export.js';

const backupStatus = document.getElementById('backup-status');
function showLastBackup() {
  const t = lastBackup();
  document.getElementById('last-backup').textContent = t
    ? `Last full backup from this browser: ${new Date(t).toLocaleString()}.`
    : 'No full backup made from this browser yet.';
}
showLastBackup();

document.getElementById('backup-all').addEventListener('click', async () => {
  backupStatus.textContent = 'Preparing backup…';
  try {
    const data = await downloadBackup(null, `omr-tool-backup-${today()}.json`);
    backupStatus.textContent = `Backup saved: ${data.quizzes.length} quiz${data.quizzes.length === 1 ? '' : 'zes'}, ${data.papers.length} paper${data.papers.length === 1 ? '' : 's'}. Check your Downloads folder.`;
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
    if (!confirm(`Restore ${data.quizzes?.length ?? 0} quiz(zes) and ${data.papers?.length ?? 0} paper(s) from ${file.name}? Quizzes already here with the same identity are replaced by the backup’s copy.`)) {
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
  if (!confirm('Delete ALL quizzes, answer keys, scanned papers and name images stored by this app in this browser? This can’t be undone.')) return;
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
    if (!confirm(`Delete “${quiz.title}”, its key and all ${n} scanned papers from this device?`)) return;
    await quizzes.delete(quiz.id);
    li.remove();
  });
  li.append(a, meta, del);
  listEl.append(li);
}

const kept = await persist();
document.getElementById('storage-note').textContent = kept
  ? 'This browser has agreed to keep this data.'
  : 'This browser may clear the data if storage runs low or the site goes unused (Safari: about a week). Backup/export is coming; until then, keep the photos.';
