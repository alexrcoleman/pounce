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
  fieldDropPosition,
  fieldPoint,
  fieldPosition,
  stackGeometry,
  type Field,
  type Rect,
} from "./cardLayout";
import { createBoardLayout } from "./tableLayout";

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
assert.equal(nearestRotation(-45, 45), -45);
assert.equal(nearestRotation(45, -45), 45);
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
board.pileLocs[0][2] = 0.5;
assert.equal(getFieldCardRotationDegrees(board, undefined, 0), 0);
const jitter = getFieldCardRotationDegrees(board, seven, 0);
const ace = { ...seven, value: 1 } as const;
const two = { ...seven, value: 2 } as const;
assert.notEqual(
  getFieldCardRotationDegrees(board, ace, 0),
  getFieldCardRotationDegrees(board, two, 0),
  "cards in the same pile keep their individual tilt"
);
for (let tilt = -45; tilt <= 45; tilt++) {
  board.pileLocs[0][2] = (tilt + 45) / 90;
  const angle = getFieldCardRotationDegrees(board, seven, 0);
  assert.ok(Math.abs(angle) <= 45, "include card jitter in the turn limit");
  const expected = Math.max(-45, Math.min(45, tilt + jitter));
  assert.ok(Math.abs(angle - expected) < 1e-8, "preserve tilt within the limit");
}
board.pileLocs[0][2] = 0;
assert.equal(getFieldCardRotationDegrees(board, ace, 0), -45);
board.pileLocs[0][2] = 1;
assert.equal(getFieldCardRotationDegrees(board, two, 0), 45);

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

// Mobile uses the original 500-unit pile range, including its edge overlap.
function checkPhoneField(field: Field) {
  const scale = field.width / 577;
  close(field.cardWidth, 60.5 * scale);
  close(field.cardHeight, 84.7 * scale);
  for (const [u, v] of [[0, 0], [0.12, 0.78], [1, 1]]) {
    const [x, y] = fieldPoint(field, [u, v]);
    close(x - field.left, u * 500 * scale);
    close(y - field.top, v * 500 * scale);
    const [a, b] = fieldPosition(field, x - field.left, y - field.top);
    close(a, u);
    close(b, v);
  }
}

// The desktop field leaves the entire card diagonal on the felt.
function checkFieldEdges(field: Field) {
  const radius = Math.hypot(field.cardWidth, field.cardHeight) / 2;
  const [left, top] = fieldPoint(field, [0, 0]);
  const [right, bottom] = fieldPoint(field, [1, 1]);
  assert.ok(left + field.cardWidth / 2 - radius >= field.left);
  assert.ok(top + field.cardHeight / 2 - radius >= field.top);
  assert.ok(right + field.cardWidth / 2 + radius <= field.left + field.width);
  assert.ok(
    bottom +
      field.cardHeight / 2 +
      radius +
      12 * FIELD_STACK_CARD_GAP * field.scale <=
      field.top + field.height
  );
}

