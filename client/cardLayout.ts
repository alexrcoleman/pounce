import {
  CARD_HEIGHT,
  CARD_WIDTH,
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
  columns: number[];
  nameTop: number;
  workTop: number;
  pounceTop: number;
  spread: number;
  playBounds?: { top: number; bottom: number };
  full: boolean;
};

export function handGeometry(
  rect: Rect,
  full: boolean,
  zoom: number,
  playBounds?: Hand["playBounds"]
): Hand {
  // Only the local player's work piles can extend beyond the plate. A
  // magnified opponent still uses the space inside their own hand.
  const { left, top, width, height } = rect;
  const cardWidth = Math.min(
    (width / (full ? 9.1 : 8.55)) * Math.min(zoom, 1),
    (height * zoom) / (full ? 3.85 : 3.05),
    height / (full ? 3.3 : 2.85)
  );
  const cardHeight = cardWidth * ratio;
  const gap = cardWidth * (full ? 0.18 : 0.12);
  const groupGap = gap * 1.55;
  const start = left + (width - 7 * cardWidth - 6 * gap - 2 * groupGap) / 2;
  const columns = Array.from(
    { length: 7 },
    (_, i) =>
      start +
      i * (cardWidth + gap) +
      (i > 0 ? groupGap : 0) +
      (i > 4 ? groupGap : 0)
  );
  const nameTop =
    top + Math.max(0, height - (full ? 4.8 : 3.6) * cardWidth) / 2;
  const workTop = nameTop + (full ? 1.07 : 0.81) * cardWidth;
  const spread = Math.max(
    0,
    top + height - workTop - cardHeight - 0.24 * cardWidth
  );
  const pounceTop =
    workTop + Math.min(spread, (full ? 0.57 : 0.36) * cardWidth);
  return {
    ...rect,
    cardWidth,
    cardHeight,
    scale: cardWidth / baseWidth,
    columns,
    playBounds,
    nameTop,
    workTop,
    pounceTop,
    spread,
    full,
  };
}

export const MIN_GRAB_HEIGHT = 24;

// A covered easy-read rank uses 21 of the 55 design pixels. Leave at least
// that much room and a 24px grab area, limited only by the card and screen.
// Grow down to the screen edge, then up, without resizing the other columns.
export function stackGeometry(hand: Hand, length: number) {
  const steps = Math.max(0, length - 1);
  const { cardWidth, cardHeight, playBounds, workTop } = hand;
  const space = playBounds
    ? playBounds.bottom - playBounds.top - cardHeight
    : hand.spread;
  const preferred = playBounds
    ? Math.max(MIN_GRAB_HEIGHT, cardWidth * 0.4)
    : cardWidth * 0.36;
  const gap = Math.min(
    cardHeight,
    preferred,
    Math.max(0, space) / Math.max(1, steps)
  );
  const height = cardHeight + steps * gap;
  const top = playBounds
    ? Math.min(workTop, playBounds.bottom - height)
    : workTop;
  return { top, height, gap };
}

export type Field = Rect & {
  scale: number;
  cardWidth: number;
  cardHeight: number;
  insetX: number;
  insetY: number;
  rangeX: number;
  rangeY: number;
  exclusions: { left: number; right: number; top: number }[];
};

// Includes rotated corners and the offset of a full 13-card foundation.
const pileWidth = 1.2;
const pileHeight = 1.6;
const maxPiles = 6 * 4;

