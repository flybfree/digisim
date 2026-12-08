import { test } from "node:test";
import assert from "node:assert/strict";
import { installGlobals, makeCanvas } from "./dom-stub.js";
import { Editor, pinsFor, pinWidthFor } from "../editor.js";

installGlobals();

function makeEditor(circuit, opts = {}) {
  const ed = new Editor(makeCanvas(), opts);
  ed.camera = { x: 0, y: 0, zoom: 1 };
  if (circuit) ed.setCircuit(circuit);
  return ed;
}
const comp = (id, type, x, y, extra = {}) => ({ id, type, x, y, ...extra });
const twoGates = () => ({
  name: "t",
  components: [comp("n1", "nand", 0, 0), comp("a1", "and", 10, 0)],
  wires: [],
});
const findPin = (ed, id, kind, pin) =>
  ed._allPins().find((p) => p.comp.id === id && p.kind === kind && (pin == null || p.pin === pin));

// -- pin definitions ---------------------------------------------------------

test("pinsFor: gates, FFs, buses, sub ports", () => {
  assert.deepEqual(pinsFor({ type: "and" }), { in: ["a", "b"], out: ["out"] });
  assert.deepEqual(pinsFor({ type: "d_ff" }), { in: ["C", "D"], out: ["Q"] });
  assert.deepEqual(pinsFor({ type: "merge", bits: 2 }), { in: ["b1", "b0"], out: ["out"] });
  assert.deepEqual(pinsFor({ type: "split", bits: 3 }), { in: ["in"], out: ["b2", "b1", "b0"] });
  assert.deepEqual(pinsFor({ type: "adder" }), { in: ["a", "b", "cin"], out: ["sum", "cout"] });
  const defs = { mydef: { components: [{ type: "input", id: "p" }, { type: "output", id: "r" }], wires: [] } };
  assert.deepEqual(pinsFor({ type: "sub", def: "mydef" }, defs), { in: ["p"], out: ["r"] });
});

test("pinWidthFor: scalar vs bus widths", () => {
  assert.equal(pinWidthFor({ type: "and" }, "a"), 1);
  assert.equal(pinWidthFor({ type: "input", width: 4 }, "out"), 4);
  assert.equal(pinWidthFor({ type: "input", width: 1 }, "out"), 1);
  assert.equal(pinWidthFor({ type: "and_n", bits: 4 }, "a"), 4);
  assert.equal(pinWidthFor({ type: "merge", bits: 4 }, "out"), 4);
  assert.equal(pinWidthFor({ type: "merge", bits: 4 }, "b0"), 1);
  assert.equal(pinWidthFor({ type: "adder", bits: 4 }, "cin"), 1);
  assert.equal(pinWidthFor({ type: "adder", bits: 4 }, "sum"), 4);
  assert.equal(pinWidthFor({ type: "dmux", bits: 4 }, "sel"), 1);
  assert.equal(pinWidthFor({ type: "dmux", bits: 4 }, "in"), 4);
});

// -- geometry / hit-testing --------------------------------------------------

test("_captureRadiusWorld: 8 world px at normal zoom, screen floor when tiny", () => {
  const ed = makeEditor({ name: "t", components: [comp("g", "and", 0, 0)], wires: [] });
  const pin = findPin(ed, "g", "in", "a");
  ed.camera = { x: 0, y: 0, zoom: 1 };
  assert.equal(ed._captureRadiusWorld(pin), 8);
  ed.camera = { x: 0, y: 0, zoom: 0.5 };
  assert.equal(ed._captureRadiusWorld(pin), 10); // 5 screen px floor / 0.5
});

test("adjacent gate input capture circles do not overlap", () => {
  const g = comp("g", "and", 0, 0);
  const ed = makeEditor({ name: "t", components: [g], wires: [] });
  const a = ed.pinWorldPos(g, "in", "a");
  const b = ed.pinWorldPos(g, "in", "b");
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  const cap = ed._captureRadiusWorld({ kind: "in", comp: g, pin: "a" });
  assert.ok(d >= 2 * cap, `pins ${d.toFixed(2)} apart vs ${2 * cap} diameter`);
});

test("_nearestCompatiblePin captures the pin under the cursor (compatible only)", () => {
  const ed = makeEditor(twoGates());
  const nOut = findPin(ed, "n1", "out");
  const aIn = findPin(ed, "a1", "in", "a");
  const bIn = findPin(ed, "a1", "in", "b");
  const aOut = findPin(ed, "a1", "out");
  assert.equal(ed._nearestCompatiblePin(aIn.pos, nOut)?.pin, "a");
  assert.equal(ed._nearestCompatiblePin(bIn.pos, nOut)?.pin, "b");
  assert.equal(ed._nearestCompatiblePin({ x: aIn.pos.x + 500, y: aIn.pos.y + 500 }, nOut), null);
  assert.equal(ed._nearestCompatiblePin(aOut.pos, nOut), null); // never grabs an output
});

test("_pinAt grabs a pin in range, misses far away", () => {
  const ed = makeEditor(twoGates());
  const bIn = findPin(ed, "a1", "in", "b");
  assert.equal(ed._pinAt(bIn.pos)?.comp.id, "a1");
  assert.equal(ed._pinAt({ x: 100000, y: 100000 }), null);
});

