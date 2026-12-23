import assert from "node:assert/strict";
import { createBoard, type BoardState } from "../shared/GameUtils";
import {
  getCardKey,
  getCardReturnMotion,
  getFieldCardRotationDegrees,
  getLandingDurationMs,
  getRemainingDragFraction,
  isFieldCardConfirmed,
  nearestRotation,
} from "./cardGeometry";

const source = { centerX: 10, centerY: 20 };
const destination = { centerX: 310, centerY: 420 };
const remaining = (centerX: number, centerY: number) =>
  getRemainingDragFraction(source, { centerX, centerY }, destination);

assert.equal(remaining(10, 20), 1, "unmoved ghost gets the full transition");
assert.equal(remaining(160, 220), 0.5, "continue halfway through a diagonal drag");
assert.equal(remaining(310, 420), 0, "fade in place on arrival");
assert.equal(remaining(310, 419.8), 0, "ignore the gap between center cards");
assert.equal(remaining(340, 460), 0.1, "return from the actual overshoot");
assert.equal(remaining(-50, -60), 1, "an off-course drag cannot extend the move");

// A card fits its pile in either direction. Preserve the exact tilt.
assert.equal(nearestRotation(180, 0), 0);
assert.equal(nearestRotation(177, 0), -3);
assert.equal(nearestRotation(183, 0), 3);
assert.equal(nearestRotation(125, 0), -55);
assert.equal(nearestRotation(-125, 0), 55);
assert.equal(nearestRotation(-87, 87), 93, "switch piles with a 6° turn");
assert.equal(nearestRotation(87, -87), -93);
assert.equal(nearestRotation(350, 0), -10);
assert.equal(nearestRotation(-10, 350), 350);
assert.equal(nearestRotation(170, -170), -190);
assert.equal(nearestRotation(71, 153), 71);

assert.equal(getLandingDurationMs(0, 0, 0), 0, "aligned cards only fade");
assert.equal(getLandingDurationMs(0, -120, 0), 240, "turn in place");
assert.equal(getLandingDurationMs(0, 0, 0.35), 120, "ease into full size");
assert.equal(getLandingDurationMs(30, 90, 0), 210, "finish a turn after travel");
assert.equal(getLandingDurationMs(500, 180, 0), 500, "keep full toss timing");

const seven = { player: 0, value: 7, suit: "hearts" } as const;
const board = createBoard(2);
board.pileLocs[0][2] = 0;
const jitter = getFieldCardRotationDegrees(board, seven, 0);
for (let degrees = 0; degrees < 360; degrees++) {
  board.pileLocs[0][2] = degrees / 360;
  const angle = getFieldCardRotationDegrees(board, seven, 0);
  assert.ok(Math.abs(angle) <= 90, "include card jitter in the turn limit");
  const turns = (degrees + jitter - angle) / 180;
  assert.ok(Math.abs(turns - Math.round(turns)) < 1e-8, "preserve pile tilt");
}

const rival = { ...seven, player: 1 };
const slot = { type: "field_stack", stackIndex: 0, cardIndex: 0 } as const;
const confirmed = (board: Pick<BoardState, "piles"> | null) =>
  isFieldCardConfirmed(board, slot, getCardKey(seven));
assert.equal(confirmed(null), false, "wait for the server");
assert.equal(confirmed({ piles: [[]] }), false, "a pending play cannot pulse");
assert.equal(confirmed({ piles: [[rival]] }), false, "another player won");
assert.equal(confirmed({ piles: [[], [seven]] }), false, "different pile");
assert.equal(confirmed({ piles: [[seven]] }), true, "our card landed");

const home = { rotationDegrees: 90, screenScale: 2 };
assert.equal(getCardReturnMotion(60, 80, -85, home)?.turn, 5);
assert.equal(getCardReturnMotion(3, 4, 0, home), null, "ignore a small slip");
const motion = getCardReturnMotion(60, 80, -260, home);
assert.ok(motion);
assert.ok(Math.abs(motion.x - 40) < 1e-6 && Math.abs(motion.y + 30) < 1e-6);
assert.equal(motion.turn, 10, "take the short arc back to the hand");
assert.equal(motion.duration, 222);
assert.equal(getCardReturnMotion(1000, 0, 0, home)?.duration, 340);