// The original phone board fills the width between the 12px gutters.
// Extra space above it lets opponents use two rows without clipping a run.
for (const playerCount of [2, 3, 4, 5, 6]) {
  const phone = {
    playerCount,
    activePlayerIndex: 0,
    focusedPlayerIndex: null,
    isTouchDevice: true,
    isLeftHanded: false,
    zoom: 1,
  };
  const portrait = createBoardLayout({
    ...phone,
    viewport: { width: 390, height: 844 },
  });
  close(portrait.field.width, 366);
  close(portrait.field.height, 366);
  close(portrait.field.left, 12);
  // Restore the original handheld card widths, regardless of player count.
  close(portrait.hands[0].cardWidth, 50.325);
  checkPhoneField(portrait.field);
  assert.ok(portrait.field.top >= 140);
  assert.ok(portrait.hands[0].top >= 515);
  close(stackGeometry(portrait.hands[0], 9).gap, MIN_GRAB_HEIGHT);
  for (const opponent of portrait.hands.slice(1)) {
    assert.ok(opponent.height >= 50);
    assert.ok(opponent.top + opponent.height < portrait.field.top);
  }
  if (playerCount === 4) {
    const [, first, second, third] = portrait.hands;
    close(first.top, second.top);
    assert.ok(first.cardWidth >= 17);
    assert.ok(third.top > first.top + first.height);
    close(third.left + third.width / 2, 195);
    for (let longestRun = 1; longestRun <= 13; longestRun++) {
      const layout = createBoardLayout({
        ...phone,
        viewport: portrait.viewport,
        longestRun,
      });
      const hand = layout.hands[0];
      assert.deepEqual(layout.field, portrait.field);
      assert.deepEqual(layout.hands.slice(1), portrait.hands.slice(1));
      if (longestRun <= 8) close(hand.top, portrait.hands[0].top + 24);
      const run = stackGeometry(hand, longestRun);
      close(run.top, stackGeometry(hand, 1).top);
      assert.ok(run.gap >= (longestRun <= 9 ? 24 : 17) - epsilon);
      assert.ok(run.top + run.height <= 839 + epsilon);
    }
    // Original shared square for the same four-player deal at shorter heights.
    for (const [width, height, size] of [
      [390, 780, 349.98079],
      [390, 720, 317.42444],
      [375, 667, 288.7287],
    ]) {
      const { field } = createBoardLayout({
        ...phone,
        viewport: { width, height },
        longestRun: 5,
      });
      assert.ok(Math.abs(field.width - size) < 0.01);
      checkPhoneField(field);
    }
  }

  for (const isLeftHanded of [false, true]) {
    const { field, hands } = createBoardLayout({
      ...phone,
      viewport: { width: 844, height: 390 },
      isLeftHanded,
    });
    close(field.width, field.height);
    close(hands[0].cardWidth, 58.025);
    checkPhoneField(field);
    if (isLeftHanded) {
      assert.ok(field.top >= 56, "leave space for the toolbar");
      assert.ok(field.left > hands[0].left + hands[0].width);
    } else {
      close(field.left, 22);
      close(field.top, 12);
      close(field.height, 366);
      assert.ok(field.left + field.width < hands[0].left);
    }
    for (const opponent of hands.slice(1)) {
      assert.ok(opponent.top + opponent.height < hands[0].top);
      assertSeparate(field, opponent);
    }
    assert.ok(stackGeometry(hands[0], 13).gap >= 17 - epsilon);
  }

  // A shorter screen can reduce the felt without shrinking every tap target
  // by the same amount. Allow at most 3px of overlap between adjacent slots.
  const short = createBoardLayout({
    ...phone,
    viewport: { width: 375, height: 667 },
  });
  assert.ok(short.field.width < 351);
  checkPhoneField(short.field);
  assert.ok(short.hands[0].cardWidth >= 48);
  for (const { hands } of [portrait, short]) {
    const { cardWidth, columns } = hands[0];
    for (let i = 1; i < columns.length; i++) {
      assert.ok(columns[i - 1] + cardWidth - columns[i] <= 3);
    }
  }
}

