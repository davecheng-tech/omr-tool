// Ground truth for the photos in test-photos/ (fake names only).
// Sheets printed from tests/print/l2-test-sheets.typ; answers in
// tests/print/cards.js. Codes: a letter, null = blank, 'A+C' = several marks.

import { CARDS } from './print/cards.js';

export const SHEETS = Object.fromEntries(
  Object.entries(CARDS).map(([k, c]) => [k, { config: c.config, answers: c.answers, version: c.version ?? null }]),
);
export const CONDITIONS = ['flat', 'angled', 'far'];
