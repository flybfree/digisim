import { test } from "node:test";
import assert from "node:assert/strict";
import { installGlobals, makeCanvas, makeElement } from "./dom-stub.js";
import { Editor, pinsFor, pinWidthFor } from "../editor.js";
import { renameComponent } from "../hierarchy.js";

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

// -- fitting around the floating panels ---------------------------------------
// The examples bar floats over the canvas and swallows clicks, so content must
// never be fitted underneath it: that is how the lower rows of a tall circuit
// became unclickable.

const BAR_TOP = 366;

function editorWithBar(circuit, { bar = true } = {}) {
  const canvas = makeCanvas({ width: 900, height: 400 });
  const barEl = makeElement("div");
  barEl.dataset.overlay = "bottom";
  barEl.hidden = !bar;
  barEl.getBoundingClientRect = () => ({
    left: 12, top: BAR_TOP, right: 420, bottom: 388, width: 408, height: 22,
  });
  const wrap = makeElement("div");
  wrap.querySelectorAll = (sel) => (sel === "[data-overlay]" ? [barEl] : []);
  canvas.parentElement = wrap;
  const ed = new Editor(canvas, {});
  ed.camera = { x: 0, y: 0, zoom: 1 };
  ed.setCircuit(circuit);
  return ed;
}

const tallCircuit = () => ({
  name: "tall",
  components: [comp("g1", "and", 0, 0), comp("g2", "and", 0, 50)],
  wires: [],
});

test("fitToContent keeps content clear of the examples bar", () => {
  const ed = editorWithBar(tallCircuit());
  ed.fitToContent();
  const rect = ed.compRect(ed.circuit.components[1]);
  const bottom = ed.toScreen({ x: 0, y: rect.y + rect.h }).y;
  const top = ed.toScreen({ x: 0, y: ed.compRect(ed.circuit.components[0]).y }).y;
  assert.ok(top >= 0, `content must stay on canvas (top ${top})`);
  assert.ok(bottom <= BAR_TOP, `content bottom ${bottom} must clear the bar at ${BAR_TOP}`);
});

test("a hidden panel claims nothing", () => {
  const covered = editorWithBar(tallCircuit());
  covered.fitToContent();
  const free = editorWithBar(tallCircuit(), { bar: false });
  free.fitToContent();
  assert.ok(free.camera.zoom > covered.camera.zoom, "a visible bar should cost zoom");
});

test("_overlayInsets is all-zero without a wrapper to measure", () => {
  const ed = makeEditor(tallCircuit());
  assert.deepEqual(ed._overlayInsets(), { top: 0, bottom: 0, left: 0, right: 0 });
});

test("render re-syncs a drawing surface left stale by a reflow", () => {
  // The canvas box shrinking without a window "resize" event (panels reflowing,
  // a scrollbar appearing) used to leave the backing store at its old size, so
  // the context's dpr scale no longer matched the box: the drawing was
  // stretched and clicks selected the component above the one under the cursor.
  const canvas = makeCanvas({ width: 900, height: 400 });
  const ed = new Editor(canvas, {});
  ed.setCircuit(twoGates());
  canvas.getBoundingClientRect = () => ({
    left: 0, top: 0, right: 900, bottom: 200, width: 900, height: 200, x: 0, y: 0,
  });
  canvas.clientHeight = 200;
  assert.equal(canvas.height, 400, "surface starts out stale");
  ed.render();
  assert.equal(canvas.height, 200, "render must resize the surface to box x dpr");
  assert.equal(canvas.width, 900);
});

// -- whole-document history (hierarchy edits cross scope boundaries) ---------

// A document plus an editor positioned *inside* the definition, the way
// enterDefEdit leaves the app: the canvas edits the definition object, while
// the document (with its other scopes) is owned by the app.
function insideDefinition() {
  const doc = {
    name: "t",
    components: [
      comp("a", "input", 0, 0),
      comp("u", "sub", 5, 0, { def: "d" }),
      comp("q", "output", 10, 0),
    ],
    wires: [
      { from: ["a", "out"], to: ["u", "P"] },
      { from: ["u", "Y"], to: ["q", "in"] },
    ],
    subcircuits: {
      d: {
        components: [comp("P", "input", 0, 0), comp("Y", "output", 9, 0)],
        wires: [{ from: ["P", "out"], to: ["Y", "in"] }],
      },
    },
  };
  const ed = makeEditor();
  const app = { document: doc, open: "d" };
  ed.setDocumentAccess({
    get: () => {
      if (app.open) app.document.subcircuits[app.open] = ed.circuit;
      return app.document;
    },
    restore: (document) => {
      app.document = document;
      ed.setCircuit(app.open ? document.subcircuits[app.open] : document);
    },
  });
  ed.setCircuit(doc.subcircuits.d);
  return { ed, app, doc };
}

