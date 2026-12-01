// Sheet geometry. Pure functions: config in, layout out.
//
// The same layout object drives both the printed sheet (render-svg.js) and,
// later, the scanner, which maps the four corner fiducials to these
// coordinates and samples each bubble at its known position.
//
// All units are millimetres at 100% print scale, origin at the card's
// top-left corner. Because the scanner works from fiducial centres, the card
// can be printed or embedded at any scale.
//
// IMPORTANT: printed sheets outlive code changes. If any geometry constant
// below changes, bump LAYOUT_VERSION and keep the old constants reachable so
// stored quizzes keep scanning against the sheets that were actually printed.

import { encodeSheetId, cellU, ID_SPAN } from './sheet-id.js';

export const LAYOUT_VERSION = 2;

export const CHOICE_SETS = {
  ABCDE: ['A', 'B', 'C', 'D', 'E'],
  ABCD: ['A', 'B', 'C', 'D'],
  ABC: ['A', 'B', 'C'],
  TF: ['T', 'F'],
  AB: ['A', 'B'],
};

export const MAX_QUESTIONS = 100;
export const VERSION_LABELS = ['A', 'B', 'C', 'D'];

const GEOMETRY = {
  1: {
    margin: 4,        // card edge -> fiducial outer edge
    fid: 6,           // fiducial square side
    fidHole: 2.4,     // white centre of the top-left (orientation) fiducial
    pad: 3,           // fiducial -> content
    r: 2.5,           // bubble radius
    px: 6.4,          // choice pitch (horizontal)
    py: 6.8,          // row pitch (vertical)
    groupEvery: 5,    // extra space after every N rows, to help students track rows
    groupGap: 2.4,
    numW: 7.5,        // width reserved for the question number
    colGap: 6,
    titleH: 6,
    labelH: 5,        // "Name" label above the box
    nameBoxH: 11,
    headerGap: 5,
    minNameW: 64,
    versionLabelW: 16,
    bottom: 11,       // last bubble edge -> card bottom (holds footer + fiducials)
  },
};
// v2: the title row is always reserved (a title is cosmetic, so one printed
// stack fits any quiz), and a sheet-ID strip sits between the bottom
// fiducials with the footer text below it.
GEOMETRY[2] = {
  ...GEOMETRY[1],
  titleAlways: true,
  idStrip: { h: 2.4, maxW: 2, fill: 0.6 }, // cell height, max width (mm), width / pitch
  footerSize: 2.2,
  footerBaseline: 1.4, // above the card bottom
};

export const LAYOUT_VERSIONS = Object.keys(GEOMETRY).map(Number);

export function autoColumns(n) {
  if (n <= 15) return 1;
  if (n <= 40) return 2;
  if (n <= 75) return 3;
  return 4;
}

export function normalizeConfig(config = {}) {
  const clampInt = (v, lo, hi, dflt) => {
    const n = Number.parseInt(v, 10);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
  };
  const choiceSet = CHOICE_SETS[config.choiceSet] ? config.choiceSet : 'ABCDE';
  const questions = clampInt(config.questions, 1, MAX_QUESTIONS, 25);
  const columns = config.columns === 'auto' || config.columns == null
    ? 'auto'
    : clampInt(config.columns, 1, 4, 'auto');
  const versions = clampInt(config.versions, 0, VERSION_LABELS.length, 0);
  return {
    layoutVersion: GEOMETRY[config.layoutVersion] ? Number(config.layoutVersion) : LAYOUT_VERSION,
    title: String(config.title ?? '').slice(0, 80),
    questions,
    choiceSet,
    columns,
    versions: versions === 1 ? 2 : versions, // one version needs no bubbles
    nameField: config.nameField !== false,
  };
}

