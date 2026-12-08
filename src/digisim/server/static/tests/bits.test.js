// Unit tests for the bus bit helpers (bits.js).
// Run with: node --test src/digisim/server/static/tests/bits.test.js

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bitAt,
  bitLabels,
  bitWidth,
  busBits,
  mask,
  maxValue,
  toggleBit,
} from "../bits.js";

test("busBits reads MSB first, like a written binary number", () => {
  assert.deepEqual(busBits(5, 4), [0, 1, 0, 1]);
  assert.deepEqual(busBits(9, 4), [1, 0, 0, 1]);
  assert.deepEqual(busBits(0, 3), [0, 0, 0]);
  assert.deepEqual(busBits(7, 3), [1, 1, 1]);
});

test("busBits shows the masked value, which is what the engine holds", () => {
  // value 20 at width 4 is 4: the engine masks, so the panel must too.
  assert.deepEqual(busBits(20, 4), [0, 1, 0, 0]);
  assert.equal(mask(20, 4), 4);
  assert.equal(mask(-1, 4), 15, "a negative wraps like Python's %");
  assert.equal(mask("nonsense", 4), 0);
  assert.equal(mask(15.9, 4), 15, "fractions truncate");
});

test("bitLabels and bitWidth", () => {
  assert.deepEqual(bitLabels(4), [3, 2, 1, 0]);
  assert.deepEqual(bitLabels(1), [0]);
  assert.equal(bitWidth(4), 4);
  assert.equal(bitWidth("4"), 4);
  assert.equal(bitWidth(0), 1, "a width-0 bus would render an empty row");
  assert.equal(bitWidth(-3), 1);
  assert.equal(bitWidth(40), 32, "the engine caps a bus at 32 bits");
});

test("bitAt reads the requested bit, LSB indexed", () => {
  assert.equal(bitAt(0b1011, 0), 1);
  assert.equal(bitAt(0b1011, 1), 1);
  assert.equal(bitAt(0b1011, 2), 0);
  assert.equal(bitAt(0b1011, 3), 1);
  assert.equal(bitAt(0b1011, 9), 0, "past the top reads low");
  assert.equal(bitAt(undefined, 2), 0);
  assert.equal(bitAt(-1, 0), 1, "normalised, not a surprise from %");
});

test("toggleBit flips the requested bit and leaves the others", () => {
  assert.equal(toggleBit(0b0101, 0, 4), 0b0100);
  assert.equal(toggleBit(0b0101, 1, 4), 0b0111);
  assert.equal(toggleBit(0b0101, 3, 4), 0b1101);
  assert.equal(toggleBit(0b1101, 3, 4), 0b0101, "twice is identity");
  assert.equal(toggleBit(0b1111, 3, 4), 0b0111, "clearing stays inside the width");
});

test("32-bit buses do not hit the signed-integer trap", () => {
  // `1 << 31` is negative in JavaScript, so a naive implementation fails here.
  assert.equal(toggleBit(0, 31, 32), 2 ** 31);
  assert.equal(toggleBit(2 ** 31, 31, 32), 0);
  assert.equal(toggleBit(0, 31, 32) > 0, true);
  assert.equal(bitAt(2 ** 31, 31), 1);
  assert.equal(bitAt(2 ** 32 - 1, 31), 1);
  assert.equal(maxValue(32), 4294967295);
  const allOnes = busBits(4294967295, 32);
  assert.equal(allOnes.length, 32);
  assert.deepEqual([...new Set(allOnes)], [1]);
  assert.equal(toggleBit(4294967295, 0, 32), 4294967294);
});

test("toggleBit ignores an index the width does not have", () => {
  assert.equal(toggleBit(0b0101, 4, 4), 0b0101, "bit 4 is past a 4-bit bus");
  assert.equal(toggleBit(0b0101, 99, 4), 0b0101);
  assert.equal(toggleBit(0b0101, -1, 4), 0b0101);
  assert.equal(toggleBit(0b0101, 1.9, 4), 0b0111, "index truncates");
});

test("maxValue is the largest value a width can hold", () => {
  assert.equal(maxValue(1), 1);
  assert.equal(maxValue(4), 15);
  assert.equal(maxValue(8), 255);
});