const pinsOf = (doc) => {
  const def = doc.subcircuits.d;
  return {
    ports: def.components.map((c) => c.id),
    instanceWires: doc.wires.map((w) => `${w.from.join(".")}->${w.to.join(".")}`),
  };
};

test("a port rename is one undo step across every scope", () => {
  const { ed, app } = insideDefinition();
  const result = ed.applyDocumentEdit((doc) => renameComponent(doc, "d", "P", "PP"));
  assert.equal(result.ok, true);
  assert.deepEqual(pinsOf(app.document), {
    ports: ["PP", "Y"],
    instanceWires: ["a.out->u.PP", "u.Y->q.in"],
  });

  ed.undo();
  assert.deepEqual(pinsOf(app.document), {
    ports: ["P", "Y"],
    instanceWires: ["a.out->u.P", "u.Y->q.in"],
  });

  ed.redo();
  assert.deepEqual(pinsOf(app.document), {
    ports: ["PP", "Y"],
    instanceWires: ["a.out->u.PP", "u.Y->q.in"],
  });
});

test("a rejected hierarchy edit changes nothing and is not undoable", () => {
  const { ed, app } = insideDefinition();
  const before = JSON.stringify(app.document);
  const result = ed.applyDocumentEdit((doc) => renameComponent(doc, "d", "P", "Y"));
  assert.equal(result.ok, false);
  assert.match(result.error, /already used/);
  assert.equal(JSON.stringify(app.document), before, "document untouched");
  assert.equal(ed._undo.length, 0, "nothing on the undo stack");
  ed.undo(); // must be a no-op, not a wipe
  assert.equal(JSON.stringify(app.document), before);
});

test("undo inside a definition keeps the canvas on the definition", () => {
  const { ed, app } = insideDefinition();
  ed.applyDocumentEdit((doc) => renameComponent(doc, "d", "P", "PP"));
  ed.undo();
  assert.equal(ed.circuit, app.document.subcircuits.d, "still editing the definition");
  assert.deepEqual(ed.circuit.components.map((c) => c.id), ["P", "Y"]);
});

test("ordinary edits are undoable while editing a definition too", () => {
  const { ed, app } = insideDefinition();
  const gate = comp("g", "and", 4, 4);
  ed.snapshot();
  ed.circuit.components.push(gate);
  assert.equal(ed.circuit.components.length, 3);
  ed.undo();
  assert.equal(ed.circuit.components.length, 2);
  assert.equal(app.document.subcircuits.d.components.length, 2);
});

test("sub instance pins follow the definition's port positions", () => {
  const defs = {
    d: {
      components: [
        comp("late", "input", 0, 9),
        comp("B", "input", 0, 4),
        comp("A", "input", 0, 0),
        comp("Y", "output", 9, 0),
      ],
      wires: [],
    },
  };
  assert.deepEqual(pinsFor({ type: "sub", def: "d" }, defs), {
    in: ["A", "B", "late"],
    out: ["Y"],
  });
});

test("clicking a switch flips its bit; dragging the bank does not", () => {
  const flips = [];
  const ed = makeEditor(
    { name: "t", components: [comp("s", "switch_8", 0, 0, { value: 1 })], wires: [] },
    { onSwitch: (id, value) => flips.push([id, value]) }
  );
  assert.deepEqual(pinsFor({ type: "switch_8" }).out.slice(0, 2), ["b7", "b6"]);
  const box = ed.switchRect(ed.circuit.components[0], 0); // b7
  const at = { button: 0, clientX: box.x + box.w / 2, clientY: box.y + box.h / 2 };
  ed._onMouseDown(at);
  ed._onMouseUp(at);
  assert.deepEqual(flips, [["s", 129]]);
  const away = { ...at, clientX: at.clientX + 100 };
  ed._onMouseDown(at);
  ed._onMouseMove(away);
  ed._onMouseUp(away);
  assert.equal(flips.length, 1);
});

test("a wire leaving a subcircuit carries the block's output signal", () => {
  const ed = makeEditor({
    name: "t",
    components: [comp("u", "sub", 0, 0, { def: "d" }), comp("led", "led_8", 10, 0)],
    wires: [{ from: ["u", "y"], to: ["led", "b7"] }],
    subcircuits: { d: { components: [{ id: "y", type: "output" }], wires: [] } },
  });
  ed.setSignals({ "u/y.out": true });
  assert.equal(ed.signalFor("u", "y"), true);
  assert.equal(ed.pinDisplayValue(ed.circuit.components[1], "in", "b7"), true);
});
