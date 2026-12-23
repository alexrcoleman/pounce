import assert from "node:assert/strict";
import { getRemainingDragFraction } from "./cardGeometry";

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
