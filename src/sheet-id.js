// Machine-readable sheet ID: a row of small squares printed between the two
// bottom fiducials (layout v2+). It encodes everything that moves bubbles, so
// the scanner can read any sheet without being told its settings.
//
// Cells are placed at fixed FRACTIONS of the distance between the bottom
// fiducial centres, not at fixed millimetres. The scanner can then find them
// from the four fiducial centres alone (a homography to the unit square),
// before it knows the card's size.
//
// 24 cells, MSB first:
//   1  start (always 1)
//   2  layout version - 2
//   7  questions (1-100)
//   3  choice set index
//   2  columns - 1
//   2  version bubbles (0, 2, 3, 4 -> 0..3)
//   1  name box
//   5  CRC-5 of the 17 data bits
//   1  end (always 1)

export const ID_CELLS = 24;
export const ID_SPAN = [0.1, 0.9]; // fraction of the bottom fiducial-centre distance
// Printed sheets depend on these orders: append only, never reorder.
const CHOICE_KEYS = ['ABCDE', 'ABCD', 'ABC', 'TF', 'AB'];
const VERSION_CODES = [0, 2, 3, 4];

// u (0..1 along bottom-left -> bottom-right fiducial centre) of cell i's centre.
export function cellU(i) {
  const [a, b] = ID_SPAN;
  return a + ((i + 0.5) * (b - a)) / ID_CELLS;
}

// config must be normalised, with `columns` resolved to a number.
export function encodeSheetId(config, columns) {
  const data = [
    ...toBits(config.layoutVersion - 2, 2),
    ...toBits(config.questions, 7),
    ...toBits(CHOICE_KEYS.indexOf(config.choiceSet), 3),
    ...toBits(columns - 1, 2),
    ...toBits(VERSION_CODES.indexOf(config.versions), 2),
    config.nameField ? 1 : 0,
  ];
  return [1, ...data, ...toBits(crc5(data), 5), 1];
}

// Returns a config for computeLayout(), or null if the bits aren't a valid ID.
export function decodeSheetId(bits) {
  if (bits.length !== ID_CELLS || bits[0] !== 1 || bits[ID_CELLS - 1] !== 1) return null;
  const data = bits.slice(1, 18);
  if (fromBits(bits.slice(18, 23)) !== crc5(data)) return null;
  let i = 0;
  const take = (n) => fromBits(data.slice(i, (i += n)));
  const layoutVersion = take(2) + 2;
  const questions = take(7);
  const choiceSet = CHOICE_KEYS[take(3)];
  const columns = take(2) + 1;
  const versions = VERSION_CODES[take(2)];
  const nameField = take(1) === 1;
  if (questions < 1 || questions > 100 || !choiceSet || columns > questions) return null;
  return { layoutVersion, questions, choiceSet, columns, versions, nameField, title: '' };
}

function toBits(v, n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push((v >> i) & 1);
  return out;
}

function fromBits(bits) {
  return bits.reduce((v, b) => (v << 1) | b, 0);
}

// CRC-5 (poly x^5 + x^2 + 1), init 0x1f so an all-white strip never passes.
function crc5(bits) {
  let crc = 0x1f;
  for (const b of bits) {
    const top = ((crc >> 4) & 1) ^ b;
    crc = (crc << 1) & 0x1f;
    if (top) crc ^= 0x05;
  }
  return crc;
}