test("_wireCompatible: opposite kinds, different components", () => {
  const ed = makeEditor(twoGates());
  assert.equal(ed._wireCompatible({ kind: "out", comp: { id: "x" } }, { kind: "in", comp: { id: "y" } }), true);
  assert.equal(ed._wireCompatible({ kind: "out", comp: { id: "x" } }, { kind: "out", comp: { id: "y" } }), false);
  assert.equal(ed._wireCompatible({ kind: "out", comp: { id: "x" } }, { kind: "in", comp: { id: "x" } }), false);
});

// -- wiring ------------------------------------------------------------------

test("_addWire: direction, duplicate, self, in-to-in", () => {
  const ed = makeEditor({ name: "t", components: [comp("a", "and", 0, 0), comp("b", "or", 10, 0)], wires: [] });
  const aOut = findPin(ed, "a", "out");
  const bInA = findPin(ed, "b", "in", "a");
  const bInB = findPin(ed, "b", "in", "b");
  const aInA = findPin(ed, "a", "in", "a");
  assert.equal(ed._addWire(aOut, bInA), true);
  assert.deepEqual(ed.circuit.wires[0], { from: ["a", "out"], to: ["b", "a"] });
  assert.equal(ed._addWire(aOut, bInA), false); // duplicate target
  assert.equal(ed._addWire(aOut, aInA), false); // self
  assert.equal(ed._addWire(bInA, bInB), false); // in -> in
});

test("_addWire reorders in->out and rejects a width mismatch", () => {
  const ed = makeEditor({ name: "t", components: [comp("a", "and", 0, 0), comp("b", "or", 10, 0)], wires: [] });
  const aOut = findPin(ed, "a", "out");
  const bIn = findPin(ed, "b", "in", "a");
  assert.equal(ed._addWire(bIn, aOut), true); // reversed still connects out->in

  let mismatch = null;
  const ed2 = makeEditor(
    { name: "t", components: [comp("i", "input", 0, 0, { width: 1 }), comp("n", "and_n", 10, 0, { bits: 4 })], wires: [] },
    { onWidthMismatch: (a, b, wa, wb) => (mismatch = { wa, wb }) }
  );
  assert.equal(ed2._addWire(findPin(ed2, "i", "out"), findPin(ed2, "n", "in", "a")), false);
  assert.deepEqual(mismatch, { wa: 1, wb: 4 });
});

// -- selection / align -------------------------------------------------------

test("_commitMarquee selects everything in the box", () => {
  const ed = makeEditor({ name: "t", components: [comp("a", "and", 0, 0), comp("b", "or", 10, 0)], wires: [] });
  ed._commitMarquee({ x: -50, y: -50 }, { x: 400, y: 200 }, false);
  assert.equal(ed.selectedComponentIds().length, 2);
});

test("alignSelected('left') lines components up on x", () => {
  const ed = makeEditor({ name: "t", components: [comp("a", "and", 0, 0), comp("b", "or", 5, 3)], wires: [] });
  ed._setSingle({ kind: "component", id: "a" });
  ed._toggleSelection("c:b");
  ed.alignSelected("left");
  assert.equal(ed.circuit.components[0].x, ed.circuit.components[1].x);
});

// -- undo / redo / delete ----------------------------------------------------

test("undo/redo round-trips a wire add", () => {
  const ed = makeEditor({ name: "t", components: [comp("a", "and", 0, 0), comp("b", "or", 10, 0)], wires: [] });
  assert.equal(ed._addWire(findPin(ed, "a", "out"), findPin(ed, "b", "in", "a")), true);
  assert.equal(ed.circuit.wires.length, 1);
  ed.undo();
  assert.equal(ed.circuit.wires.length, 0);
  ed.redo();
  assert.equal(ed.circuit.wires.length, 1);
});

test("deleteSelected removes a component and its wires; undo restores", () => {
  const ed = makeEditor({
    name: "t",
    components: [comp("a", "and", 0, 0), comp("b", "or", 10, 0)],
    wires: [{ from: ["a", "out"], to: ["b", "a"] }],
  });
  ed._setSingle({ kind: "component", id: "a" });
  ed.deleteSelected();
  assert.equal(ed.circuit.components.length, 1);
  assert.equal(ed.circuit.wires.length, 0);
  ed.undo();
  assert.equal(ed.circuit.components.length, 2);
  assert.equal(ed.circuit.wires.length, 1);
});

test("Escape cancels an armed wiring session and clears selection", () => {
  const ed = makeEditor(twoGates());
  ed.wiring = { from: findPin(ed, "n1", "out") };
  ed._setSingle({ kind: "component", id: "a1" });
  ed._onKeyDown({ target: { tagName: "canvas" }, key: "Escape", preventDefault() {} });
  assert.equal(ed.wiring, null);
  assert.equal(ed.selected, null);
});

// -- rendering smoke ---------------------------------------------------------

test("render() runs without throwing in both gate styles (wiring armed)", () => {
  const ed = makeEditor(twoGates());
  const cand = findPin(ed, "a1", "in", "a");
  ed.wiring = { from: findPin(ed, "n1", "out") };
  ed._hoverCandidate = cand;
  ed.mouse = { x: cand.pos.x, y: cand.pos.y };
  // A delayed component takes the badge-drawing path too.
  ed.circuit.components[0].delay = 3;
  for (const style of ["shapes", "boxes"]) {
    ed.gateStyle = style;
    ed.render(); // stub context records; must not throw
  }
});
