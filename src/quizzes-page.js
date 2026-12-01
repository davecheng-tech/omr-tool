import { quizzes, papers, persist, deleteAllData } from './store.js';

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

document.getElementById('delete-all').addEventListener('click', async () => {
  if (!confirm('Delete ALL quizzes, answer keys, scanned papers and name images stored by this app in this browser? This can’t be undone.')) return;
  try {
    await deleteAllData();
    location.reload();
  } catch (err) {
    alert(`Couldn’t delete: ${err.message}`);
  }
});
