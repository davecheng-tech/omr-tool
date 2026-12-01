// Sheet settings <-> URL query (no student data is ever in it).
// Shared by the builder and the scanner so links between them round-trip.

import { CHOICE_SETS } from './layout.js';

export function configToParams(c) {
  const p = new URLSearchParams();
  if (c.title) p.set('title', c.title);
  p.set('q', c.questions);
  p.set('c', c.choiceSet);
  if (c.columns !== 'auto') p.set('cols', c.columns);
  if (c.versions) p.set('v', c.versions);
  if (!c.nameField) p.set('name', '0');
  return p.toString();
}

export function configFromParams(p) {
  return {
    title: p.get('title') ?? '',
    questions: p.get('q') ?? 25,
    choiceSet: CHOICE_SETS[p.get('c')] ? p.get('c') : 'ABCDE',
    columns: p.get('cols') ?? 'auto',
    versions: p.get('v') ?? 0,
    nameField: p.get('name') !== '0',
  };
}
