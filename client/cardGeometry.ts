import type { BoardState, CardState } from "../shared/GameUtils";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  FIELD_STACK_CARD_GAP,
  getBoardPileCardLocation,
  getPlayerDeckLocation,
  getPlayerFlippedDeckLocation,
  getPlayerPounceCardLocation,
  getPlayerStackLocation,
} from "../shared/CardLocations";
import type SocketState from "./SocketState";
import type { BoardLayout, BoardLayoutArea } from "./BoardLayout";
import { CARD_BASE_SCALE, stackGeometry } from "./cardLayout";

export function getCardKey(card: CardState) {
  return card.player + ":" + card.value + "_" + card.suit;
}

export type CardLocation =
  | { type: "pounce"; cardIndex: number }
  | {
      type: "solitaire";
      pileIndex: number;
      cardIndex: number;
    }
  | { type: "flippedDeck"; cardIndex: number }
  | { type: "field_stack"; stackIndex: number; cardIndex: number }
  | { type: "deck"; cardIndex: number };

export type CardScreenGeometry = {
  area: BoardLayoutArea;
  cardScale: number;
  centerX: number;
  centerY: number;
  layoutScale: number;
  rotationDegrees: number;
  screenScale: number;
  x: number;
  y: number;
};

type CardCenter = Pick<CardScreenGeometry, "centerX" | "centerY">;

// The optimistic board can already show our card while another player's
// copy of the same rank and suit wins the race on the server.
export function isFieldCardConfirmed(
  serverBoard: Pick<BoardState, "piles"> | null,
  location: Extract<CardLocation, { type: "field_stack" }>,
  key: string
): boolean {
  const placed = serverBoard?.piles[location.stackIndex]?.[location.cardIndex];
  return placed != null && getCardKey(placed) === key;
}

// A hand release is separate from the board action. Check the exact slot
// in the targeted pile, even if the next rank has already covered it.
export function getOpponentDropResult(
  state: Pick<SocketState, "board" | "serverBoard">,
  card: CardState,
  pile: number | null
): "lost" | "pending" | "none" {
  if (pile == null) return "none";
  const taken = (board: BoardState | null) => {
    const placed = board?.piles[pile]?.[card.value - 1];
    return (
      placed?.value === card.value &&
      placed.suit === card.suit &&
      placed.player !== card.player
    );
  };
  if (taken(state.serverBoard)) return "lost";
  return taken(state.board) ? "pending" : "none";
}

// Measure in screen pixels, since player cards, cursor previews and center
// piles can all have different scales. Ignore rounding and small pile offsets.
export function getRemainingDragFraction(
  source: CardCenter,
  ghost: CardCenter,
  destination: CardCenter
): number {
  const distanceToTarget = (point: CardCenter) =>
    Math.hypot(
      point.centerX - destination.centerX,
      point.centerY - destination.centerY
    );
  const remaining = distanceToTarget(ghost);
  if (remaining <= 1) return 0;
  const full = distanceToTarget(source);
  return remaining >= full - 1 ? 1 : remaining / full;
}

// Opposite ends of a playing card fit the same pile. Choose the nearest
// half-turn equivalent when a card lands or returns to its source.
export function nearestRotation(degrees: number, near: number): number {
  // At a 90° tie, keep the target angle so +45° to -45° stays in range.
  if (Math.abs(near - degrees) <= 90) return degrees;
  return degrees + 180 * Math.round((near - degrees) / 180);
}

// Animate the face relative to its home slot so the slot remains available
// for another drag. Undo the slot's rotation and scale on the screen offset.
export function getCardReturnMotion(
  dx: number,
  dy: number,
  angle: number,
  home: Pick<CardScreenGeometry, "rotationDegrees" | "screenScale">
) {
  const distance = Math.hypot(dx, dy);
  const { rotationDegrees, screenScale } = home;
  if (distance < 8 || screenScale <= 0) return null;
  const radians = (rotationDegrees * Math.PI) / 180;
  return {
    x: (dx * Math.cos(radians) + dy * Math.sin(radians)) / screenScale,
    y: (dy * Math.cos(radians) - dx * Math.sin(radians)) / screenScale,
    turn: nearestRotation(angle, rotationDegrees) - rotationDegrees,
    duration: Math.min(340, 190 + distance * 0.32),
  };
}

