import { test } from "node:test";
import assert from "node:assert/strict";
import { autoLayout, fitView } from "../layout.js";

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

// -- fitView ------------------------------------------------------------------

const BOUNDS = { minX: 0, minY: 0, maxX: 400, maxY: 600 };
const VIEW = { width: 900, height: 400 };
// Where a world y lands on screen for a given fit (Editor's convention).
const at = (world, fit) => (world - fit.y) * fit.zoom;

test("fitView centres content in the canvas when nothing is claimed", () => {
  const fit = fitView(BOUNDS, VIEW);
  const above = at(BOUNDS.minY, fit); // gap over the top of the content
  const below = VIEW.height - at(BOUNDS.maxY, fit);
  assert.ok(fit.zoom > 0);
  assert.equal(above.toFixed(6), below.toFixed(6), "should be centred");
});

test("fitView keeps content inside the usable band when a bottom panel claims space", () => {
  const insets = { top: 40, bottom: 30 };
  const fit = fitView(BOUNDS, VIEW, insets);
  const top = at(BOUNDS.minY, fit);
  const bottom = at(BOUNDS.maxY, fit);
  assert.ok(top >= 40, `content starts at ${top}, must be >= the 40px top inset`);
  assert.ok(bottom <= VIEW.height - 30, `content ends at ${bottom}, must be <= ${VIEW.height - 30}`);
});

test("a claimed edge shrinks the zoom rather than hiding content", () => {
  const plain = fitView(BOUNDS, VIEW);
  const squeezed = fitView(BOUNDS, VIEW, { bottom: 120 });
  assert.ok(squeezed.zoom < plain.zoom, "must zoom out to clear the panel");
  assert.ok(at(BOUNDS.maxY, squeezed) <= VIEW.height - 120);
});

test("fitView survives a viewport smaller than its insets", () => {
  const fit = fitView(BOUNDS, { width: 100, height: 50 }, { top: 40, bottom: 40 });
  assert.ok(Number.isFinite(fit.zoom) && fit.zoom > 0);
  assert.ok(Number.isFinite(fit.x) && Number.isFinite(fit.y));
});

test("a circuit too big for minZoom is pinned to the band's start, not centred", () => {
  const huge = { minX: 0, minY: 0, maxX: 200, maxY: 8000 };
  const fit = fitView(huge, VIEW, { top: 40, bottom: 30 });
  assert.equal(fit.zoom, 0.1, "should sit on the floor");
  // Centre-while-clipped would push the start above the band, hiding it.
  assert.ok(at(huge.minY, fit) >= 40, `start at ${at(huge.minY, fit)} must stay in the band`);
});

test("fitting is not blocked by the zoom floor at realistic sizes", () => {
  // A tall ALU-scale circuit: ~54 grid cells of components.
  const tall = { minX: 0, minY: 0, maxX: 66 * 20, maxY: 54 * 20 };
  const fit = fitView(tall, { width: 910, height: 340 }, { bottom: 46 });
  assert.ok(fit.zoom > 0.1, `needs a real zoom, got ${fit.zoom}`);
  assert.ok(at(tall.maxY, fit) <= 340 - 46, "must clear the claimed bottom edge");
});
