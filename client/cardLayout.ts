import {
  CARD_HEIGHT,
  CARD_WIDTH,
  FIELD_PILE_AREA_SIZE,
  FIELD_STACK_CARD_GAP,
} from "../shared/CardLocations";

export const CARD_BASE_SCALE = 1.1;
const baseWidth = CARD_WIDTH * CARD_BASE_SCALE;
const ratio = CARD_HEIGHT / CARD_WIDTH;
export type Point = [number, number];
export type Rect = { left: number; top: number; width: number; height: number };
export type Hand = Rect & {
  scale: number;
  cardWidth: number;
  cardHeight: number;
  labelWidth: number;
  columns: number[];
  nameTop: number;
  workTop: number;
  pounceTop: number;
  spread: number;
  local: boolean;
  full: boolean;
};

export const MIN_GRAB_HEIGHT = 24;
export const COMPACT_HAND_WIDTH = 528;
export const HAND_FRAME_INSET = 7; // 6px inset plus the inner border
const maxSteps = 12;
const rankHeight = 0.4; // Fraction of card width needed for a covered corner.
const headingHeight = 0.55;
const fullRunHeight = headingHeight + ratio + maxSteps * rankHeight;
const fullHandWidth = 9.1;

// Budget for a king-to-ace run before dealing, independently of the cards.
function handHeightForRun(width: number, grabHeight: number) {
  const targetWidth = Math.min(width / fullHandWidth, grabHeight / rankHeight);
  return targetWidth * (ratio + headingHeight) + maxSteps * grabHeight;
}

// The original touch hand used a 528px canvas and a 1.2x card scale.
// Reserve the grips separately so a long run never shrinks the whole hand.
export function compactHandMetrics(
  width: number,
  landscape: boolean,
  space: number,
  longestRun: number
) {
  const target = baseWidth * 1.2 * Math.min(1, width / COMPACT_HAND_WIDTH);
  const rank = (width / fullHandWidth) * rankHeight;
  const grip = landscape ? 17 : Math.max(17, Math.min(rank, MIN_GRAB_HEIGHT));
  const grips = maxSteps * grip;
  // On the shortest landscape phones the label row won't fit above a run.
  const labelRow = landscape ? 17 : 19;
  const heading = space < grips + target * ratio + labelRow ? 6 : labelRow;
  const cardWidth = Math.min(
    target,
    Math.max(space / fullRunHeight, (space - grips - heading) / ratio)
  );
  // Leave eight cards' worth of room even at the deal. A ninth card can
  // still get 24px per step. Longer runs keep at least the full-run grip.
  const steps = Math.max(7, longestRun - 1);
  const needed = Math.max(steps * grip, Math.min(steps, 8) * MIN_GRAB_HEIGHT);
  return {
    cardWidth,
    heading,
    maxOffset: Math.max(0, grips - needed),
    minHeight: Math.min(space, heading + cardWidth * ratio + grips),
  };
}

export function localHandHeight(
  width: number,
  available: number,
  bottomMargin: number
) {
  const desired = handHeightForRun(width, MIN_GRAB_HEIGHT);
  // Leave enough space for the felt even on short screens.
  return Math.min(
    available * 0.53,
    Math.max(available * 0.45, desired - bottomMargin)
  );
}

export function handGeometry(
  rect: Rect,
  full: boolean,
  zoom: number,
  playBottom?: number,
  compact?: ReturnType<typeof compactHandMetrics>
): Hand {
  const { left, top, width, height } = rect;
  const local = playBottom !== undefined;
  const space = local ? Math.max(0, playBottom - top) : height;
  const naturalWidth = width / (full ? fullHandWidth : 8.55);
  const cardWidth = local
    ? (compact?.cardWidth ?? Math.min(naturalWidth, space / fullRunHeight)) *
      Math.min(zoom, 1)
    : Math.min(
        naturalWidth * Math.min(zoom, 1),
        (height * zoom) / (full ? 3.85 : 3.05),
        height / (full ? 3.3 : 2.85)
      );
  const cardHeight = cardWidth * ratio;
  // On phones let adjacent edges overlap a little, keeping clear breaks
  // on either side of the work piles and both outside cards in the frame.
  const naturalGap = cardWidth * (full ? 0.18 : 0.12);
  const groupGap = compact
    ? cardWidth * 0.15
    : local
      ? Math.min(cardWidth, (width - 8.6 * cardWidth) / 2)
      : naturalGap * 1.55;
  const freeWidth = width - 2 * HAND_FRAME_INSET - 7 * cardWidth - 2 * groupGap;
  const gap = compact ? Math.min(naturalGap, freeWidth / 6) : naturalGap;
  const start = left + (width - 7 * cardWidth - 6 * gap - 2 * groupGap) / 2;
  const columns = Array.from(
    { length: 7 },
    (_, i) =>
      start +
      i * (cardWidth + gap) +
      (i > 0 ? groupGap : 0) +
      (i > 4 ? groupGap : 0)
  );
  const nameTop = local
    ? top + 0.06 * cardWidth
    : top + Math.max(0, height - (full ? 4.8 : 3.6) * cardWidth) / 2;
  const heading = compact?.heading ?? headingHeight * cardWidth;
  const workTop = local
    ? top + (cardWidth >= 32 ? heading : 6)
    : nameTop + (full ? 1.07 : 0.81) * cardWidth;
  const bottom = playBottom ?? top + height - 0.24 * cardWidth;
  const spread = Math.max(0, bottom - workTop - cardHeight);
  const pounceTop =
    workTop + Math.min(spread, (local ? 1.23 : full ? 0.57 : 0.36) * cardWidth);
  return {
    ...rect,
    cardWidth,
    cardHeight,
    labelWidth: Math.min(naturalWidth, cardWidth),
    scale: cardWidth / baseWidth,
    columns,
    local,
    nameTop,
    workTop,
    pounceTop,
    spread,
    full,
  };
}

