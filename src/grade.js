// Grading is computed from stored answers every time, so key changes and
// overrides apply instantly. Pure functions, no storage.

// Which version key to use for a paper, or null if it can't be decided.
export function paperVersion(quiz, paper) {
  if (quiz.versions.length === 1) return quiz.versions[0];
  return quiz.versions.includes(paper.version) ? paper.version : null;
}

// { version, score, max, items: [{ answer, accepted, correct, points, possible }] }
// A question with no accepted answers isn't scored. More than one mark is
// wrong. score is null when the version is unknown.
export function gradePaper(quiz, paper) {
  const version = paperVersion(quiz, paper);
  const n = quiz.points.length;
  if (!version) return { version: null, score: null, max: null, items: [] };
  const key = quiz.key[version];
  let score = 0;
  let max = 0;
  const items = [];
  for (let i = 0; i < n; i++) {
    const accepted = key[i] ?? [];
    const answer = paper.answers[i] ?? [];
    const possible = accepted.length ? quiz.points[i] ?? 1 : 0;
    const correct = accepted.length > 0 && answer.length === 1 && accepted.includes(answer[0]);
    const points = correct ? possible : 0;
    score += points;
    max += possible;
    items.push({ answer, accepted, correct, points, possible });
  }
  return { version, score, max, items };
}

export function needsReview(paper, quiz) {
  const n = quiz.points.length;
  const flagged = paper.statuses.slice(0, n).filter((s) => s === 'ambiguous' || s === 'multiple').length;
  const version = quiz.versions.length > 1 && !paperVersion(quiz, paper) ? 1 : 0;
  return flagged + version;
}