export function computeLayout(rawConfig) {
  const config = normalizeConfig(rawConfig);
  const g = GEOMETRY[config.layoutVersion];
  const choices = CHOICE_SETS[config.choiceSet];
  const nC = choices.length;
  const cols = config.columns === 'auto'
    ? autoColumns(config.questions)
    : Math.min(config.columns, config.questions);
  const rows = Math.ceil(config.questions / cols);

  const colW = g.numW + nC * g.px;
  const contentW = cols * colW + (cols - 1) * g.colGap;
  const versionW = config.versions ? Math.max(g.versionLabelW, config.versions * g.px) : 0;
  const headerMinW = (config.nameField ? g.minNameW : 0) + (config.versions ? versionW + 4 : 0);
  const innerW = Math.max(contentW, headerMinW, 40);
  const innerX = g.margin + g.fid + g.pad;
  const width = innerX * 2 + innerW;

  let y = g.margin;

  let title = null;
  if (config.title || g.titleAlways) {
    if (config.title) title = { text: config.title, x: innerX, y: y + 4, size: 4 };
    y += g.titleH;
  }

  let nameBox = null;
  let nameLabel = null;
  const versionBubbles = [];
  let versionLabel = null;
  if (config.nameField || config.versions) {
    const labelY = y + 3.8;
    const boxY = y + g.labelH;
    if (config.nameField) {
      const w = innerW - (config.versions ? versionW + 4 : 0);
      nameLabel = { text: 'Name', x: innerX, y: labelY, size: 3.8 };
      nameBox = { x: innerX, y: boxY, w, h: g.nameBoxH };
    }
    if (config.versions) {
      const vx = innerX + innerW - versionW;
      versionLabel = { text: 'Version', x: vx, y: labelY, size: 3.8 };
      const first = vx + (versionW - config.versions * g.px) / 2 + g.px / 2;
      for (let i = 0; i < config.versions; i++) {
        versionBubbles.push({ choice: VERSION_LABELS[i], x: first + i * g.px, y: boxY + g.nameBoxH / 2 });
      }
    }
    y = boxY + g.nameBoxH + g.headerGap;
  } else {
    y = Math.max(y, g.margin + g.fid + g.pad);
  }

  const rowY = (i) => y + g.r + i * g.py + Math.floor(i / g.groupEvery) * g.groupGap;
  const contentX = innerX + (innerW - contentW) / 2;

  const questions = [];
  for (let q = 0; q < config.questions; q++) {
    const col = Math.floor(q / rows);
    const row = q % rows;
    const colX = contentX + col * (colW + g.colGap);
    const cy = rowY(row);
    questions.push({
      n: q + 1,
      label: { x: colX + g.numW - 1.6, y: cy + 1.3 },
      bubbles: choices.map((choice, j) => ({ choice, x: colX + g.numW + g.r + j * g.px, y: cy })),
    });
  }

  const contentEnd = rowY(rows - 1) + g.r;
  const height = contentEnd + g.bottom;

  const fid = (x, y, kind) => ({ x, y, size: g.fid, kind, cx: x + g.fid / 2, cy: y + g.fid / 2 });
  const fiducials = {
    tl: fid(g.margin, g.margin, 'ring'),
    tr: fid(width - g.margin - g.fid, g.margin, 'solid'),
    bl: fid(g.margin, height - g.margin - g.fid, 'solid'),
    br: fid(width - g.margin - g.fid, height - g.margin - g.fid, 'solid'),
  };

  const footer = {
    text: `${config.questions}Q · ${choices.join('')} · L${config.layoutVersion}`,
    x: width / 2,
    y: g.footerBaseline ? height - g.footerBaseline : height - g.margin - 1.6,
    size: g.footerSize ?? 2.4,
  };

  let idCells = null;
  if (g.idStrip) {
    const bits = encodeSheetId(config, cols);
    const x0 = fiducials.bl.cx;
    const span = fiducials.br.cx - x0;
    const pitch = (span * (ID_SPAN[1] - ID_SPAN[0])) / bits.length;
    const w = Math.min(g.idStrip.maxW, pitch * g.idStrip.fill);
    idCells = bits.map((bit, i) => ({ bit, x: x0 + cellU(i) * span - w / 2, y: fiducials.bl.cy - g.idStrip.h / 2, w, h: g.idStrip.h }));
  }

  return {
    config,
    choices,
    width: round(width),
    height: round(height),
    bubbleRadius: g.r,
    fidHole: g.fidHole,
    columns: cols,
    rows,
    fiducials,
    title,
    nameLabel,
    nameBox,
    versionLabel,
    versionBubbles,
    questions,
    footer,
    idCells,
  };
}

function round(v) {
  return Math.round(v * 100) / 100;
}
