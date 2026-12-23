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

import {
  CARD_HEIGHT,
  CARD_WIDTH,
  FIELD_STACK_CARD_GAP,
} from "../shared/CardLocations";
import {
  MIN_GRAB_HEIGHT,
  fieldPoint,
  fieldPosition,
  placePiles,
  stackGeometry,
  type Field,
  type Point,
  type Rect,
} from "./cardLayout";
import { createBoardLayout } from "./tableLayout";

const source = { centerX: 10, centerY: 20 };
const destination = { centerX: 310, centerY: 420 };
const remaining = (centerX: number, centerY: number) =>
  getRemainingDragFraction(source, { centerX, centerY }, destination);

assert.equal(remaining(10, 20), 1, "unmoved ghost gets the full transition");
assert.equal(
  remaining(160, 220),
  0.5,
  "continue halfway through a diagonal drag"
);
assert.equal(remaining(310, 420), 0, "fade in place on arrival");
assert.equal(remaining(310, 419.8), 0, "ignore the gap between center cards");
assert.equal(remaining(340, 460), 0.1, "return from the actual overshoot");
assert.equal(
  remaining(-50, -60),
  1,
  "an off-course drag cannot extend the move"
);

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
assert.equal(
  getLandingDurationMs(30, 90, 0),
  210,
  "finish a turn after travel"
);
assert.equal(getLandingDurationMs(500, 180, 0), 500, "keep full toss timing");

