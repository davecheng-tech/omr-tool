// Grading is computed from stored answers every time, so key changes and
// overrides apply instantly. Pure functions, no storage.
//
// Key format: quiz.key[version][q] is a list of accepted responses. A
// response is the set of bubbles a student must fill, as sorted letters:
//   ['A', 'C']    A or C is correct            (shown "A / C")
//   ['AD']        exactly A and D (matching)   (shown "A+D")
//   ['C', 'CD']   C, or C and D                (shown "C / C+D")

// A student's marks as a response string: ['D', 'A'] -> 'AD'.
export const responseOf = (marks) => [...new Set(marks)].sort().join('');

// Which version key to use for a paper, or null if it can't be decided.
// A paper with no version bubbled uses the only key entered, if there is
// just one (students often skip the version bubble).
export function paperVersion(quiz, paper) {
  if (quiz.versions.length === 1) return quiz.versions[0];
  if (quiz.versions.includes(paper.version)) return paper.version;
  const keyed = quiz.versions.filter((v) => quiz.key[v].some((a) => a.length));
  return keyed.length === 1 ? keyed[0] : null;
}

// Unclear question marks only (not counting a missing version).
export function unclearCount(paper, quiz) {
  let n = 0;
  for (let q = 0; q < quiz.points.length; q++) {
    const s = paper.statuses[q];
    if (s === 'ambiguous' || (s === 'multiple' && !expectsCombo(quiz, q))) n++;
  }
  return n;
}

// { version, score, max, items: [{ answer, response, accepted, correct, points, possible }] }
// A question with no accepted responses isn't scored. score is null when the
// version is unknown.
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
    const response = responseOf(answer);
    const possible = accepted.length ? quiz.points[i] ?? 1 : 0;
    const correct = accepted.length > 0 && response !== '' && accepted.includes(response);
    const points = correct ? possible : 0;
    score += points;
    max += possible;
    items.push({ answer, response, accepted, correct, points, possible });
  }
  return { version, score, max, items };
}

// Does question q expect more than one bubble (in any version's key)?
export function expectsCombo(quiz, q) {
  return quiz.versions.some((v) => (quiz.key[v][q] ?? []).some((r) => r.length > 1));
}

export function needsReview(paper, quiz) {
  const version = quiz.versions.length > 1 && !paperVersion(quiz, paper) ? 1 : 0;
  return unclearCount(paper, quiz) + version;
}

// One question's accepted responses from text: "A / C", "C+D" (or "CD"),
// "C / C+D", "-". Order is kept: the first response is the one the key
// editor's letter buttons show and edit.
// Letters outside `choices` are dropped; each response is sorted, unique.
export function parseResponses(text, choices) {
  const valid = new Set(choices);
  const out = [];
  for (const part of String(text).toUpperCase().split(/[/|]/)) {
    const r = responseOf([...part].filter((c) => valid.has(c)));
    if (r && !out.includes(r)) out.push(r);
  }
  return out;
}

// Display: 'CD' -> 'C+D'; ['C', 'CD'] -> 'C / C+D'.
export const formatResponse = (r) => [...r].join('+');
export const formatResponses = (accepted) => accepted.map(formatResponse).join(' / ');

// A whole key from pasted text. Without spaces/commas/digits it's one
// character per question ("CBDA-E", "-" = blank). Otherwise tokens, with
// question numbers ignored: "1C 2C+D 3B/D 4-" or "C, C+D, B/D".
export function parseKeyText(text, choices, n) {
  const s = String(text).toUpperCase().trim();
  let tokens;
  if (!/[\s,;\d]/.test(s)) tokens = [...s];
  else tokens = s.split(/[\s,;]+|(?<=\D)(?=\d)/).map((t) => t.replace(/^\d+[.):]?/, '')).filter(Boolean);
  const key = tokens.slice(0, n).map((t) => (t === '-' ? [] : parseResponses(t, choices)));
  while (key.length < n) key.push([]);
  return key;
}

// A key from a scanned key sheet (first n questions). Several bubbles on a
// key sheet = that combination is the answer; unclear marks are left blank
// and returned so the editor can highlight them.
export function keyFromScan(res, n) {
  const unclear = [];
  const key = Array.from({ length: n }, (_, q) => {
    const r = res.questions[q];
    if (!r) return [];
    if (r.status === 'ambiguous') unclear.push(q);
    return r.status === 'ok' || r.status === 'multiple' ? [responseOf(r.marks)] : [];
  });
  return { key, unclear };
}
