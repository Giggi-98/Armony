'use strict';

// Geometria Mini-Player calibrata su ShadeTube (src/app/MiniLayout.h):
// 3 modalità (strip 380x56, square 240x240 ridimensionabile 168..480, wide 520x168),
// aggancio ai bordi dell'area di lavoro (margine 12px, soglia 20px) e cambio modalità ancorato.

const MODES = ['strip', 'square', 'wide'];
const SIZES = {
  strip: { width: 380, height: 56 },
  square: { width: 240, height: 240 },
  wide: { width: 520, height: 168 },
};
const SQUARE_MIN = 168;
const SQUARE_MAX = 480;
const SNAP_MARGIN = 12;
const SNAP_THRESHOLD = 20;
const ANCHOR_SLACK = 6;

function clampSquare(side) {
  const n = Number(side) || SIZES.square.width;
  return Math.round(Math.max(SQUARE_MIN, Math.min(SQUARE_MAX, n)));
}

function sizeFor(mode, squareSide = 240) {
  if (mode === 'square') {
    const s = clampSquare(squareSide);
    return { width: s, height: s };
  }
  return { ...(SIZES[mode] || SIZES.strip) };
}

function nextMode(mode) {
  const idx = MODES.indexOf(mode);
  return MODES[(idx + 1) % MODES.length];
}

function defaultPlace(work, width, height) {
  return {
    x: Math.round(work.x + work.width - width - SNAP_MARGIN),
    y: Math.round(work.y + work.height - height - SNAP_MARGIN),
    width,
    height,
  };
}

function fitInto(rect, work) {
  const w = Math.min(rect.width, work.width);
  const h = Math.min(rect.height, work.height);
  const x = Math.max(work.x, Math.min(work.x + work.width - w, rect.x));
  const y = Math.max(work.y, Math.min(work.y + work.height - h, rect.y));
  return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
}

function snapToWork(rect, work) {
  let { x, y, width, height } = rect;
  const leftTarget = work.x + SNAP_MARGIN;
  const rightTarget = work.x + work.width - width - SNAP_MARGIN;
  const topTarget = work.y + SNAP_MARGIN;
  const bottomTarget = work.y + work.height - height - SNAP_MARGIN;

  const dLeft = Math.abs(x - leftTarget);
  const dRight = Math.abs(x - rightTarget);
  if (dLeft <= SNAP_THRESHOLD && dLeft <= dRight) x = leftTarget;
  else if (dRight <= SNAP_THRESHOLD) x = rightTarget;

  const dTop = Math.abs(y - topTarget);
  const dBottom = Math.abs(y - bottomTarget);
  if (dTop <= SNAP_THRESHOLD && dTop <= dBottom) y = topTarget;
  else if (dBottom <= SNAP_THRESHOLD) y = bottomTarget;

  return fitInto({ x, y, width, height }, work);
}

function anchorFor(rect, work) {
  const edge = SNAP_MARGIN + ANCHOR_SLACK;
  let h = 'center';
  if (rect.x - work.x <= edge) h = 'start';
  else if (work.x + work.width - (rect.x + rect.width) <= edge) h = 'end';
  else {
    const cx = (rect.x + rect.width / 2 - work.x) / Math.max(1, work.width);
    if (cx < 1 / 3) h = 'start';
    else if (cx > 2 / 3) h = 'end';
  }
  let v = 'center';
  if (rect.y - work.y <= edge) v = 'start';
  else if (work.y + work.height - (rect.y + rect.height) <= edge) v = 'end';
  else {
    const cy = (rect.y + rect.height / 2 - work.y) / Math.max(1, work.height);
    if (cy < 1 / 3) v = 'start';
    else if (cy > 2 / 3) v = 'end';
  }
  return { h, v };
}

function resizeAround(rect, width, height, anchor) {
  let x = rect.x;
  let y = rect.y;
  if (anchor.h === 'end') x = rect.x + rect.width - width;
  else if (anchor.h === 'center') x = rect.x + (rect.width - width) / 2;
  if (anchor.v === 'end') y = rect.y + rect.height - height;
  else if (anchor.v === 'center') y = rect.y + (rect.height - height) / 2;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

module.exports = {
  MODES,
  SQUARE_MIN,
  SQUARE_MAX,
  clampSquare,
  sizeFor,
  nextMode,
  defaultPlace,
  fitInto,
  snapToWork,
  anchorFor,
  resizeAround,
};
