// Renders a layout (from layout.js) as a standalone SVG string sized in mm.
// Optional `fill` marks bubbles solid, which produces answer-key cards.
//
//   fill = { answers: ['C', 'B', null, ...], version: 'A' }

const FONT = 'Helvetica, Arial, sans-serif';
const BUBBLE_STROKE = '#8a8a8a';
const BUBBLE_TEXT = '#9a9a9a';

export function renderSVG(layout, fill = {}) {
  const { width: W, height: H, bubbleRadius: r } = layout;
  const answers = fill.answers ?? [];
  const out = [];
  const f = (v) => +v.toFixed(2);

  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">`,
    `<rect width="${W}" height="${H}" fill="#fff"/>`,
  );

  for (const fd of Object.values(layout.fiducials)) {
    out.push(`<rect x="${f(fd.x)}" y="${f(fd.y)}" width="${fd.size}" height="${fd.size}" fill="#000"/>`);
    if (fd.kind === 'ring') {
      const h = layout.fidHole;
      out.push(`<rect x="${f(fd.cx - h / 2)}" y="${f(fd.cy - h / 2)}" width="${h}" height="${h}" fill="#fff"/>`);
    }
  }

  const text = (t, attrs = '') =>
    `<text x="${f(t.x)}" y="${f(t.y)}" font-size="${t.size}" font-family="${FONT}" ${attrs}>${escapeXML(t.text)}</text>`;

  if (layout.title) out.push(text(layout.title, 'font-weight="bold"'));
  if (layout.nameLabel) out.push(text(layout.nameLabel));
  if (layout.nameBox) {
    const b = layout.nameBox;
    out.push(`<rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${b.h}" fill="none" stroke="#000" stroke-width="0.5"/>`);
  }
  if (layout.versionLabel) out.push(text(layout.versionLabel));
  for (const b of layout.versionBubbles) out.push(bubble(b, r, b.choice === fill.version, f));

  for (const q of layout.questions) {
    out.push(
      `<text x="${f(q.label.x)}" y="${f(q.label.y)}" font-size="3.6" font-family="${FONT}" text-anchor="end">${q.n}</text>`,
    );
    const ans = answers[q.n - 1];
    for (const b of q.bubbles) out.push(bubble(b, r, b.choice === ans, f));
  }

  for (const c of layout.idCells ?? []) {
    if (c.bit) out.push(`<rect x="${f(c.x)}" y="${f(c.y)}" width="${f(c.w)}" height="${f(c.h)}" fill="#000"/>`);
  }

  out.push(text(layout.footer, `text-anchor="middle" fill="${BUBBLE_TEXT}"`));
  out.push('</svg>');
  return out.join('\n');
}

function bubble(b, r, filled, f) {
  if (filled) return `<circle cx="${f(b.x)}" cy="${f(b.y)}" r="${r - 0.15}" fill="#111"/>`;
  return (
    `<circle cx="${f(b.x)}" cy="${f(b.y)}" r="${r - 0.15}" fill="none" stroke="${BUBBLE_STROKE}" stroke-width="0.3"/>` +
    `<text x="${f(b.x)}" y="${f(b.y + 0.85)}" font-size="2.4" font-family="${FONT}" text-anchor="middle" fill="${BUBBLE_TEXT}">${b.choice}</text>`
  );
}

function escapeXML(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
}

// Parses a pasted key such as "CBDACDCEBB" or "1C 2B 3D" into an array of
// choice labels (null for blanks). Only labels valid for `choices` count.
export function parseKey(input, choices, questions) {
  const valid = new Set(choices);
  const letters = String(input).toUpperCase().replace(/\d+/g, ' ').split('').filter((c) => valid.has(c) || c === '-');
  const answers = letters.slice(0, questions).map((c) => (c === '-' ? null : c));
  while (answers.length < questions) answers.push(null);
  return answers;
}
