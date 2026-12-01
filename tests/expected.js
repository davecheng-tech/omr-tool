// Ground truth for the photos in test-photos/ (fake names only).
// All printed as layout v1 (no ID strip), so the harness passes the config.
// Answer codes: a letter, null = blank, 'A+C' = several marks expected.

const cycle = (n, seq) => Array.from({ length: n }, (_, i) => seq[i % seq.length]);

const S25 = { layoutVersion: 1, title: 'OMR Test 25Q', questions: 25, choiceSet: 'ABCDE', versions: 2, nameField: true };

const s3 = cycle(25, 'ABCDE');
s3[3 - 1] = null;
s3[5 - 1] = 'A+C';

export const SHEETS = {
  s1: { config: S25, answers: cycle(25, 'ABCDE'), version: 'A' },
  // Pen Q1–12, light pencil Q13–25, some check marks and sloppy fills.
  s2: { config: S25, answers: cycle(25, 'EDCBA'), version: 'B' },
  // Q3 blank (Q7 was planned blank but B is filled on the printed sheet).
  // Q5 A+C. Q10: B erased, E filled. Q14: C crossed out, D filled.
  s3: { config: S25, answers: s3, version: null },
  s4: {
    config: { layoutVersion: 1, title: 'OMR Test 50Q', questions: 50, choiceSet: 'ABCDE', versions: 4, nameField: true },
    answers: cycle(50, 'ABCDE'),
    version: 'C',
  },
  s5: {
    config: { layoutVersion: 1, title: 'OMR Test TF', questions: 10, choiceSet: 'TF', versions: 0, nameField: true },
    answers: cycle(10, 'TF'),
    version: null,
  },
};

export const CONDITIONS = ['flat', 'angle', 'uneven', 'rotated'];

// Layout L2 sheets (ID strip), printed from tests/print/l2-test-sheets.typ.
// Scanned with NO settings: they must identify themselves.
import { CARDS } from './print/cards.js';

export const L2_SHEETS = Object.fromEntries(
  Object.entries(CARDS).map(([k, c]) => [k, { config: c.config, answers: c.answers, version: c.version ?? null, identify: true }]),
);
export const L2_CONDITIONS = ['flat', 'angled', 'far'];
