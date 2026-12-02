// Score statistics and item analysis. Pure functions over stored papers.

import { gradePaper, responseOf } from './grade.js';

// { n, min, max, mean, median, sd } (sd = sample standard deviation).
export function summarize(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = v.length;
  if (!n) return { n: 0, min: null, max: null, mean: null, median: null, sd: null };
  const mean = v.reduce((s, x) => s + x, 0) / n;
  const median = n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
  const sd = n > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)) : 0;
  return { n, min: v[0], max: v[n - 1], mean, median, sd };
}

export const GROUP = 0.27; // upper/lower group size for discrimination
export const MIN_FOR_DISCRIMINATION = 5;

// version: a version letter, or null for all papers.
// Returns { n, score, percent, items: [{ q, pCorrect, disc, points,
//   accepted, responses: [{ response, count, accepted }] }] }
export function analyze(quiz, papers, version = null) {
  const graded = papers
    .map((paper) => ({ paper, g: gradePaper(quiz, paper) }))
    .filter(({ g }) => g.score != null && g.max > 0 && (!version || g.version === version));
  const n = graded.length;
  const pct = (g) => (100 * g.score) / g.max;
  const score = summarize(graded.map(({ g }) => g.score));
  const percent = summarize(graded.map(({ g }) => pct(g)));

  // Upper and lower 27% by total percent.
  const byScore = [...graded].sort((a, b) => pct(b.g) - pct(a.g));
  const k = Math.max(1, Math.round(n * GROUP));
  const upper = byScore.slice(0, k);
  const lower = byScore.slice(-k);
  const share = (group, q) => group.filter(({ g }) => g.items[q].correct).length / group.length;

  const items = quiz.points.map((points, q) => {
    const keyed = graded.filter(({ g }) => g.items[q].possible > 0);
    const counts = new Map();
    for (const { paper } of graded) {
      const r = responseOf(paper.answers[q] ?? []);
      counts.set(r, (counts.get(r) ?? 0) + 1);
    }
    // Accepted in this version's key, or (all versions) in any version's key.
    const keys = version ? [quiz.key[version][q]] : quiz.versions.map((v) => quiz.key[v][q]);
    const isAccepted = (r) => r !== '' && keys.some((key) => key.includes(r));
    return {
      q,
      points,
      accepted: version ? quiz.key[version][q] : null,
      pCorrect: keyed.length ? keyed.filter(({ g }) => g.items[q].correct).length / keyed.length : null,
      disc: n >= MIN_FOR_DISCRIMINATION && keyed.length === n ? share(upper, q) - share(lower, q) : null,
      counts,
      isAccepted,
    };
  });
  return { n, score, percent, items };
}

// Should the teacher look at this question? Low discrimination says nothing
// when nearly everyone is right (it can't be high), so easy items are exempt.
export const EASY = 0.9;
export const lowDisc = (item) => item.disc != null && item.disc < 0.1 && item.pCorrect < EASY;
export const needsLook = (item) => item.pCorrect != null && (item.pCorrect < 0.3 || lowDisc(item));

// Response list for display: every single choice (even if 0), then other
// responses (combinations) by count, then blank.
export function responseList(item, choices) {
  const out = choices.map((c) => ({ response: c, count: item.counts.get(c) ?? 0 }));
  const extra = [...item.counts.entries()].filter(([r]) => r.length > 1).sort((a, b) => b[1] - a[1]);
  for (const [response, count] of extra) out.push({ response, count });
  if (item.counts.get('')) out.push({ response: '', count: item.counts.get('') });
  return out.map((x) => ({ ...x, accepted: item.isAccepted(x.response) }));
}
