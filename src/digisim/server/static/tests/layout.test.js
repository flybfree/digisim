import { test } from "node:test";
import assert from "node:assert/strict";
import { autoLayout } from "../layout.js";

test("autoLayout is a no-op when every component already has coordinates", () => {
  const circuit = {
    components: [
      { id: "a", type: "and", x: 3, y: 4 },
      { id: "b", type: "or", x: 10, y: 2 },
    ],
    wires: [{ from: ["a", "out"], to: ["b", "a"] }],
  };
  autoLayout(circuit);
  assert.deepEqual([circuit.components[0].x, circuit.components[0].y], [3, 4]);
  assert.deepEqual([circuit.components[1].x, circuit.components[1].y], [10, 2]);
});

test("autoLayout layers a simple chain left-to-right", () => {
  const circuit = {
    components: [
      { id: "a", type: "and" },
      { id: "b", type: "or" },
      { id: "c", type: "xor" },
    ],
    wires: [
      { from: ["a", "out"], to: ["b", "a"] },
      { from: ["b", "out"], to: ["c", "a"] },
    ],
  };
  autoLayout(circuit);
  const x = Object.fromEntries(circuit.components.map((c) => [c.id, c.x]));
  assert.ok(x.a < x.b && x.b < x.c, `expected a<b<c, got ${JSON.stringify(x)}`);
});

test("autoLayout collapses a feedback loop (latch) into one column", () => {
  const circuit = {
    components: [
      { id: "a", type: "nand" },
      { id: "b", type: "nand" },
    ],
    wires: [
      { from: ["a", "out"], to: ["b", "a"] },
      { from: ["b", "out"], to: ["a", "a"] },
    ],
  };
  autoLayout(circuit);
  assert.equal(circuit.components[0].x, circuit.components[1].x, "latch halves share a column");
  assert.notEqual(circuit.components[0].y, circuit.components[1].y, "stacked, not overlapping");
});

test("autoLayout puts isolated components in column 0", () => {
  const circuit = {
    components: [{ id: "a", type: "and" }, { id: "b", type: "or" }],
    wires: [],
  };
  autoLayout(circuit);
  assert.equal(circuit.components[0].x, 0);
  assert.equal(circuit.components[1].x, 0);
});