// Give the card 120 ms to settle plus 1 ms per degree of turn. Longer
// throws already have enough time to finish turning during travel.
export function getLandingDurationMs(
  travelMs: number,
  turnDegrees: number,
  scaleChange: number
): number {
  if (Math.abs(turnDegrees) <= 1 && Math.abs(scaleChange) < 0.01) {
    return travelMs;
  }
  return Math.max(travelMs, Math.round(120 + Math.abs(turnDegrees)));
}

const MAX_FIELD_ROTATION_DEGREES = 45;
const FIELD_CARD_JITTER_DEGREES = 8;

export function getPosition(
  card: CardState,
  state: SocketState,
  location: CardLocation
): [number, number] {
  const playerIndex = card.player;
  switch (location.type) {
    case "field_stack":
      return getBoardPileCardLocation(
        state.board!,
        location.stackIndex,
        location.cardIndex
      );
    case "flippedDeck":
      return getPlayerFlippedDeckLocation(
        playerIndex,
        location.cardIndex,
        state.getActivePlayerIndex()
      );
    case "deck":
      return getPlayerDeckLocation(
        playerIndex,
        location.cardIndex,
        state.getActivePlayerIndex()
      );
    case "pounce":
      return getPlayerPounceCardLocation(
        playerIndex,
        location.cardIndex,
        state.getActivePlayerIndex()
      );
    case "solitaire":
      return getPlayerStackLocation(
        playerIndex,
        location.pileIndex,
        location.cardIndex,
        state.getActivePlayerIndex()
      );
  }
}

export function getCardLayoutArea(
  card: CardState,
  location: CardLocation
): BoardLayoutArea {
  return location.type === "field_stack"
    ? { type: "field" }
    : { type: "player", playerIndex: card.player };
}

export function getFieldCardRotationDegrees(
  board: BoardState,
  card: CardState | undefined,
  stackIndex: number
) {
  const pileAngle =
    (board.pileLocs[stackIndex][2] * 2 - 1) * MAX_FIELD_ROTATION_DEGREES;
  const jitter = card ? getCardJitter(card) * FIELD_CARD_JITTER_DEGREES : 0;
  return Math.max(
    -MAX_FIELD_ROTATION_DEGREES,
    Math.min(MAX_FIELD_ROTATION_DEGREES, pileAngle + jitter)
  );
}

export function getCardRotationDegrees(
  board: BoardState,
  card: CardState,
  location: CardLocation
) {
  if (location.type === "field_stack") {
    return getFieldCardRotationDegrees(board, card, location.stackIndex);
  }
  // Keep the same angle when a card enters the shared round-end layer.
  return getCardJitter(card) * 2;
}

export function getCardScreenGeometry({
  area,
  card,
  stackLength,
  layout,
  location,
  rotationDegrees,
}: {
  area?: BoardLayoutArea;
  card: CardState;
  stackLength: number;
  layout: BoardLayout;
  location: CardLocation;
  rotationDegrees: number;
}): CardScreenGeometry {
  const layoutArea = area ?? getCardLayoutArea(card, location);
  const cardScale = CARD_BASE_SCALE;
  let x: number;
  let y: number;
  let layoutScale: number;
  if (location.type === "field_stack") {
    layoutScale = layout.field.scale;
    [x, y] = layout.piles[location.stackIndex];
    y += location.cardIndex * FIELD_STACK_CARD_GAP * layoutScale;
  } else {
    const hand = layout.hands[card.player];
    layoutScale = hand.scale;
    if (location.type === "solitaire") {
      x = hand.columns[location.pileIndex + 1];
      const stack = stackGeometry(hand, stackLength);
      y = stack.top + location.cardIndex * stack.gap;
    } else {
      const pounce = location.type === "pounce";
      x = hand.columns[pounce ? 0 : location.type === "deck" ? 6 : 5];
      y =
        (pounce ? hand.pounceTop : hand.workTop) +
        Math.min(20, location.cardIndex) * 0.12 * layoutScale;
    }
  }
  const screenScale = cardScale * layoutScale;
  return {
    area: layoutArea,
    cardScale,
    centerX: x + (CARD_WIDTH * screenScale) / 2,
    centerY: y + (CARD_HEIGHT * screenScale) / 2,
    layoutScale,
    rotationDegrees,
    screenScale,
    x,
    y,
  };
}

function getCardJitter(card: CardState) {
  const suitValue =
    card.suit === "hearts"
      ? 1
      : card.suit === "spades"
        ? 2
        : card.suit === "diamonds"
          ? 3
          : 4;
  const value = card.player * 101 + card.value * 17 + suitValue * 31;
  return (((value * 9301 + 49297) % 233280) / 233280) * 2 - 1;
}