export function fieldGeometry(
  rect: Rect,
  zoom: number,
  raised: Rect[] = []
): Field {
  // Pile centers can use the extra width. Card faces always use one scale.
  // Leave room for the label, a 7 degree rotation and a complete suit.
  const { width, height } = rect;
  const margin = Math.min(width, height) * 0.036;
  const label = Math.min(height * 0.08, 36);
  const usableWidth = width - 2 * margin;
  const usableHeight = height - 2 * margin - label;

  // Cap zoom so there is always space for every pile, even at the
  // narrowest aspect ratio. This is a capacity check, not a snap grid.
  const capacity = Math.max(
    ...[1, 2, 3, 4, 6, 8, 12, 24].map((rows) =>
      Math.min(
        usableWidth / (pileWidth * (maxPiles / rows)),
        usableHeight / (pileHeight * rows)
      )
    )
  );
  const initialWidth = Math.min(
    capacity,
    Math.min(height / 7.45, width / 9.4) * zoom
  );
  // A long run can occupy a narrow strip at the foot of the felt. Protect
  // that strip locally, without moving unrelated piles or changing the
  // shared coordinates. Leave clearance for the rotation of a full suit.
  function project(cardWidth: number): Field {
    const cardHeight = cardWidth * ratio;
    const scale = cardWidth / baseWidth;
    const insetX = margin + ((pileWidth - 1) * cardWidth) / 2;
    const insetY =
      margin +
      label +
      ((pileHeight - ratio) * cardWidth - 12 * FIELD_STACK_CARD_GAP * scale) /
        2;
    const rangeX = Math.max(0, usableWidth - pileWidth * cardWidth);
    const rangeY = Math.max(0, usableHeight - pileHeight * cardWidth);
    const exclusions = raised.map((run) => ({
      left: run.left - cardWidth * 1.1 - 5,
      right: run.left + run.width + cardWidth * 0.1 + 5,
      top: run.top - cardWidth * 1.55 - 5,
    }));
    return {
      ...rect,
      cardWidth,
      cardHeight,
      scale,
      insetX,
      insetY,
      rangeX,
      rangeY,
      exclusions,
    };
  }
  let field = project(initialWidth);
  // On small screens several raised stacks can remove entire grid slots.
  // Maintain capacity for all 24 piles in the remaining playable area.
  if (raised.length && initialWidth > 0) {
    // A collapsing viewport may have no usable space during a resize.
    while (
      field.cardWidth > initialWidth / 2 &&
      gridSlots(field).length < maxPiles
    ) {
      field = project(field.cardWidth * 0.95);
    }
  }
  return field;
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

// Resolve only visibly colliding piles, in board order, without changing
// shared positions. A nearest free spot keeps stacks reachable even if
// another client put two aces at the same location.
export function placePiles(
  field: Field,
  locations: readonly (readonly number[])[],
  occupied: readonly boolean[]
) {
  const width = field.cardWidth * pileWidth;
  const height = field.cardWidth * pileHeight;
  const points = locations.map((loc) => fieldPoint(field, loc));
  if (!width) return points;
  const placed: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    if (!occupied[i]) continue;
    const [x, y] = points[i];
    const free = ([a, b]: Point) =>
      onFelt(field, a, b) &&
      placed.every(
        ([px, py]) => Math.abs(px - a) >= width || Math.abs(py - b) >= height
      );
    if (!free(points[i])) {
      let best = Infinity;
      // Search along the edges of existing piles and the table boundary.
      const [left, top] = fieldPoint(field, [0, 0]);
      const [right, bottom] = fieldPoint(field, [1, 1]);
      const xs = [x, left, right];
      const ys = [y, top, bottom];
      for (const edge of field.exclusions) {
        xs.push(edge.left, edge.right);
        ys.push(edge.top);
      }
      for (const [px, py] of placed) {
        xs.push(px - width - 0.1, px + width + 0.1);
        ys.push(py - height - 0.1, py + height + 0.1);
      }
      for (const a of xs) {
        if (a < left || a > right) continue;
        for (const b of ys) {
          if (b < top || b > bottom) continue;
          const d = (x - a) ** 2 + (y - b) ** 2;
          if (d < best && free([a, b])) {
            best = d;
            points[i] = [a, b];
          }
        }
      }
      if (!Number.isFinite(best)) {
        return placeOnGrid(field, locations, occupied);
      }
    }
    placed.push(points[i]);
  }
  return points;
}

function onFelt(field: Field, x: number, y: number) {
  return field.exclusions.every(
    (edge) => y <= edge.top || x <= edge.left || x >= edge.right
  );
}

function gridSlots(field: Field) {
  const width = field.cardWidth * pileWidth;
  const height = field.cardWidth * pileHeight;
  const cols = 1 + Math.floor(field.rangeX / width + 1e-7);
  const rows = 1 + Math.floor(field.rangeY / height + 1e-7);
  return Array.from({ length: rows * cols }, (_, n) =>
    fieldPoint(field, [
      cols === 1 ? 0.5 : (n % cols) / (cols - 1),
      rows === 1 ? 0.5 : Math.floor(n / cols) / (rows - 1),
    ])
  ).filter(([x, y]) => onFelt(field, x, y));
}

function placeOnGrid(
  field: Field,
  locations: readonly (readonly number[])[],
  occupied: readonly boolean[]
) {
  // Widely scattered earlier piles can fragment the remaining space.
  // In that case assign the nearest available slot on the fitting grid.
  const slots = gridSlots(field);
  return locations.map((loc, index) => {
    const point = fieldPoint(field, loc);
    if (!occupied[index] || !slots.length) return point;
    const distance = ([a, b]: Point) =>
      (point[0] - a) ** 2 + (point[1] - b) ** 2;
    const closest = slots.reduce(
      (best, p, i) => (distance(p) < distance(slots[best]) ? i : best),
      0
    );
    return slots.splice(closest, 1)[0];
  });
}
