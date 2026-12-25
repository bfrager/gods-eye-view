/**
 * The symbols AR experiences are marked with: one per likely subject and per
 * kind of content, drawn alike on the map marker and the item card.
 */

/** Stroked paths on a 36-unit square, inside the marker's disc. */
const GLYPHS = {
  // A cube: any AR experience, and a 3D object.
  model: 'M18 9l8 4.5v9L18 27l-8-4.5v-9zM10 13.5l8 4.5 8-4.5M18 18v9',
  points:
    'M17.4 10.5a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0-1.2 0M11.9 13.5a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0-1.2 0M22.9 13.5a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0-1.2 0M17.4 16.5a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0-1.2 0M11.9 20a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0-1.2 0M22.9 20a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0-1.2 0M17.4 23a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0-1.2 0',
  splat:
    'M10 15a4 2.5 0 1 0 8 0a4 2.5 0 1 0-8 0M19 13a3.5 3 0 1 0 7 0a3.5 3 0 1 0-7 0M13 22.5a5 3 0 1 0 10 0a5 3 0 1 0-10 0',
  image: 'M10 11h16v14H10zM10 22l5-5 4 4 2.5-2.5L26 23M21.5 14.5h.01',
  video: 'M14 11l11 7-11 7z',
  audio: 'M10 16v4M14 12.5v11M18 9.5v17M22 13v10M26 16v4',
  text: 'M11 12h14M11 16h14M11 20h14M11 24h8',
  web: 'M9.5 18a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0M9.5 18h17M18 9.5c-5 5-5 12 0 17M18 9.5c5 5 5 12 0 17',
  live: 'M9 18h4l3-7 4 14 3-7h4',
  plants: 'M18 9l5.5 7h-3l4.5 6H11l4.5-6h-3zM18 22v5',
  sealife:
    'M9.5 18c4-6.5 10-6.5 13.5 0-3.5 6.5-9.5 6.5-13.5 0zM23 18l4-4v8zM14 17h.01',
  birds: 'M8.5 15c4-3 7.5-1.5 9.5 3 2-4.5 5.5-6 9.5-3M18 18v3',
  animals:
    'M13 24c0-3 2.5-5 5-5s5 2 5 5-2.5 2-5 2-5 1-5-2zM10.3 17a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0-1.8 0M14.6 12.5a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0-1.8 0M19.6 12.5a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0-1.8 0M23.9 17a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0-1.8 0',
  water:
    'M9 14c3-3 6 3 9 0s6 3 9 0M9 19c3-3 6 3 9 0s6 3 9 0M9 24c3-3 6 3 9 0s6 3 9 0',
  weather:
    'M13 23.5a4 4 0 0 1 0-8 5.5 5.5 0 0 1 10.5 1.5 3.3 3.3 0 0 1-.5 6.5z',
  space:
    'M13 18a5 5 0 1 0 10 0a5 5 0 1 0-10 0M13.5 20c-4 2.5-5.5 4-5 4.8 1 1.2 7-1.5 12-5s8.5-7 7.5-8.3c-.6-.8-3 0-6 1.7',
  music:
    'M14.5 24V12l10-2v12M9.5 24a2.5 2.2 0 1 0 5 0a2.5 2.2 0 1 0-5 0M19.5 22a2.5 2.2 0 1 0 5 0a2.5 2.2 0 1 0-5 0',
  light:
    'M14 18a4 4 0 1 0 8 0a4 4 0 1 0-8 0M18 8.5v2.5M18 25v2.5M8.5 18H11M25 18h2.5M11.3 11.3l1.8 1.8M22.9 22.9l1.8 1.8M24.7 11.3l-1.8 1.8M13.1 22.9l-1.8 1.8',
  art: 'M18 9.5c-5 0-9 3.7-9 8.5s4 8.5 8 8.5c2.5 0 1-3 2-4.5 1.2-1.8 8 .5 8-4.5S23 9.5 18 9.5zM14 15.5h.01M19 13.5h.01M23 16.5h.01',
  heritage:
    'M9.5 15L18 9.5l8.5 5.5zM12 15.5V24M18 15.5V24M24 15.5V24M9.5 26h17',
  buildings:
    'M11 26V10h8v16M19 15.5h6V26M9 26h18M15 14v.01M15 18v.01M15 22v.01M22 19v.01M22 22.5v.01',
  games:
    'M12 13h12c4 0 5 11 1.5 11-2 0-2.5-3-4.5-3h-6c-2 0-2.5 3-4.5 3C7 24 8 13 12 13zM14 15.5v3M12.5 17h3M22 17h.01',
  food: 'M13 9.5v17M10.5 9.5v4.5c0 3 5 3 5 0V9.5M23 26.5v-17c-3.5 2-3.5 9 0 10',
  transport:
    'M12 10h12v13H12zM12 17h12M15 26l-1.5-3M21 26l1.5-3M15 20h.01M21 20h.01',
};

const has = (name) => typeof name === 'string' && Object.hasOwn(GLYPHS, name);

/** The symbol for a place: its subject's, else its content's, else the cube. */
export function arMark({ subject = null, contents = null } = {}) {
  return [subject, contents?.kind].find(has) ?? 'model';
}

const strokes = (name, ink) =>
  `<path d="${GLYPHS[has(name) ? name : 'model']}" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;

const svg = (box, size, body) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${box}">${body}</svg>`,
  )}`;

/** The map marker: a disc in the provider's colour; made-up places a ring. */
export function arMarkerImage({ color, sample }, mark = 'model') {
  const disc = sample
    ? `fill="#0b1420" fill-opacity="0.55" stroke="${color}" stroke-width="2.5" stroke-dasharray="4 2.5"`
    : `fill="${color}" stroke="#ffffff" stroke-width="2"`;
  return svg(
    '0 0 36 36',
    104,
    `<circle cx="18" cy="18" r="16" ${disc}/>${strokes(mark, sample ? color : '#0b1420')}`,
  );
}

const marks = new Map();

/** The bare symbol, for the item card to tint. */
export function arMarkSprite(mark) {
  const name = has(mark) ? mark : 'model';
  if (!marks.has(name))
    marks.set(name, svg('7 7 22 22', 64, strokes(name, '#000')));
  return marks.get(name);
}