const screens = [
  [320, 568],
  [375, 667],
  [375, 812],
  [390, 844],
  [414, 896],
  [768, 1024],
  [568, 320],
  [667, 375],
  [844, 390],
  [896, 414],
  [1024, 768],
  [900, 520],
  [1024, 560],
  [900, 640],
  [1366, 768],
  [1440, 900],
  [2560, 1080],
];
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
      assert.ok(stackGeometry(active, 13).gap >= 17 - epsilon);
      if (layout.mode !== "standard") {
        close(field.width, field.height);
        assert.ok(field.left >= 12 - epsilon);
        assert.ok(field.left + field.width <= width - 12 + epsilon);
      }
      if (layout.mode !== "touchLandscape") {
        assert.ok(field.top + field.height < active.top);
        close(active.left + active.width / 2, field.left + field.width / 2);
      }
      if (layout.mode === "standard") {
        assert.ok(layout.rail);
        assertSeparate(layout.rail, field);
        assertSeparate(layout.rail, active);
        close(active.width, field.width);
        for (const hand of hands.filter((hand) => !hand.local)) {
          assert.ok(hand.left >= layout.rail.left);
          assert.ok(hand.left + hand.width <= layout.rail.left + layout.rail.width);
          assert.ok(hand.top >= layout.rail.top);
          assert.ok(hand.top + hand.height <= layout.rail.top + layout.rail.height);
        }
        const mirrored = createBoardLayout({ ...options, isLeftHanded: true });
        close(mirrored.field.left + field.left + field.width, width);
        close(mirrored.hands[activePlayerIndex].left, mirrored.field.left);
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
        for (let length = 0; length <= 13; length++) {
          const stack = stackGeometry(hand, length);
          close(stack.top, hand.workTop);
          if (i === activePlayerIndex) {
            assert.ok(stack.top + stack.height <= height - 4);
            const minimum = Math.min(
              hand.cardHeight,
              MIN_GRAB_HEIGHT,
              hand.spread / Math.max(1, length - 1)
            );
            assert.ok(
              stack.gap >= minimum,
              "leave each covered card grabbable"
            );
            if (zoom === 1 && width === 1440) {
              assert.ok(stack.gap >= 24 - epsilon);
            }
          } else {
            assert.ok(stack.top + stack.height < hand.top + hand.height);
          }
        }
        assertSeparate(hand, field);
        for (const other of hands.slice(i + 1)) assertSeparate(hand, other);
      }
      close(field.cardHeight / field.cardWidth, CARD_HEIGHT / CARD_WIDTH);
      const [x, y] = fieldPoint(field, [0.35, 0.83]);
      const [u, v] = fieldPosition(field, x - field.left, y - field.top);
      close(u, 0.35);
      close(v, 0.83);
      // A pile dropped beyond the edge moves back from its displayed position.
      const origin = fieldPoint(field, [0.5, 0.5]);
      assert.deepEqual(
        fieldDropPosition(field, origin, { x: width, y: -height }),
        [1, 0]
      );
      const edge = fieldPoint(field, [1.1, -0.1]);
      const back = fieldDropPosition(field, edge, { x: -38, y: 38 });
      const [backX, backY] = fieldPoint(field, back);
      close(backX, edge[0] - 38);
      close(backY, edge[1] + 38);
      if (layout.mode === "standard") checkFieldEdges(field);
      else checkPhoneField(field);
      if (playerCount === 6 && layout.mode === "compact") {
        const focused = createBoardLayout({
          ...options,
          isLeftHanded: false,
          focusedPlayerIndex: 1,
        });
        assert.deepEqual(focused.fullSizePlayerIndices, [activePlayerIndex, 1]);
        assert.equal(focused.hands[0].scale, 0);
        assert.deepEqual(focused.hands[activePlayerIndex], active);
        close(focused.field.width, focused.field.height);
        assertSeparate(focused.field, focused.hands[1]);
        checkPhoneField(focused.field);
      }
    }
  }
}

// A solo puzzle uses all the play space without reserving an opponent rail.
const solo = createBoardLayout({
  viewport: { width: 1440, height: 900 },
  playerCount: 4,
  activePlayerIndex: 0,
  focusedPlayerIndex: null,
  isLeftHanded: false,
  isTouchDevice: false,
  zoom: 1,
  solo: true,
});
assert.equal(solo.rail, null);
close(solo.field.left + solo.field.width / 2, solo.viewport.width / 2);
assert.ok(solo.hands[0].top > solo.field.top + solo.field.height);
assert.ok(solo.hands.slice(1).every((hand) => hand.scale === 0));