// All four columns start on the same line, including empty drop targets.
export function stackGeometry(hand: Hand, length: number) {
  const steps = Math.max(0, length - 1);
  const preferred = hand.local
    ? Math.max(MIN_GRAB_HEIGHT, hand.cardWidth * rankHeight)
    : hand.cardWidth * 0.36;
  const gap = Math.min(
    hand.cardHeight,
    preferred,
    hand.spread / Math.max(1, steps)
  );
  return { top: hand.workTop, height: hand.cardHeight + steps * gap, gap };
}

export type Field = Rect & {
  scale: number;
  cardWidth: number;
  cardHeight: number;
  insetX: number;
  insetY: number;
  rangeX: number;
  rangeY: number;
};

// The original phone field maps a 500-unit pile area onto a 577-unit
// square. Cards and drop positions share that scale, including at the edges.
export function compactFieldGeometry(rect: Rect): Field {
  const scale = rect.width / (FIELD_PILE_AREA_SIZE + CARD_HEIGHT);
  const range = FIELD_PILE_AREA_SIZE * scale;
  return {
    ...rect,
    scale,
    cardWidth: baseWidth * scale,
    cardHeight: CARD_HEIGHT * CARD_BASE_SCALE * scale,
    insetX: 0,
    insetY: 0,
    rangeX: range,
    rangeY: range,
  };
}

// The desktop field leaves a margin for the corners of rotated cards.
export function fieldGeometry(rect: Rect, zoom: number): Field {
  const { width, height } = rect;
  const margin = Math.min(width, height) * 0.036;
  const label = Math.min(height * 0.08, 36);
  const cardWidth = Math.min(height / 7.45, width / 9.4) * zoom;
  const cardHeight = cardWidth * ratio;
  const scale = cardWidth / baseWidth;
  const diagonal = Math.hypot(cardWidth, cardHeight);
  return {
    ...rect,
    cardWidth,
    cardHeight,
    scale,
    insetX: margin + (diagonal - cardWidth) / 2,
    insetY: margin + label + (diagonal - cardHeight) / 2,
    rangeX: Math.max(0, width - 2 * margin - diagonal),
    rangeY: Math.max(
      0,
      height -
        label -
        2 * margin -
        diagonal -
        maxSteps * FIELD_STACK_CARD_GAP * scale
    ),
  };
}

const unit = (x: number) => Math.max(0, Math.min(1, x));

export function fieldPoint(field: Field, [x, y]: readonly number[]): Point {
  return [
    field.left + field.insetX + unit(x) * field.rangeX,
    field.top + field.insetY + unit(y) * field.rangeY,
  ];
}

// The inverse of fieldPoint, relative to the felt's bounding box.
export function fieldPosition(field: Field, x: number, y: number): Point {
  return [
    field.rangeX ? unit((x - field.insetX) / field.rangeX) : 0.5,
    field.rangeY ? unit((y - field.insetY) / field.rangeY) : 0.5,
  ];
}

// The drag origin and felt are both relative to the board, including on
// phones where safe-area padding shifts the board inside the viewport.
export function fieldDropPosition(
  field: Field,
  [x, y]: Point,
  delta: { x: number; y: number } | null
): Point {
  return fieldPosition(
    field,
    x - field.left + (delta?.x ?? 0),
    y - field.top + (delta?.y ?? 0)
  );
}