const seven = { player: 0, value: 7, suit: "hearts" } as const;
const board = createBoard(2);
board.pileLocs[0][2] = 0;
const jitter = getFieldCardRotationDegrees(board, seven, 0);
for (let degrees = 0; degrees < 360; degrees++) {
  board.pileLocs[0][2] = degrees / 360;
  const angle = getFieldCardRotationDegrees(board, seven, 0);
  assert.ok(Math.abs(angle) <= 7, "include card jitter in the table clearance");
  const turns = (10 * board.pileLocs[0][2] + jitter - angle) / 180;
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

const epsilon = 0.00001;
const close = (a: number, b: number) =>
  assert.ok(Math.abs(a - b) < epsilon, `${a} ≠ ${b}`);
function assertSeparate(a: Rect, b: Rect) {
  assert.ok(
    a.left + a.width <= b.left + epsilon ||
      b.left + b.width <= a.left + epsilon ||
      a.top + a.height <= b.top + epsilon ||
      b.top + b.height <= a.top + epsilon,
    `Overlapping rectangles ${JSON.stringify([a, b])}`
  );
}

function checkCrowdedField(
  field: Field,
  positions: Point[],
  runs: Rect[] = []
) {
  const points = placePiles(
    field,
    positions,
    positions.map(() => true)
  );
  // Check the entire rotated envelope of a full foundation, not just its center.
  const angle = (7 * Math.PI) / 180;
  const width =
    field.cardWidth * Math.cos(angle) + field.cardHeight * Math.sin(angle);
  const height =
    field.cardHeight * Math.cos(angle) + field.cardWidth * Math.sin(angle);
  const bounds = points.map(([x, y]) => ({
    left: x - (width - field.cardWidth) / 2,
    top: y - (height - field.cardHeight) / 2,
    width,
    height: height + 12 * FIELD_STACK_CARD_GAP * field.scale,
  }));
  bounds.forEach((box, i) => {
    assert.ok(box.left > field.left && box.top > field.top);
    assert.ok(box.left + box.width < field.left + field.width);
    assert.ok(box.top + box.height < field.top + field.height);
    for (const run of runs) assertSeparate(box, run);
    for (const other of bounds.slice(i + 1)) assertSeparate(box, other);
  });
}

const screens = [
  [320, 568],
  [390, 844],
  [568, 320],
  [844, 390],
  [1024, 768],
  [900, 520],
  [1366, 768],
  [1440, 900],
  [2560, 1080],
];
const scattered: Point[] = Array.from({ length: 24 }, (_, i) => [
  (i * 0.7123) % 1,
  (i * 0.14159) % 1,
]);
const clustered: Point[] = scattered.map(() => [0.5, 0.5]);
for (const [width, height] of screens) {
  for (const zoom of [0.5, 1, 2]) {
    for (const playerCount of [2, 3, 4, 5, 6]) {
      const activePlayerIndex = playerCount - 1;
      const options = {
        viewport: { width, height },
        playerCount,
        activePlayerIndex,
        isTouchDevice: width < 900,
        zoom,
        focusedPlayerIndex: null,
      };
      const layout = createBoardLayout({ ...options, isLeftHanded: false });
      const { field, hands } = layout;
      const active = hands[activePlayerIndex];
      if (layout.mode !== "touchLandscape") {
        assert.ok(field.top + field.height < active.top);
        close(active.left + active.width / 2, field.left + field.width / 2);
      }
      if (layout.mode === "standard") {
        const mirrored = createBoardLayout({ ...options, isLeftHanded: true });
        assert.ok(
          mirrored.hands[0].left < mirrored.field.left &&
            field.left < hands[0].left
        );
      }
      for (let i = 0; i < hands.length; i++) {
        const hand = hands[i];
        assert.ok(hand.cardWidth > 0);
        close(hand.cardHeight / hand.cardWidth, CARD_HEIGHT / CARD_WIDTH);
        assert.ok(hand.columns[0] >= hand.left);
        assert.ok(hand.columns[6] + hand.cardWidth <= hand.left + hand.width);
        assert.ok(hand.pounceTop > hand.workTop);
        assert.ok(hand.pounceTop + hand.cardHeight < hand.top + hand.height);
        const run = stackGeometry(hand, 13);
        if (i === activePlayerIndex) {
          assert.ok(run.top + run.height <= height - 4);
          assert.ok(run.top >= 56);
          if (zoom === 1) {
            assert.ok(run.gap >= (height < 390 ? 17 : height < 520 ? 21 : 24));
          }
          const bounds = hand.playBounds!;
          for (let length = 2; length <= 13; length++) {
            const stack = stackGeometry(hand, length);
            const available = bounds.bottom - bounds.top - hand.cardHeight;
            const minimum = Math.min(
              hand.cardHeight,
              MIN_GRAB_HEIGHT,
              available / (length - 1)
            );
            assert.ok(stack.gap >= minimum, "each covered card can be grabbed");
            assert.ok(stack.top >= bounds.top - epsilon);
            close(
              stack.top,
              Math.min(hand.workTop, bounds.bottom - stack.height)
            );
          }
        } else {
          assert.ok(run.top + run.height < hand.top + hand.height);
        }
        assertSeparate(hand, field);
        for (const other of hands.slice(i + 1)) assertSeparate(hand, other);
      }
      close(field.cardHeight / field.cardWidth, CARD_HEIGHT / CARD_WIDTH);
      const [x, y] = fieldPoint(field, [0.35, 0.83]);
      const [u, v] = fieldPosition(field, x - field.left, y - field.top);
      close(u, 0.35);
      close(v, 0.83);
      if (playerCount === 6) {
        checkCrowdedField(field, clustered);
        checkCrowdedField(field, scattered);
        // Exercise both free placement and the dense fallback when one
        // or several long runs encroach on the bottom of the shared area.
        for (const activeStackLengths of [
          [13, 4, 0, 4],
          [13, 13, 13, 13],
        ]) {
          for (const isLeftHanded of [false, true]) {
            const side = { ...options, isLeftHanded };
            const ordinary = createBoardLayout(side);
            const crowded = createBoardLayout({ ...side, activeStackLengths });
            assert.deepEqual(crowded.hands, ordinary.hands, "hands stay put");
            const hand = crowded.hands[activePlayerIndex];
            const runs = activeStackLengths.map((length, index) => ({
              left: hand.columns[index + 1],
              width: hand.cardWidth,
              ...stackGeometry(hand, length),
            }));
            for (const run of runs) {
              for (const opponent of crowded.hands.slice(
                0,
                activePlayerIndex
              )) {
                assertSeparate(opponent, run);
              }
            }
            checkCrowdedField(crowded.field, scattered, runs);
            checkCrowdedField(
              crowded.field,
              clustered.map(() => [0.5, 1]),
              runs
            );
          }
        }
        if (layout.mode === "compact") {
          const focused = createBoardLayout({
            ...options,
            isLeftHanded: false,
            focusedPlayerIndex: 1,
          });
          assert.deepEqual(focused.fullSizePlayerIndices, [
            activePlayerIndex,
            1,
          ]);
          assert.equal(focused.hands[0].scale, 0);
          close(focused.hands[activePlayerIndex].workTop, active.workTop);
          assertSeparate(focused.field, focused.hands[1]);
          checkCrowdedField(focused.field, clustered);
        }
      }
    }
  }
}
