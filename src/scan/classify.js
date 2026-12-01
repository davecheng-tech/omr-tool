// Turns bubble darkness into answers.
//
// Darkness is normalised per sheet: 0 = this sheet's typical blank bubble,
// 1 = this sheet's typical filled bubble. That absorbs pen vs. pencil,
// lighting, and print density. Within a question, the darkest bubble wins
// only if it is clearly darker than the rest; anything doubtful is flagged
// for review instead of guessed.
//
// status: 'ok' | 'blank' | 'multiple' | 'ambiguous'

export const THRESHOLDS = {
  filled: 0.5,     // normalised level that counts as a mark on its own
  faint: 0.18,     // below this a bubble is blank (blanks measure <= ~0.1)
  rival: 0.6,      // a second bubble above this fraction of the top one is a rival
  lone: 0.33,      // a lighter mark still counts if the rest of its row is clean...
  clean: 0.12,     // ...meaning every other bubble is below this
  hint: 0.1,       // in an otherwise blank row, this much darkness gets flagged
};

export function classify(measured) {
  const darks = (q) => q.bubbles.map((b) => b.dark).filter(Number.isFinite);
  const rows = measured.questions.map(darks).filter((d) => d.length);
  // Typical blank: each question's lightest bubble (valid even on T/F sheets,
  // where half of all bubbles are filled).
  const blank = rows.length ? percentile(rows.map((d) => Math.min(...d)), 0.5) : 0;
  // Typical filled: the darker part of each question's darkest bubble.
  const tops = rows.map((d) => Math.max(...d)).filter((v) => v > blank + 0.12);
  const filled = Math.max(blank + 0.2, tops.length ? percentile(tops, 0.75) : blank + 0.4);
  const norm = (d) => (Number.isFinite(d) ? (d - blank) / (filled - blank) : NaN);

  const decide = (bubbles) => {
    const fills = bubbles.map((b) => ({ choice: b.choice, f: norm(b.dark) }));
    const ranked = [...fills].filter((x) => Number.isFinite(x.f)).sort((a, b) => b.f - a.f);
    const [top, second] = ranked;
    const unreadable = ranked.length < fills.length;
    const res = (status, marks) => ({ status, marks, fills });
    if (!top || top.f < THRESHOLDS.faint) {
      if (unreadable) return res('ambiguous', []);
      // Looks blank, but a bubble is a little darker than this sheet's blanks:
      // possibly a fill washed out by glare. Ask rather than call it blank.
      // (Tried: "letter hidden" via low speckle. Too noisy; flagged blanks.)
      const suspect = ranked.find((x) => x.f >= THRESHOLDS.hint);
      return suspect ? res('ambiguous', [suspect.choice]) : res('blank', []);
    }
    const s = second ? second.f : 0;
    const rivalry = Math.max(THRESHOLDS.faint, top.f * THRESHOLDS.rival);
    const rivals = ranked.filter((x) => x !== top && x.f >= rivalry);
    if (top.f >= THRESHOLDS.filled) {
      if (!rivals.length) return res(unreadable ? 'ambiguous' : 'ok', [top.choice]);
      const strong = [top, ...rivals.filter((x) => x.f >= THRESHOLDS.filled)];
      if (strong.length > 1 && strong.every((x) => x.f >= top.f * 0.75)) {
        return res('multiple', strong.map((x) => x.choice).sort());
      }
      return res('ambiguous', [top.choice]);
    }
    // A light mark (light pencil, glare on graphite) alone in a clean row.
    if (top.f >= THRESHOLDS.lone && s < THRESHOLDS.clean && !unreadable) return res('ok', [top.choice]);
    // A faint mark: probably intended, but worth a look.
    return res('ambiguous', s >= rivalry ? [] : [top.choice]);
  };

  const questions = measured.questions.map((q) => ({ n: q.n, ...decide(q.bubbles) }));
  const version = measured.version.length ? decide(measured.version) : null;
  return { questions, version, levels: { blank, filled }, measured };
}

function percentile(a, p) {
  const s = [...a].sort((x, y) => x - y);
  if (!s.length) return NaN;
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}
