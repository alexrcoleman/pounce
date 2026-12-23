import assert from "node:assert/strict";
import {
  getLandingDurationMs,
  getRemainingDragFraction,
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

// Align the preview to the target and resume at the same visible angle even
// when the pile changes across the 360-degree boundary before release.
assert.equal(nearestRotation(350, 0), -10);
assert.equal(nearestRotation(-10, 350), 350);
assert.equal(nearestRotation(170, -170), -190);
assert.equal(nearestRotation(71, 153), 71);

assert.equal(getLandingDurationMs(0, 0, 0), 0, "aligned cards only fade");
assert.equal(getLandingDurationMs(0, -120, 0), 240, "turn in place");
assert.equal(getLandingDurationMs(0, 0, 0.35), 120, "ease into full size");
assert.equal(getLandingDurationMs(30, 90, 0), 210, "finish a turn after travel");
assert.equal(getLandingDurationMs(500, 180, 0), 500, "keep full toss timing");
