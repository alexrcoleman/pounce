import type { BoardLayoutArea, BoardLayoutMode } from "./BoardLayout";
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
  local: boolean;
  full: boolean;
};

export const MIN_GRAB_HEIGHT = 24;
const maxSteps = 12;
const rankHeight = 0.4; // Fraction of card width needed for a covered corner.
const headingHeight = 0.55;
const fullRunHeight = headingHeight + ratio + maxSteps * rankHeight;
const fullHandWidth = 9.1;

// Budget for a king-to-ace run before dealing, independently of the cards.
export function localHandHeight(
  width: number,
  available: number,
  bottomMargin: number
) {
  const targetWidth = Math.min(
    width / fullHandWidth,
    MIN_GRAB_HEIGHT / rankHeight
  );
  const desired =
    targetWidth * (ratio + headingHeight) + maxSteps * MIN_GRAB_HEIGHT;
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
  playBottom?: number
): Hand {
  const { left, top, width, height } = rect;
  const local = playBottom !== undefined;
  const space = local ? Math.max(0, playBottom - top) : height;
  const cardWidth = Math.min(
    (width / (full ? fullHandWidth : 8.55)) * Math.min(zoom, 1),
    local
      ? (space / fullRunHeight) * Math.min(zoom, 1)
      : Math.min(
          (height * zoom) / (full ? 3.85 : 3.05),
          height / (full ? 3.3 : 2.85)
        )
  );
  const cardHeight = cardWidth * ratio;
  const gap = cardWidth * (full ? 0.18 : 0.12);
  const groupGap = local
    ? Math.min(cardWidth, (width - 8.6 * cardWidth) / 2)
    : gap * 1.55;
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
  const workTop = local
    ? top + (cardWidth >= 32 ? headingHeight * cardWidth : 6)
    : nameTop + (full ? 1.07 : 0.81) * cardWidth;
  const bottom = playBottom ?? top + height - 0.24 * cardWidth;
  const spread = Math.max(0, bottom - workTop - cardHeight);
  const pounceTop =
    workTop + Math.min(spread, (local ? 1.23 : full ? 0.57 : 0.36) * cardWidth);
  return {
    ...rect,
    cardWidth,
    cardHeight,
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

// Reserve a fixed margin for the corners of a card at any rotation. Locations
// are projected directly from the board, even when two piles are close.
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

export const COMPACT_ACTIVE_CARD_SCALE = 1.2;

export function getCardScaleMultiplier({
  area,
  cardPlayer,
  fullSizePlayerIndices,
  isScaleDown,
  mode,
}: {
  area: BoardLayoutArea;
  cardPlayer: number;
  fullSizePlayerIndices: number[];
  isScaleDown: boolean;
  mode: BoardLayoutMode;
}) {
  const touchActiveScale =
    mode !== "standard" &&
    area.type === "player" &&
    fullSizePlayerIndices.includes(cardPlayer)
      ? COMPACT_ACTIVE_CARD_SCALE
      : 1;

  return (isScaleDown ? 0.9 : CARD_BASE_SCALE) * touchActiveScale;
}
