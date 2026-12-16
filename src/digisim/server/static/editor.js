// editor.js — canvas schematic editor for digisim.
//
// Holds the circuit JSON (the same shape the API speaks), renders it, and
// handles placement, moving, wiring, selection, pan/zoom. Structural edits
// are reported through the onStateChange callback so the app can persist
// them to the server; the editor never talks to the network itself.

import { fitView } from "./layout.js";
import { portNames } from "./hierarchy.js";
import {
  DISPLAY_TAG,
  DP_DOT,
  HEX_DISPLAY,
  HEX_SEGMENTS,
  isDisplay,
  RAW_DISPLAY,
  SEGMENT_BOX,
  SEGMENT_LINES,
  SEGMENT_NAMES,
  SEGMENT_OFF,
  SEGMENT_ON,
} from "./segments.js";

const GRID = 20; // world px per grid cell
const PIN_HIT = 9; // screen px pin dot size reference
const WIRE_CAP = 8; // world px pin capture circle (drawn ring == capture zone)
const WIRE_HIT = 6; // screen px wire hit tolerance
const DRAG_THRESHOLD = 4; // screen px before a press becomes a drag

// 8-bit banks: pins most significant first, as BANK_PINS in core.py.
export const BANK_PINS = Array.from({ length: 8 }, (_, i) => `b${7 - i}`);
const isBank = (type) => type === "switch_8" || type === "led_8";

export const PINS = {
  input: { in: [], out: ["out"] },
  output: { in: ["in"], out: ["out"] },
  [RAW_DISPLAY]: { in: [...SEGMENT_NAMES, "dp"], out: [] },
  [HEX_DISPLAY]: { in: ["in", "dp"], out: [] },
  switch_8: { in: [], out: BANK_PINS },
  led_8: { in: BANK_PINS, out: [] },
  constant: { in: [], out: ["out"] },
  clock: { in: [], out: ["out"] },
  and: { in: ["a", "b"], out: ["out"] },
  or: { in: ["a", "b"], out: ["out"] },
  not: { in: ["a"], out: ["out"] },
  xor: { in: ["a", "b"], out: ["out"] },
  xnor: { in: ["a", "b"], out: ["out"] },
  nand: { in: ["a", "b"], out: ["out"] },
  nor: { in: ["a", "b"], out: ["out"] },
  buff: { in: ["a"], out: ["out"] },
  d_ff: { in: ["C", "D"], out: ["Q"] },
  t_ff: { in: ["C", "T"], out: ["Q"] },
  jk_ff: { in: ["C", "J", "K"], out: ["Q"] },
  sr_ff: { in: ["C", "S", "R"], out: ["Q"] },
};

const BUS_BIT_PIN_NAMES = (comp) => {
  // Display MSB on top: b{bits-1} .. b0
  const bits = comp.bits ?? 4;
  return Array.from({ length: bits }, (_, i) => `b${bits - 1 - i}`);
};

// Pin layout for a component spec, including parameterized bus types and
// sub instances (ports come from the definition, when provided).
export function pinsFor(comp, defs) {
  if (comp.type === "sub") {
    // Ports come from the definition, ordered by where they sit in it (see
    // hierarchy.js:portsOf), so dragging a port moves the pin on every
    // instance. The server orders the same way when it flattens.
    return portNames(defs?.[comp.def]);
  }
  switch (comp.type) {
    case "merge":
      return { in: BUS_BIT_PIN_NAMES(comp), out: ["out"] };
    case "split":
      return { in: ["in"], out: BUS_BIT_PIN_NAMES(comp) };
    case "not_n":
      return { in: ["a"], out: ["out"] };
    case "and_n":
    case "or_n":
    case "xor_n":
      return { in: ["a", "b"], out: ["out"] };
    case "adder":
      return { in: ["a", "b", "cin"], out: ["sum", "cout"] };
    case "mux":
      return { in: ["a", "b", "sel"], out: ["out"] };
    case "dmux":
      return { in: ["in", "sel"], out: ["a", "b"] };
    default:
      return PINS[comp.type] || { in: [], out: [] };
  }
}

// Set of pin names that carry multi-bit values.
export function busPinsFor(comp, defs) {
  if (comp.type === "sub") {
    const set = new Set();
    for (const c of defs?.[comp.def]?.components || []) {
      if ((c.type === "input" || c.type === "output") && (c.width ?? 1) > 1) {
        set.add(c.id);
      }
    }
    return set;
  }
  switch (comp.type) {
    case HEX_DISPLAY:
      return new Set(["in"]);
    case "merge":
      return new Set(["out"]);
    case "split":
      return new Set(["in"]);
    case "not_n":
      return new Set(["a", "out"]);
    case "and_n":
    case "or_n":
    case "xor_n":
      return new Set(["a", "b", "out"]);
    case "adder":
      return new Set(["a", "b", "sum"]);
    case "mux":
      return new Set(["a", "b", "out"]);
    case "dmux":
      return new Set(["in", "a", "b"]);
    case "input":
    case "constant":
      return new Set((comp.width ?? 1) > 1 ? ["out"] : []);
    case "output":
      return new Set((comp.width ?? 1) > 1 ? ["in", "out"] : []);
    default:
      return new Set();
  }
}

export function pinWidthFor(comp, pin, defs) {
  if (comp.type === HEX_DISPLAY) return pin === "in" ? 4 : 1;
  if (comp.type === "sub") {
    const inner = (defs?.[comp.def]?.components || []).find((c) => c.id === pin);
    return inner?.width ?? 1;
  }
  if (comp.type === "input" || comp.type === "constant" || comp.type === "output") {
    return busPinsFor(comp, defs).has(pin) ? comp.width ?? 1 : 1;
  }
  if (["merge", "split", "not_n", "and_n", "or_n", "xor_n", "adder", "mux", "dmux"].includes(comp.type)) {
    return busPinsFor(comp, defs).has(pin) ? comp.bits ?? 4 : 1;
  }
  return 1;
}

const COLORS = {
  bg: "#14161a",
  grid: "#23272e",
  body: "#1d2127",
  border: "#39404b",
  selected: "#42a5f5",
  text: "#d7dbe0",
  dim: "#8a919c",
  high: "#4caf50",
  low: "#566070",
  wireOff: "#4a515c",
  wireOn: "#4caf50",
  busOn: "#42a5f5",
};

// --- ANSI/IEEE Std 91 gate symbol rendering ---------------------------------

// Scalar gates drawn as distinctive-shape symbols.
const GATE_SHAPES = new Set([
  "and", "or", "not", "xor", "xnor", "nand", "nor", "buff",
]);
// Gates with a negated (bubbled) output.
const BUBBLED = new Set(["nand", "nor", "xnor", "not"]);
// Distinctive-shape base type (nand->and etc.); XOR family uses the OR body
// plus an extra back arc (flagged by type).
const GATE_BASE = { nand: "and", nor: "or", xor: "or", xnor: "or", not: "buff" };
// ANSI/IEEE rectangular-symbol qualification labels.
const ANSI_BOX_LABEL = {
  and: "&", nand: "&", or: "≥1", nor: "≥1", xor: "=1", xnor: "=1",
  not: "1", buff: "1",
};
// Display labels for parts whose type name is ugly.
const FALLBACK_LABEL = {
  merge: "MERGE", split: "SPLIT", mux: "MUX", dmux: "DMUX", adder: "ADD",
  and_n: "AND▸", or_n: "OR▸", xor_n: "XOR▸", not_n: "NOT▸",
};

function compSize(type) {
  // [width, height] in grid cells
  if (isBank(type)) return [5.5, 8.2];
  // Tall enough that eight pin capture circles do not overlap.
  if (type === RAW_DISPLAY) return [5.5, 8.2];
  if (type === HEX_DISPLAY) return [5.5, 5];
  if (type === "not" || type === "buff") return [2.5, 2];
  if (type === "jk_ff" || type === "sr_ff") return [3, 3.2];
  if (["d_ff", "t_ff"].includes(type)) return [3, 2.6];
  if (["input", "output", "constant", "clock"].includes(type)) return [5, 1.6];
  if (type === "adder" || type === "mux" || type === "dmux") return [3.6, 3.2];
  if (["merge", "split"].includes(type)) return [3, 3.4];
  if (["not_n"].includes(type)) return [3, 2.2];
  if (["and_n", "or_n", "xor_n"].includes(type)) return [3.4, 2.8];
  return [3.4, 2.6]; // two-input gates
}

function bezierPoint(p0, p1, t) {
  const dx = Math.max(40, Math.abs(p1.x - p0.x) / 2);
  const c0 = { x: p0.x + dx, y: p0.y };
  const c1 = { x: p1.x - dx, y: p1.y };
  const mt = 1 - t;
  return {
    x:
      mt * mt * mt * p0.x +
      3 * mt * mt * t * c0.x +
      3 * mt * t * t * c1.x +
      t * t * t * p1.x,
    y:
      mt * mt * mt * p0.y +
      3 * mt * mt * t * c0.y +
      3 * mt * t * t * c1.y +
      t * t * t * p1.y,
  };
}

export class Editor {
  constructor(canvas, { onStateChange, onSelect, onWidthMismatch, onEditDef, onHistoryChange, onSelectionChange, onSwitch } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onStateChange = onStateChange || (() => {});
    // (id, value): a switch on the canvas was clicked.
    this.onSwitch = onSwitch || (() => {});
    this.onSelect = onSelect || (() => {});
    this.onWidthMismatch = onWidthMismatch || null;
    this.onEditDef = onEditDef || null;
    this.onHistoryChange = onHistoryChange || null;
    this.onSelectionChange = onSelectionChange || null;
    this.circuit = { name: "", components: [], wires: [] };
    this.signals = {}; // "comp.pin" -> bool
    this.camera = { x: -40, y: -40, zoom: 1 };
    this.placingType = null;
    this.placingDef = null; // set when placing a sub instance
    this.selected = null; // {kind: "component", id} | {kind: "wire", index} | {kind: "multi"}
    this.selection = new Set(); // multi-select keys: "c:<id>" / "w:<index>"
    this.wiring = null; // armed wire session: { from: pin } — click a pin, then click its mate
    this._hoverPin = null; // pin under the cursor (idle hover feedback)
    this._hoverCandidate = null; // compatible pin under the cursor while wiring
    this.drag = null;
    this.mouse = { x: 0, y: 0 };
    this._spaceDown = false; // Space held: drag pans instead of marquee
    this._undo = [];
    this._redo = [];
    this._preMove = null;
    let gateStyle = "shapes";
    try {
      gateStyle = localStorage.getItem("digisim-gate-style") || "shapes";
    } catch {}
    this.gateStyle = gateStyle; // "shapes" (distinctive) | "boxes" (ANSI/IEEE)
    this._bind();
    this.resize();
  }

  setGateStyle(style) {
    this.gateStyle =
      style || (this.gateStyle === "shapes" ? "boxes" : "shapes");
    try {
      localStorage.setItem("digisim-gate-style", this.gateStyle);
    } catch {}
    this.render();
  }

  // -- selection --------------------------------------------------------------

  selectedComponentIds() {
    const ids = [];
    for (const key of this.selection) if (key.startsWith("c:")) ids.push(key.slice(2));
    return ids;
  }

  selectedWireIndices() {
    const out = [];
    for (const key of this.selection) if (key.startsWith("w:")) out.push(Number(key.slice(2)));
    return out;
  }

  _isCompSelected(comp) {
    return this.selection.has("c:" + comp.id);
  }

  _isWireSelected(index) {
    return this.selection.has("w:" + index);
  }

  _setSingle(sel) {
    this.selection = sel
      ? new Set([sel.kind === "component" ? "c:" + sel.id : "w:" + sel.index])
      : new Set();
    this.selected = sel || null;
    this.onSelect(this.selected);
    this.onSelectionChange?.();
  }

  // Recompute the primary selection from the multi-select set and notify.
  _applySelection() {
    const comps = this.selectedComponentIds();
    const wires = this.selectedWireIndices();
    const total = comps.length + wires.length;
    if (!total) this.selected = null;
    else if (total === 1)
      this.selected = comps.length
        ? { kind: "component", id: comps[0] }
        : { kind: "wire", index: wires[0] };
    else this.selected = { kind: "multi" };
    this.onSelect(this.selected);
    this.onSelectionChange?.();
  }

  _toggleSelection(key) {
    if (this.selection.has(key)) this.selection.delete(key);
    else this.selection.add(key);
    this._applySelection();
  }

  _clearSelection() {
    this.selection = new Set();
    this.selected = null;
    this.onSelect(null);
    this.onSelectionChange?.();
  }

  // Align/distribute the selected components. Modes: left | centerx | right
  // | top | middle | bottom | distx | disty (last two need 3+ components).
  alignSelected(mode) {
    const comps = this.selectedComponentIds()
      .map((id) => this.circuit.components.find((c) => c.id === id))
      .filter(Boolean);
    if (comps.length < 2) return;
    if ((mode === "distx" || mode === "disty") && comps.length < 3) return;
    this.snapshot();
    const boxes = comps.map((c) => ({ c, r: this.compRect(c) }));
    const minX = Math.min(...boxes.map((b) => b.r.x));
    const maxX = Math.max(...boxes.map((b) => b.r.x + b.r.w));
    const minY = Math.min(...boxes.map((b) => b.r.y));
    const maxY = Math.max(...boxes.map((b) => b.r.y + b.r.h));
    const moveX = (b, x) => (b.c.x = x / GRID);
    const moveY = (b, y) => (b.c.y = y / GRID);
    if (mode === "left") boxes.forEach((b) => moveX(b, minX));
    else if (mode === "right") boxes.forEach((b) => moveX(b, maxX - b.r.w));
    else if (mode === "centerx") {
      const mid = (minX + maxX) / 2;
      boxes.forEach((b) => moveX(b, mid - b.r.w / 2));
    } else if (mode === "top") boxes.forEach((b) => moveY(b, minY));
    else if (mode === "bottom") boxes.forEach((b) => moveY(b, maxY - b.r.h));
    else if (mode === "middle") {
      const mid = (minY + maxY) / 2;
      boxes.forEach((b) => moveY(b, mid - b.r.h / 2));
    } else if (mode === "distx" || mode === "disty") {
      const axis = mode === "distx" ? "x" : "y";
      const size = axis === "x" ? "w" : "h";
      const lo = axis === "x" ? minX : minY;
      const hi = axis === "x" ? maxX : maxY;
      boxes.sort((a, b) => a.r[axis] - b.r[axis]);
      const first = boxes[0];
      const last = boxes[boxes.length - 1];
      const c0 = first.r[axis] + first.r[size] / 2;
      const c1 = last.r[axis] + last.r[size] / 2;
      const step = (c1 - c0) / (boxes.length - 1);
      boxes.forEach((b, i) => {
        const target = c0 + step * i - b.r[size] / 2;
        axis === "x" ? moveX(b, target) : moveY(b, target);
      });
    }
    this.onStateChange();
    this.render();
  }

  // -- undo / redo ----------------------------------------------------------

  _cloneState() {
    return structuredClone(this.circuit);
  }

  // Operations that cross scope boundaries — renaming a port, encapsulating a
  // selection — edit the definition *and* the instance wires in every parent
  // scope. Undoing only the scope on the canvas would leave the circuit wired
  // to ports that no longer exist, so the app installs a document hook and
  // history records the whole document instead.
  setDocumentAccess(access) {
    this.documentAccess = access || null; // {get(), restore(document)}
  }

  _snapshotNow() {
    if (this.documentAccess) {
      return { document: structuredClone(this.documentAccess.get()) };
    }
    return { scope: this._cloneState() };
  }

  _restore(entry) {
    if (entry.document) this.documentAccess.restore(entry.document);
    else this.circuit = entry.scope;
  }

  // Record the current (pre-mutation) state; call immediately before edits.
  snapshot() {
    this._pushSnapshot(this._snapshotNow());
  }

  // Applies a whole-document edit as one undo step. The mutation runs against a
  // copy first: if it reports a failure (a port name that is already taken, say)
  // the real circuit is untouched and nothing lands on the undo stack, and if it
  // succeeds the copy simply *becomes* the circuit.
  //
  // Returns whatever `mutate` returned: {ok: true, ...} or {ok: false, error}.
  applyDocumentEdit(mutate) {
    if (!this.documentAccess) return { ok: false, error: "no document loaded" };
    const current = this.documentAccess.get();
    const probe = structuredClone(current);
    const result = mutate(probe);
    if (!result || result.ok === false) {
      return result || { ok: false, error: "edit failed" };
    }
    this._pushSnapshot({ document: current });
    this.documentAccess.restore(probe);
    this.wiring = null;
    this.onStateChange?.();
    this.render();
    this._historyChanged();
    return result;
  }

  _pushSnapshot(state) {
    this._undo.push(state);
    if (this._undo.length > 200) this._undo.shift();
    this._redo = [];
    this._historyChanged();
  }

  resetHistory() {
    this._undo = [];
    this._redo = [];
    this._historyChanged();
  }

  _historyChanged() {
    this.onHistoryChange?.(this._undo.length > 0, this._redo.length > 0);
  }

  undo() {
    if (!this._undo.length) return;
    this._redo.push(this._snapshotNow());
    this._restore(this._undo.pop());
    this.wiring = null;
    this._clearSelection();
    this.onStateChange();
    this.render();
    this._historyChanged();
  }

  redo() {
    if (!this._redo.length) return;
    this._undo.push(this._snapshotNow());
    this._restore(this._redo.pop());
    this.wiring = null;
    this._clearSelection();
    this.onStateChange();
    this.render();
    this._historyChanged();
  }

  // -- public API ---------------------------------------------------------

  setCircuit(circuit) {
    const prev = this.selected;
    this.circuit = circuit;
    this.wiring = null;
    const ids = new Set(circuit.components.map((c) => c.id));
    const wireCount = circuit.wires?.length ?? 0;
    this.selection = new Set(
      [...this.selection].filter((k) =>
        k.startsWith("c:") ? ids.has(k.slice(2)) : Number(k.slice(2)) < wireCount
      )
    );
    if (prev && prev.kind === "component" && !this.selection.has("c:" + prev.id)) {
      this.selected = null;
    } else if (prev && prev.kind === "multi" && !this.selection.size) {
      this.selected = null;
    }
    this.render();
  }

  setSignals(signals) {
    this.signals = signals || {};
    this.render();
  }

  setPlacing(type, def = null) {
    this.placingType = type;
    this.placingDef = type === "sub" ? def : null;
    this.canvas.style.cursor = type ? "crosshair" : "default";
    this.render();
  }

  resize() {
    this._syncSurface();
    this.render();
  }

  // Keep the drawing surface in step with the element's CSS box.
  //
  // The surface is sized in device pixels (CSS px x devicePixelRatio) and the
  // context is scaled by the same factor, so all drawing stays in CSS px and
  // lines up with toScreen/toWorld — which hit-testing depends on. Sizing it
  // only on window "resize" is not enough: the canvas box also changes when
  // panels reflow or a scrollbar appears, and a stale surface then stretches
  // the drawing over the new box. Everything looks fine but is drawn at the
  // wrong y, so clicks select the component above the one under the cursor.
  // Checking on every render makes that class of bug impossible.
  _syncSurface() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width === w && this.canvas.height === h && this.dpr === dpr) {
      return false;
    }
    this.canvas.width = w;
    this.canvas.height = h;
    this.dpr = dpr;
    return true; // assigning width/height resets the context state
  }

  fitToContent() {
    const comps = this.circuit.components;
    if (!comps.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of comps) {
      const [w, h] = this._size(c);
      minX = Math.min(minX, (c.x ?? 0) * GRID);
      minY = Math.min(minY, (c.y ?? 0) * GRID);
      maxX = Math.max(maxX, ((c.x ?? 0) + w) * GRID);
      maxY = Math.max(maxY, ((c.y ?? 0) + h) * GRID);
    }
    const fit = fitView(
      { minX, minY, maxX, maxY },
      { width: this.canvas.clientWidth || 800, height: this.canvas.clientHeight || 600 },
      this._overlayInsets()
    );
    this.camera.zoom = fit.zoom;
    this.camera.x = fit.x;
    this.camera.y = fit.y;
    this.render();
  }

  // The examples bar, align bar and inspector float over the canvas. A click on
  // one of them never reaches the canvas, so content fitted underneath is
  // visible but unreachable — exactly what made the bottom rows of a tall
  // circuit unclickable. Each panel declares the edge it is pinned to with
  // data-overlay; ask the DOM how much of each edge it has actually claimed
  // (the examples bar wraps as the library grows, so measuring beats guessing).
  _overlayInsets() {
    const insets = { top: 0, bottom: 0, left: 0, right: 0 };
    const wrap = this.canvas.parentElement;
    if (!wrap || typeof wrap.querySelectorAll !== "function") return insets;
    const crect = this.canvas.getBoundingClientRect();
    const gap = 8; // screen px of breathing room between a panel and the content
    for (const el of wrap.querySelectorAll("[data-overlay]")) {
      if (el.hidden) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const edge = el.dataset?.overlay;
      if (edge === "bottom") {
        insets.bottom = Math.max(insets.bottom, crect.bottom - rect.top + gap);
      } else if (edge === "top") {
        insets.top = Math.max(insets.top, rect.bottom - crect.top + gap);
      } else if (edge === "left") {
        insets.left = Math.max(insets.left, rect.right - crect.left + gap);
      } else if (edge === "right") {
        insets.right = Math.max(insets.right, crect.right - rect.left + gap);
      }
    }
    return insets;
  }

  deleteSelected() {
    const compIds = this.selectedComponentIds();
    const wireIdx = this.selectedWireIndices();
    if (!compIds.length && !wireIdx.length) return;
    this.snapshot();
    // Grab wire objects before index shifts from component removal.
    const doomedWires = new Set(wireIdx.map((i) => this.circuit.wires[i]).filter(Boolean));
    if (compIds.length) {
      const idSet = new Set(compIds);
      this.circuit.components = this.circuit.components.filter((c) => !idSet.has(c.id));
      this.circuit.wires = this.circuit.wires.filter(
        (w) => !idSet.has(w.from[0]) && !idSet.has(w.to[0]) && !doomedWires.has(w)
      );
    } else {
      this.circuit.wires = this.circuit.wires.filter((w) => !doomedWires.has(w));
    }
    this._clearSelection();
    this.onStateChange();
    this.render();
  }

  // -- coordinate helpers ---------------------------------------------------

  toScreen(p) {
    return {
      x: (p.x - this.camera.x) * this.camera.zoom,
      y: (p.y - this.camera.y) * this.camera.zoom,
    };
  }

  toWorld(sx, sy) {
    return {
      x: sx / this.camera.zoom + this.camera.x,
      y: sy / this.camera.zoom + this.camera.y,
    };
  }

  // Box size in grid cells; sub instances scale with their port count.
  _size(comp) {
    if (comp.type === "sub") {
      const pins = pinsFor(comp, this.circuit.subcircuits);
      const rows = Math.max(pins.in.length, pins.out.length, 1);
      return [3.8, Math.max(2.4, rows * 0.95 + 0.9)];
    }
    return compSize(comp.type);
  }

  compRect(comp) {
    const [w, h] = this._size(comp);
    return {
      x: (comp.x ?? 0) * GRID,
      y: (comp.y ?? 0) * GRID,
      w: w * GRID,
      h: h * GRID,
    };
  }

  pinWorldPos(comp, kind, pinName) {
    const pins = pinsFor(comp, this.circuit.subcircuits);
    const names = kind === "in" ? pins.in : pins.out;
    const index = names.indexOf(pinName);
    if (index < 0) return null;
    const r = this.compRect(comp);
    let x = kind === "in" ? r.x : r.x + r.w;
    const y = r.y + (r.h * (index + 1)) / (names.length + 1);
    // OR-family gates: sit the input pins on the curved back (on the extra
    // arc for XOR/XNOR) instead of floating at the bounding-box edge.
    const base = GATE_BASE[comp.type] || comp.type;
    if (kind === "in" && base === "or" && GATE_SHAPES.has(comp.type)) {
      const g = this._gateGeom(comp.type, r.x, r.y, r.w, r.h);
      const t = (y - r.y) / r.h;
      const onArc = (ax) => ax + 2 * (1 - t) * t * g.span * 0.22;
      x = g.isXor ? onArc(r.x) : onArc(g.sx);
    }
    // Shape-mode gates with a complement bubble: the output pin — wire
    // endpoint, drawn dot and hit target — belongs at the bubble, where
    // the symbol's output actually is, not the bounding-box edge. The
    // bubble's body-coloured fill visually covers the wire stub.
    if (
      kind === "out" &&
      this.gateStyle === "shapes" &&
      GATE_SHAPES.has(comp.type) &&
      BUBBLED.has(comp.type)
    ) {
      const g = this._gateGeom(comp.type, r.x, r.y, r.w, r.h);
      x = r.x + g.bw;
    }
    return { x, y };
  }

  signalFor(compId, pin) {
    const key = `${compId}.${pin}`;
    if (key in this.signals) return this.signals[key];
    // A subcircuit's output is reported by the port component flattened inside
    // it, "<instance>/<port>", not by the instance itself.
    const port = `${compId}/${pin}.out`;
    return port in this.signals ? this.signals[port] : null;
  }

  // -- hit testing ----------------------------------------------------------

  _allPins() {
    const pins = [];
    const defs = this.circuit.subcircuits;
    for (const comp of this.circuit.components) {
      const defsForComp = pinsFor(comp, defs);
      for (const pin of defsForComp.in) {
        pins.push({ kind: "in", comp, pin, pos: this.pinWorldPos(comp, "in", pin) });
      }
      for (const pin of defsForComp.out) {
        pins.push({
          kind: "out",
          comp,
          pin,
          pos: this.pinWorldPos(comp, "out", pin),
        });
      }
    }
    return pins;
  }

  // Single source of truth for a pin's grab/capture size, in WORLD px. The
  // ring drawn around a pin is exactly this radius, so the cursor must be
  // INSIDE the visible circle to grab or connect it. Adjacent gate input
  // pins sit ~17 world px apart, so an 8 px circle never overlaps; a small
  // screen-space floor keeps pins clickable when zoomed far out.
  _captureRadiusWorld(p) {
    let r = WIRE_CAP;
    if (
      p.kind === "out" &&
      this.gateStyle === "shapes" &&
      GATE_SHAPES.has(p.comp.type) &&
      BUBBLED.has(p.comp.type)
    ) {
      // The output pin sits at the bubble centre; cover the whole bubble.
      const r0 = this.compRect(p.comp);
      r = Math.max(r, this._gateGeom(p.comp.type, r0.x, r0.y, r0.w, r0.h).br);
    }
    return Math.max(r, 5 / this.camera.zoom); // never smaller than 5 screen px
  }

  _pinAt(wp) {
    let best = null;
    let bestDist = Infinity;
    for (const p of this._allPins()) {
      const threshold = this._captureRadiusWorld(p);
      const d = Math.hypot(p.pos.x - wp.x, p.pos.y - wp.y);
      if (d <= threshold && d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best;
  }

  _wireCompatible(a, b) {
    return a.kind !== b.kind && a.comp.id !== b.comp.id;
  }

  // Nearest pin that could legally receive a wire from `from`. Capture
  // requires the cursor INSIDE the pin's capture circle — the same radius
  // the candidate ring is drawn at (see _captureRadiusWorld) — so adjacent
  // pins never compete, and nearest-wins resolves any that still touch.
  _nearestCompatiblePin(wp, from) {
    let best = null;
    let bestDist = Infinity;
    for (const p of this._allPins()) {
      if (!this._wireCompatible(from, p)) continue;
      const d = Math.hypot(p.pos.x - wp.x, p.pos.y - wp.y);
      const cap = this._captureRadiusWorld(p);
      if (d <= cap && d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best;
  }

  _compAt(wp) {
    for (let i = this.circuit.components.length - 1; i >= 0; i--) {
      const r = this.compRect(this.circuit.components[i]);
      if (wp.x >= r.x && wp.x <= r.x + r.w && wp.y >= r.y && wp.y <= r.y + r.h) {
        return this.circuit.components[i];
      }
    }
    return null;
  }

  // World-space box of one toggle switch, level with its output pin.
  switchRect(comp, index) {
    const r = this.compRect(comp);
    const y = r.y + (r.h * (index + 1)) / (BANK_PINS.length + 1);
    return { x: r.x + r.w * 0.28, y: y - 7, w: r.w * 0.4, h: 14 };
  }

  // Index (0 = b7) of the switch under a point, or null.
  _switchAt(comp, wp) {
    if (comp.type !== "switch_8") return null;
    for (let i = 0; i < BANK_PINS.length; i++) {
      const s = this.switchRect(comp, i);
      if (wp.x >= s.x && wp.x <= s.x + s.w && wp.y >= s.y && wp.y <= s.y + s.h) return i;
    }
    return null;
  }

  _wireAt(wp) {
    for (let i = this.circuit.wires.length - 1; i >= 0; i--) {
      const w = this.circuit.wires[i];
      const p0 = this._wireEndpoint(w, "from");
      const p1 = this._wireEndpoint(w, "to");
      if (!p0 || !p1) continue;
      for (let s = 0; s <= 24; s++) {
        const pt = bezierPoint(p0, p1, s / 24);
        if (Math.hypot(pt.x - wp.x, pt.y - wp.y) < WIRE_HIT / this.camera.zoom) {
          return i;
        }
      }
    }
    return null;
  }

  _wireEndpoint(w, end) {
    const [compId, pin] = w[end];
    const comp = this.circuit.components.find((c) => c.id === compId);
    if (!comp) return null;
    const kind = end === "from" ? "out" : "in";
    return this.pinWorldPos(comp, kind, pin);
  }

  _nextId(type) {
    let n = 1;
    const ids = new Set(this.circuit.components.map((c) => c.id));
    while (ids.has(`${type}${n}`)) n += 1;
    return `${type}${n}`;
  }

  // -- interaction ----------------------------------------------------------

  _bind() {
    const canvas = this.canvas;
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("mousedown", (e) => this._onMouseDown(e));
    window.addEventListener("mousemove", (e) => this._onMouseMove(e));
    window.addEventListener("mouseup", (e) => this._onMouseUp(e));
    canvas.addEventListener("wheel", (e) => this._onWheel(e), { passive: false });
    canvas.addEventListener("dblclick", (e) => this._onDblClick(e));
    window.addEventListener("keydown", (e) => this._onKeyDown(e));
    // The canvas box can change without a window resize (panels reflowing), so
    // watch the element itself; _syncSurface() then re-sizes the backing store
    // and the redraw replaces the stretched frame.
    if (typeof ResizeObserver === "function") {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(canvas);
    }
    window.addEventListener("keyup", (e) => {
      if (e.key === " ") this._spaceDown = false;
    });
  }

  _onDblClick(e) {
    const sp = this._screenPos(e);
    const wp = this.toWorld(sp.x, sp.y);
    const comp = this._compAt(wp);
    if (comp && comp.type === "sub" && comp.def && this.onEditDef) {
      this.onEditDef(comp.def);
    }
  }

  _screenPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  _onMouseDown(e) {
    const sp = this._screenPos(e);
    const wp = this.toWorld(sp.x, sp.y);
    if (e.button === 2) {
      // Right click: cancel placement / pending wire / selection.
      this.wiring = null;
      if (this.placingType) this.setPlacing(null);
      else {
        this._clearSelection();
        this.render();
      }
      return;
    }
    if (e.button === 1) {
      // Middle drag always pans.
      e.preventDefault();
      this.drag = { mode: "pan", startScreen: sp, startCamera: { ...this.camera } };
      return;
    }
    if (e.button !== 0) return;

    if (this._spaceDown) {
      this.drag = { mode: "pan", startScreen: sp, startCamera: { ...this.camera } };
      return;
    }

    if (this.placingType) {
      const placingComp = { type: this.placingType, def: this.placingDef };
      const [w, h] = this._size(placingComp);
      // The banks' type names end in a digit, which would run into the counter.
      const bankBase = { switch_8: "switches", led_8: "leds" }[this.placingType];
      const idBase = this.placingType === "sub" ? this.placingDef : bankBase ?? this.placingType;
      const comp = {
        id: this._nextId(idBase),
        type: this.placingType,
        x: Math.round(wp.x / GRID - w / 2),
        y: Math.round(wp.y / GRID - h / 2),
      };
      if (this.placingType === "sub") comp.def = this.placingDef;
      if (["input", "constant", "switch_8"].includes(this.placingType)) {
        comp.value = 0;
      }
      if (this.placingType === "clock") comp.period = 4;
      if (
        ["merge", "split", "not_n", "and_n", "or_n", "xor_n", "adder", "mux", "dmux"].includes(
          this.placingType
        )
      ) {
        comp.bits = 4;
      }
      this.snapshot();
      this.circuit.components.push(comp);
      this.setPlacing(null);
      this._setSingle({ kind: "component", id: comp.id });
      this.onStateChange();
      this.render();
      return;
    }

    // An armed wire session (pin previously clicked) is modal: clicks
    // finish, retarget, or cancel it; press-drag anywhere keeps drawing
    // the lead — marquee/move never steal a wire in progress.
    if (this.wiring) {
      // Magnet: a compatible pin whose capture circle contains the cursor
      // completes on click. The circle radius equals the drawn ring.
      const snap = this._nearestCompatiblePin(wp, this.wiring.from);
      if (snap) {
        if (this._addWire(this.wiring.from, snap)) this.onStateChange();
        this.wiring = null;
        this._hoverCandidate = null;
        this.render();
        return;
      }
      const target = this._pinAt(wp);
      if (
        target &&
        target.kind === this.wiring.from.kind &&
        target.pin === this.wiring.from.pin &&
        target.comp.id === this.wiring.from.comp.id
      ) {
        this.wiring = null; // clicked the same pin again: un-arm
        this.render();
        return;
      }
      if (target) {
        // Clicked a different, incompatible pin: retarget the lead to it.
        this.wiring = { from: target };
        this.drag = { mode: "wire", from: target, startScreen: sp };
        this.render();
        return;
      }
      // Not a pin: the drag keeps drawing the lead from here. A plain
      // click (no drag) on empty canvas dismisses the session instead.
      this.drag = {
        mode: "wire",
        from: this.wiring.from,
        startScreen: sp,
        dismissOnClick: true,
      };
      this.render();
      return;
    }

    const pin = this._pinAt(wp);
    if (pin) {
      // Arm a wire session; also works as a classic press-drag-release.
      this.wiring = { from: pin };
      this.drag = { mode: "wire", from: pin, startScreen: sp };
      this.render();
      return;
    }

    const comp = this._compAt(wp);
    if (comp) {
      const key = "c:" + comp.id;
      if (e.shiftKey) {
        this._toggleSelection(key);
        this.render();
        return;
      }
      if (!this.selection.has(key)) this._setSingle({ kind: "component", id: comp.id });
      // Drag every selected component (group move; usually just one).
      // A press that never passes the drag threshold is just a click: the
      // component stays put, highlighted as the movable selection.
      this._preMove = this._snapshotNow();
      const offsets = new Map();
      const comps = this.selectedComponentIds()
        .map((id) => this.circuit.components.find((c) => c.id === id))
        .filter(Boolean);
      for (const c of comps) {
        offsets.set(c.id, { x: wp.x - (c.x ?? 0) * GRID, y: wp.y - (c.y ?? 0) * GRID });
      }
      this.drag = { mode: "move", comps, offsets, startScreen: sp, armed: false, moved: false };
      // A click (not a drag) on a switch flips it; see _onMouseUp.
      const index = this._switchAt(comp, wp);
      if (index !== null) this.drag.flip = { comp, index };
      this.render();
      return;
    }

    const wireIndex = this._wireAt(wp);
    if (wireIndex !== null) {
      if (e.shiftKey) this._toggleSelection("w:" + wireIndex);
      else this._setSingle({ kind: "wire", index: wireIndex });
      this.render();
      return;
    }

    // Empty canvas: drag out a marquee selection (Space held pans instead).
    // A press inside any pin's capture circle was already claimed above
    // (the early _pinAt check), so a marquee only starts where no pin is.
    this.drag = { mode: "marquee", startScreen: sp, additive: e.shiftKey };
  }

  _onMouseMove(e) {
    const sp = this._screenPos(e);
    this.mouse = sp;
    if (!this.drag) {
      // Idle hover: highlight pins, suggest cursors.
      const wp = this.toWorld(sp.x, sp.y);
      if (this.wiring) {
        this._hoverCandidate = this._nearestCompatiblePin(wp, this.wiring.from);
        this._hoverPin = null;
        this.canvas.style.cursor = this._hoverCandidate ? "copy" : "crosshair";
      } else {
        this._hoverPin = this._pinAt(wp);
        if (this._hoverPin) {
          this.canvas.style.cursor = "crosshair";
        } else {
          const over = this._compAt(wp);
          this.canvas.style.cursor =
            over && this.selection.has("c:" + over.id) ? "move" : "default";
        }
      }
      this.render(); // cheap hover feedback (pins/ghost)
      return;
    }
    this._hoverPin = null;
    const wp = this.toWorld(sp.x, sp.y);
    if (this.drag.mode === "wire") {
      this._hoverCandidate = this._nearestCompatiblePin(wp, this.drag.from);
    } else {
      this._hoverCandidate = null;
    }
    if (this.drag.mode === "pan") {
      this.camera.x =
        this.drag.startCamera.x - (sp.x - this.drag.startScreen.x) / this.camera.zoom;
      this.camera.y =
        this.drag.startCamera.y - (sp.y - this.drag.startScreen.y) / this.camera.zoom;
    } else if (this.drag.mode === "move") {
      if (!this.drag.armed) {
        const dist = Math.hypot(
          sp.x - this.drag.startScreen.x,
          sp.y - this.drag.startScreen.y
        );
        if (dist < DRAG_THRESHOLD) return; // still a possible click, not a drag
        this.drag.armed = true;
      }
      for (const comp of this.drag.comps) {
        const off = this.drag.offsets.get(comp.id);
        if (!off) continue;
        const nx = Math.round((wp.x - off.x) / GRID);
        const ny = Math.round((wp.y - off.y) / GRID);
        if (nx !== (comp.x ?? 0) || ny !== (comp.y ?? 0)) {
          comp.x = nx;
          comp.y = ny;
          this.drag.moved = true;
        }
      }
    }
    this.render();
  }

  _onMouseUp(e) {
    if (!this.drag) return;
    const drag = this.drag;
    this.drag = null;
    if (drag.mode === "move" && drag.moved) {
      if (this._preMove) this._pushSnapshot(this._preMove);
      this._preMove = null;
      this.onStateChange();
    } else if (drag.mode === "move" && drag.flip && !drag.armed) {
      const { comp, index } = drag.flip;
      this.onSwitch(comp.id, ((comp.value ?? 0) ^ (1 << (7 - index))) & 255);
    } else if (drag.mode === "wire") {
      const sp = this._screenPos(e);
      const wp = this.toWorld(sp.x, sp.y);
      const moved = Math.hypot(sp.x - drag.startScreen.x, sp.y - drag.startScreen.y);
      if (moved >= DRAG_THRESHOLD) {
        // Classic drag-release wiring; release anywhere near a compatible
        // pin connects (the magnet already locked the lead onto it). A
        // release that misses leaves the session armed so a following
        // click can finish it.
        const target = this._nearestCompatiblePin(wp, drag.from);
        if (target && this._addWire(drag.from, target)) {
          this.wiring = null;
          this._hoverCandidate = null;
          this.onStateChange();
        }
      } else if (drag.dismissOnClick) {
        // Plain click on empty canvas: dismiss the pending wire.
        this.wiring = null;
      }
      // A plain click on a pin leaves this.wiring armed: the pin now
      // highlights and the next compatible pin click completes the wire.
    } else if (drag.mode === "marquee") {
      const sp = this._screenPos(e);
      const moved = Math.hypot(
        sp.x - drag.startScreen.x,
        sp.y - drag.startScreen.y
      );
      if (moved < 4) {
        // Treated as a click on empty canvas: deselect (unless shift).
        if (!drag.additive) this._clearSelection();
      } else {
        this._commitMarquee(drag.startScreen, sp, drag.additive);
      }
    }
    this.render();
  }

  _commitMarquee(a, b, additive) {
    const wa = this.toWorld(a.x, a.y);
    const wb = this.toWorld(b.x, b.y);
    const minX = Math.min(wa.x, wb.x);
    const maxX = Math.max(wa.x, wb.x);
    const minY = Math.min(wa.y, wb.y);
    const maxY = Math.max(wa.y, wb.y);
    const inside = (p) => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
    const keys = additive ? new Set(this.selection) : new Set();
    for (const comp of this.circuit.components) {
      const r = this.compRect(comp);
      if (r.x < maxX && r.x + r.w > minX && r.y < maxY && r.y + r.h > minY) {
        keys.add("c:" + comp.id);
      }
    }
    this.circuit.wires.forEach((w, i) => {
      const p0 = this._wireEndpoint(w, "from");
      const p1 = this._wireEndpoint(w, "to");
      if (p0 && p1 && inside(p0) && inside(p1)) keys.add("w:" + i);
    });
    this.selection = keys;
    this._applySelection();
  }

  _addWire(fromPin, toPin) {
    let a = fromPin;
    let b = toPin;
    if (a.kind === "in" && b.kind === "out") [a, b] = [b, a];
    if (a.kind !== "out" || b.kind !== "in") return false; // need out -> in
    if (a.comp.id === b.comp.id) return false;
    const defs = this.circuit.subcircuits;
    const widthA = pinWidthFor(a.comp, a.pin, defs);
    const widthB = pinWidthFor(b.comp, b.pin, defs);
    if (widthA !== widthB) {
      this.onWidthMismatch?.(a, b, widthA, widthB);
      return false;
    }
    const dup = this.circuit.wires.some(
      (w) => w.to[0] === b.comp.id && w.to[1] === b.pin
    );
    if (dup) return false;
    this.snapshot();
    this.circuit.wires.push({
      from: [a.comp.id, a.pin],
      to: [b.comp.id, b.pin],
    });
    return true;
  }

  _onWheel(e) {
    e.preventDefault();
    const sp = this._screenPos(e);
    const before = this.toWorld(sp.x, sp.y);
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    this.camera.zoom = Math.min(3, Math.max(0.2, this.camera.zoom * factor));
    const after = this.toWorld(sp.x, sp.y);
    this.camera.x += before.x - after.x;
    this.camera.y += before.y - after.y;
    this.render();
  }

  _onKeyDown(e) {
    const tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      this.redo();
    } else if (e.key === " ") {
      // Hold Space: next drag pans instead of marquee-selecting.
      this._spaceDown = true;
      e.preventDefault();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      this.deleteSelected();
    } else if (e.key === "Escape") {
      if (this.placingType) this.setPlacing(null);
      this.wiring = null;
      this._clearSelection();
      this.render();
    }
  }

  // -- rendering -------------------------------------------------------------

  render() {
    const ctx = this.ctx;
    this._syncSurface();
    const dpr = this.dpr || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = this.canvas.width / dpr;
    const h = this.canvas.height / dpr;
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, w, h);
    this._drawGrid(w, h);
    this.circuit.wires.forEach((wire, i) => this._drawWire(wire, i));
    for (const comp of this.circuit.components) this._drawComponent(comp);
    if (this.wiring) this._drawWiringState();
    else if (this._hoverPin && !this.drag && !this.placingType) this._drawHoverPin();
    if (this.placingType) this._drawGhost();
    if (this.drag && this.drag.mode === "marquee") this._drawMarquee();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  _drawMarquee() {
    const ctx = this.ctx;
    const a = this.drag.startScreen;
    const b = this.mouse;
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    const w = Math.abs(b.x - a.x);
    const h = Math.abs(b.y - a.y);
    ctx.fillStyle = "rgba(66, 165, 245, 0.08)";
    ctx.fillRect(x, y, w, h);
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = COLORS.selected;
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
  }

  _drawGrid(w, h) {
    const ctx = this.ctx;
    const step = GRID * this.camera.zoom;
    if (step < 8) return;
    ctx.fillStyle = COLORS.grid;
    const ox = (-this.camera.x * this.camera.zoom) % step;
    const oy = (-this.camera.y * this.camera.zoom) % step;
    for (let x = ox; x < w; x += step) {
      for (let y = oy; y < h; y += step) {
        ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    }
  }

  _drawWire(wire, index) {
    const ctx = this.ctx;
    const p0 = this._wireEndpoint(wire, "from");
    const p1 = this._wireEndpoint(wire, "to");
    if (!p0 || !p1) return;
    const s0 = this.toScreen(p0);
    const s1 = this.toScreen(p1);
    const value = this.signalFor(wire.from[0], wire.from[1]);
    const srcComp = this.circuit.components.find((c) => c.id === wire.from[0]);
    const isBus = srcComp ? busPinsFor(srcComp, this.circuit.subcircuits).has(wire.from[1]) : false;
    const selected = this._isWireSelected(index);
    ctx.beginPath();
    const dx = Math.max(
      40 * this.camera.zoom,
      Math.abs(s1.x - s0.x) / 2
    );
    ctx.moveTo(s0.x, s0.y);
    ctx.bezierCurveTo(s0.x + dx, s0.y, s1.x - dx, s1.y, s1.x, s1.y);
    ctx.lineWidth = selected ? 3 : isBus ? 3 : 2;
    ctx.strokeStyle = selected
      ? COLORS.selected
      : isBus
        ? typeof value === "number" && value > 0
          ? COLORS.busOn
          : COLORS.wireOff
        : value === true
          ? COLORS.wireOn
          : COLORS.wireOff;
    ctx.stroke();
  }

  _drawWiringState() {
    const ctx = this.ctx;
    const from = this.wiring.from;
    const comp = this.circuit.components.find((c) => c.id === from.comp.id);
    if (!comp) {
      this.wiring = null;
      return;
    }
    const pos = this.pinWorldPos(comp, from.kind, from.pin);
    const s0 = this.toScreen(pos);
    // Magnetic endpoint: lock the rubber line onto the candidate pin.
    const cand = this._hoverCandidate;
    const s1 = cand ? this.toScreen(cand.pos) : this.mouse;
    // Ring every pin that can accept this wire. Drawn radius == capture
    // radius (_captureRadiusWorld): you must be inside the circle to connect.
    for (const p of this._allPins()) {
      if (!this._wireCompatible(from, p)) continue;
      const ps = this.toScreen(p.pos);
      const r = this._captureRadiusWorld(p) * this.camera.zoom;
      const hovered =
        this._hoverCandidate &&
        this._hoverCandidate.comp.id === p.comp.id &&
        this._hoverCandidate.kind === p.kind &&
        this._hoverCandidate.pin === p.pin;
      ctx.beginPath();
      ctx.arc(ps.x, ps.y, r, 0, Math.PI * 2);
      if (hovered) {
        ctx.fillStyle = "rgba(66, 165, 245, 0.35)";
        ctx.fill();
      }
      ctx.lineWidth = hovered ? 2.5 : 1.5;
      ctx.strokeStyle = COLORS.selected;
      ctx.stroke();
    }
    // Rubber line + armed source marker.
    ctx.beginPath();
    ctx.moveTo(s0.x, s0.y);
    ctx.lineTo(s1.x, s1.y);
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = COLORS.selected;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(s0.x, s0.y, this._captureRadiusWorld(from) * this.camera.zoom, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(66, 165, 245, 0.3)";
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = COLORS.selected;
    ctx.stroke();
  }

  _drawHoverPin() {
    const ctx = this.ctx;
    const p = this._pinAt(this.toWorld(this.mouse.x, this.mouse.y));
    if (!p) return;
    const ps = this.toScreen(p.pos);
    ctx.beginPath();
    ctx.arc(ps.x, ps.y, this._captureRadiusWorld(p) * this.camera.zoom, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(66, 165, 245, 0.18)";
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = COLORS.selected;
    ctx.stroke();
  }

  _drawComponent(comp) {
    const ctx = this.ctx;
    const r = this.compRect(comp);
    const s = this.toScreen({ x: r.x, y: r.y });
    const sw = r.w * this.camera.zoom;
    const sh = r.h * this.camera.zoom;
    const selected = this._isCompSelected(comp);

    // Body (distinctive-shape gates skip the rectangle).
    const shapeGate = this.gateStyle === "shapes" && GATE_SHAPES.has(comp.type);
    if (shapeGate) {
      this._drawGateShape(comp, s, sw, sh, selected);
    } else {
      ctx.beginPath();
      ctx.roundRect(s.x, s.y, sw, sh, 6);
      ctx.fillStyle = comp.type === "sub" ? "#222a36" : COLORS.body;
      ctx.fill();
      ctx.lineWidth = selected ? 2 : 1;
      // A blue outline sets the auto-decoding display apart at any zoom.
      const idle = comp.type === HEX_DISPLAY ? COLORS.busOn : COLORS.border;
      ctx.strokeStyle = selected ? COLORS.selected : idle;
      ctx.stroke();
    }
    if (selected) {
      // Glow halo: this component is the movable selection.
      ctx.save();
      ctx.shadowColor = "rgba(66, 165, 245, 0.9)";
      ctx.shadowBlur = 14;
      ctx.strokeStyle = COLORS.selected;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(s.x - 5, s.y - 5, sw + 10, sh + 10, 10);
      ctx.stroke();
      ctx.restore();
    }

    // Label
    if (this.camera.zoom > 0.45) {
      ctx.fillStyle = COLORS.text;
      ctx.font = `${Math.max(10, 12 * this.camera.zoom)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const label = comp.label || comp.type;
      if (shapeGate) {
        if (comp.label && comp.label !== comp.id) {
          ctx.fillStyle = COLORS.dim;
          ctx.font = `${Math.max(8, 9 * this.camera.zoom)}px system-ui, sans-serif`;
          ctx.fillText(comp.label, s.x + sw / 2, s.y - 6 * this.camera.zoom);
        }
      } else if (comp.type === "sub") {
        ctx.fillText(comp.label || comp.def, s.x + sw / 2, s.y + sh / 2);
        if (comp.label && this.camera.zoom > 0.6) {
          ctx.fillStyle = COLORS.dim;
          ctx.font = `${Math.max(8, 9 * this.camera.zoom)}px system-ui, sans-serif`;
          ctx.textAlign = "left";
          ctx.fillText(`[${comp.def}]`, s.x + 4, s.y + 9 * this.camera.zoom);
        }
      } else if (["input", "output", "constant"].includes(comp.type)) {
        const width = comp.width ?? 1;
        let display;
        if (comp.type === "output") {
          // The signal snapshot only carries output pins; follow the driving wire.
          const sig = this.pinDisplayValue(comp, "in", "in");
          display =
            sig === null || sig === undefined
              ? 0
              : typeof sig === "number"
                ? sig
                : sig
                  ? 1
                  : 0;
        } else {
          display = comp.value ?? 0;
        }
        const shown = width > 1 ? `${display} (0x${Number(display).toString(16)})` : display ? "1" : "0";
        ctx.fillText(`${label} = ${shown}`, s.x + sw / 2, s.y + sh / 2);
      } else if (isBank(comp.type)) {
        // Above the box, with the value the eight bits add up to.
        const value = this._bankValue(comp);
        const hex = value.toString(16).toUpperCase().padStart(2, "0");
        ctx.fillText(`${comp.label || comp.id} = ${value} (0x${hex})`, s.x + sw / 2, s.y - 7 * this.camera.zoom);
      } else if (isDisplay(comp.type)) {
        // Above the box: the digit fills the body.
        if (comp.label) {
          ctx.fillText(comp.label, s.x + sw / 2, s.y - 7 * this.camera.zoom);
        }
      } else if (comp.type === "clock") {
        ctx.fillText(label, s.x + sw / 2, s.y + sh * 0.3);
        this._drawClockIcon(s.x, s.y + sh * 0.45, sw, sh * 0.4);
      } else {
        const gateBox = this.gateStyle === "boxes" && GATE_SHAPES.has(comp.type);
        let text = comp.label || FALLBACK_LABEL[comp.type] || comp.type;
        if (gateBox) {
          // ANSI/IEEE box style: qualification label inside, name above.
          text = ANSI_BOX_LABEL[comp.type];
          if (comp.label && comp.label !== comp.id) {
            ctx.fillStyle = COLORS.dim;
            ctx.font = `${Math.max(8, 9 * this.camera.zoom)}px system-ui, sans-serif`;
            ctx.fillText(comp.label, s.x + sw / 2, s.y - 6 * this.camera.zoom);
            ctx.fillStyle = COLORS.text;
            ctx.font = `${Math.max(10, 12 * this.camera.zoom)}px system-ui, sans-serif`;
          }
        } else if (!comp.label && ANSI_BOX_LABEL[comp.type]) {
          text = ANSI_BOX_LABEL[comp.type];
        }
        ctx.fillText(text, s.x + sw / 2, s.y + sh / 2);
        if (this.gateStyle === "boxes" && BUBBLED.has(comp.type)) {
          const br = Math.max(3, Math.min(sw, sh) * 0.13);
          ctx.beginPath();
          ctx.arc(s.x + sw - br, s.y + sh / 2, br, 0, Math.PI * 2);
          ctx.fillStyle = COLORS.bg;
          ctx.fill();
          ctx.lineWidth = 1;
          ctx.strokeStyle = selected ? COLORS.selected : COLORS.border;
          ctx.stroke();
        }
      }
      // Bit-width badge for parameterized bus components.
      if (comp.bits && this.camera.zoom > 0.6) {
        ctx.fillStyle = COLORS.busOn;
        ctx.font = `${Math.max(8, 9 * this.camera.zoom)}px system-ui, sans-serif`;
        ctx.textAlign = "right";
        ctx.fillText(`${comp.bits}b`, s.x + sw - 4, s.y + 9 * this.camera.zoom);
      }
      // Delay badge: the component's output lags this many steps when the
      // toolbar Delays toggle is on (dim, because it is a setting, not a state).
      if (comp.delay > 0 && this.camera.zoom > 0.6) {
        ctx.fillStyle = COLORS.dim;
        ctx.font = `${Math.max(8, 9 * this.camera.zoom)}px system-ui, sans-serif`;
        ctx.textAlign = "right";
        ctx.fillText(`t+${comp.delay}`, s.x + sw - 4, s.y + sh - 5 * this.camera.zoom);
      }
    }

    // Drawn at every zoom level: the digit is the point of the part.
    if (isDisplay(comp.type)) this._drawSegments(comp, s, sw, sh);
    if (comp.type === "switch_8") this._drawSwitches(comp);
    if (comp.type === "led_8") this._drawLeds(comp, s, sw, sh);

    // Pins
    this._drawPins(comp, s, sw, sh);
  }

  _drawSegments(comp, s, sw, sh) {
    const ctx = this.ctx;
    const unit = Math.min((sh * 0.7) / SEGMENT_BOX.h, (sw * 0.55) / SEGMENT_BOX.w);
    // Right of centre, clear of the pin names on the left edge.
    const x = s.x + sw * 0.62 - (SEGMENT_BOX.w * unit) / 2;
    // The strip below the digit holds the tag saying which part this is.
    const y = s.y + (sh * 0.86 - SEGMENT_BOX.h * unit) / 2;
    const on = (name) => this.pinDisplayValue(comp, "in", name) === true;
    let lit = on;
    if (comp.type === HEX_DISPLAY) {
      // Unwired reads as zero, as it does in the engine.
      const value = Number(this.pinDisplayValue(comp, "in", "in") ?? 0);
      lit = (name) => HEX_SEGMENTS[value & 15].includes(name);
    }
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineWidth = unit * 1.3;
    for (const name of SEGMENT_NAMES) {
      const [x1, y1, x2, y2] = SEGMENT_LINES[name];
      ctx.beginPath();
      ctx.moveTo(x + x1 * unit, y + y1 * unit);
      ctx.lineTo(x + x2 * unit, y + y2 * unit);
      ctx.strokeStyle = lit(name) ? SEGMENT_ON : SEGMENT_OFF;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x + DP_DOT.x * unit, y + DP_DOT.y * unit, DP_DOT.r * unit, 0, Math.PI * 2);
    ctx.fillStyle = on("dp") ? SEGMENT_ON : SEGMENT_OFF;
    ctx.fill();
    if (this.camera.zoom > 0.6) {
      ctx.fillStyle = comp.type === HEX_DISPLAY ? COLORS.busOn : COLORS.dim;
      ctx.font = `${Math.max(7, 8 * this.camera.zoom)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(DISPLAY_TAG[comp.type], s.x + sw * 0.6, s.y + sh - 8 * this.camera.zoom);
    }
    ctx.restore();
  }

  _bankValue(comp) {
    if (comp.type === "switch_8") return (comp.value ?? 0) & 255;
    return BANK_PINS.reduce(
      (n, pin) => n * 2 + (this.pinDisplayValue(comp, "in", pin) === true ? 1 : 0),
      0
    );
  }

  _drawSwitches(comp) {
    const ctx = this.ctx;
    const value = this._bankValue(comp);
    const zoom = this.camera.zoom;
    BANK_PINS.forEach((_, i) => {
      const box = this.switchRect(comp, i);
      const s = this.toScreen(box);
      const w = box.w * zoom;
      const h = box.h * zoom;
      const on = Boolean(value & (1 << (7 - i)));
      ctx.beginPath();
      ctx.roundRect(s.x, s.y, w, h, h / 2);
      ctx.fillStyle = on ? COLORS.high : COLORS.low;
      ctx.fill();
      // Knob to the right (toward the pin) means on.
      ctx.beginPath();
      ctx.arc(on ? s.x + w - h / 2 : s.x + h / 2, s.y + h / 2, h * 0.38, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.text;
      ctx.fill();
    });
  }

  _drawLeds(comp, s, sw, sh) {
    const ctx = this.ctx;
    BANK_PINS.forEach((pin, i) => {
      const y = s.y + (sh * (i + 1)) / (BANK_PINS.length + 1);
      ctx.beginPath();
      ctx.arc(s.x + sw * 0.6, y, 7 * this.camera.zoom, 0, Math.PI * 2);
      ctx.fillStyle =
        this.pinDisplayValue(comp, "in", pin) === true ? SEGMENT_ON : SEGMENT_OFF;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = COLORS.border;
      ctx.stroke();
    });
  }

  _drawClockIcon(x, y, w, h) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.strokeStyle = COLORS.dim;
    ctx.lineWidth = 1.5;
    const midY = y + h / 2;
    ctx.moveTo(x + w * 0.25, midY + h * 0.3);
    ctx.lineTo(x + w * 0.25, midY - h * 0.3);
    ctx.lineTo(x + w * 0.5, midY - h * 0.3);
    ctx.lineTo(x + w * 0.5, midY + h * 0.3);
    ctx.lineTo(x + w * 0.75, midY + h * 0.3);
    ctx.lineTo(x + w * 0.75, midY - h * 0.3);
    ctx.stroke();
  }

  // Shared geometry for distinctive-shape gates (draw + pin placement use
  // the same parameters so pins land on the traced curves).
  _gateGeom(type, x, y, w, h) {
    const br = Math.max(2.5, Math.min(w, h) * 0.13); // bubble radius
    const bubbled = BUBBLED.has(type);
    const bw = w - (bubbled ? br * 2 + 2 : 0); // body right edge
    const isXor = type === "xor" || type === "xnor";
    const sx = x + (isXor ? br * 1.4 : 0); // OR body back start
    const tipX = x + bw;
    return { br, bw, sx, tipX, span: tipX - sx, isXor };
  }

  // Trace the distinctive-shape body outline of a scalar gate
  // (ANSI/IEEE Std 91 symbols). The XOR back arc and bubble are separate.
  _traceGate(type, x, y, w, h, ctx) {
    const mid = y + h / 2;
    const base = GATE_BASE[type] || type;
    const g = this._gateGeom(type, x, y, w, h);
    if (base === "and") {
      const bx = x + Math.max(g.bw - h / 2, h * 0.15);
      ctx.moveTo(x, y);
      ctx.lineTo(bx, y);
      ctx.arc(bx, mid, h / 2, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(x, y + h);
      ctx.closePath();
    } else if (base === "or") {
      const { sx, tipX, span } = g;
      ctx.moveTo(sx, y);
      ctx.quadraticCurveTo(sx + span * 0.55, y, tipX, mid);
      ctx.quadraticCurveTo(sx + span * 0.55, y + h, sx, y + h);
      ctx.quadraticCurveTo(sx + span * 0.22, mid, sx, y);
      ctx.closePath();
    } else {
      // buff / not: amplifier triangle.
      ctx.moveTo(x, y + h * 0.1);
      ctx.lineTo(x + g.bw, mid);
      ctx.lineTo(x, y + h * 0.9);
      ctx.closePath();
    }
  }

  // The second, outer back arc of the XOR/XNOR symbol.
  _traceXorBack(x, y, h, span, ctx) {
    const mid = y + h / 2;
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + span * 0.22, mid, x, y + h);
  }

  _drawGateShape(comp, s, sw, sh, selected) {
    const ctx = this.ctx;
    const g = this._gateGeom(comp.type, s.x, s.y, sw, sh);
    ctx.beginPath();
    this._traceGate(comp.type, s.x, s.y, sw, sh, ctx);
    ctx.fillStyle = COLORS.body;
    ctx.fill();
    ctx.lineWidth = selected ? 2 : 1.5;
    ctx.strokeStyle = selected ? COLORS.selected : COLORS.border;
    ctx.stroke();
    if (g.isXor) {
      // Stroke separately so the open subpath does not get filled.
      ctx.beginPath();
      this._traceXorBack(s.x, s.y, sh, g.span, ctx);
      ctx.stroke();
    }
    if (BUBBLED.has(comp.type)) {
      // Center the bubble on the body tip so it stays clear of the output
      // pin dot at the right edge (otherwise the pin dot covers it and NOT
      // looks identical to BUFF).
      ctx.beginPath();
      ctx.arc(s.x + g.bw, s.y + sh / 2, g.br, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.body;
      ctx.fill();
      ctx.stroke();
    }
  }

  // Value at a pin for display: output pins come from the signal snapshot;
  // input pins fall back to the value on the wire driving them.
  pinDisplayValue(comp, kind, pin) {
    if (comp.type === "sub") {
      // Flattened boundary components keep the id "<instance>/<port>".
      const key = `${comp.id}/${pin}.out`;
      if (key in this.signals) return this.signals[key];
    }
    const direct = this.signalFor(comp.id, pin);
    if (direct !== null && direct !== undefined) return direct;
    if (kind === "in") {
      const wire = this.circuit.wires.find(
        (w) => w.to[0] === comp.id && w.to[1] === pin
      );
      if (wire) return this.signalFor(wire.from[0], wire.from[1]);
    }
    return null;
  }

  _drawPins(comp, s, sw, sh) {
    const ctx = this.ctx;
    const defs = pinsFor(comp, this.circuit.subcircuits);
    const busPins = busPinsFor(comp, this.circuit.subcircuits);
    const zoom = this.camera.zoom;
    const r = PIN_HIT * 0.75;
    const drawPin = (kind, pin, index, count) => {
      const pos = this.pinWorldPos(comp, kind, pin);
      const sp = this.toScreen(pos);
      const value = this.pinDisplayValue(comp, kind, pin);
      const isBus = busPins.has(pin);
      // Smaller pin dots on gates so complement bubbles stay the dominant
      // round shape at the output.
      const radius = Math.max(2.5, (GATE_SHAPES.has(comp.type) ? PIN_HIT * 0.55 : r) * zoom);
      ctx.lineWidth = 1;
      ctx.strokeStyle = isBus ? COLORS.busOn : COLORS.border;
      if (isBus) {
        // Square marker for multi-bit pins.
        ctx.fillStyle =
          typeof value === "number" && value > 0 ? COLORS.busOn : COLORS.bg;
        ctx.fillRect(sp.x - radius, sp.y - radius, radius * 2, radius * 2);
        ctx.strokeRect(sp.x - radius, sp.y - radius, radius * 2, radius * 2);
      } else {
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, radius, 0, Math.PI * 2);
        ctx.fillStyle =
          value === true ? COLORS.high : value === false ? COLORS.low : COLORS.bg;
        ctx.fill();
        ctx.stroke();
      }
      if (kind === "in" && comp.type.endsWith("_ff") && pin === "C") {
        // IEEE edge-trigger triangle at the clock pin.
        const tw = 4 * zoom;
        ctx.beginPath();
        ctx.strokeStyle = COLORS.dim;
        ctx.moveTo(sp.x - radius - tw * 1.7, sp.y - tw);
        ctx.lineTo(sp.x - radius - tw * 0.4, sp.y);
        ctx.lineTo(sp.x - radius - tw * 1.7, sp.y + tw);
        ctx.stroke();
      }
      if (zoom > 0.55 && !(kind === "out" && GATE_SHAPES.has(comp.type))) {
        ctx.fillStyle = COLORS.dim;
        ctx.font = `${Math.max(8, 9 * zoom)}px system-ui, sans-serif`;
        ctx.textBaseline = "middle";
        if (kind === "in") {
          ctx.textAlign = "left";
          ctx.fillText(pin, sp.x + 6 * zoom, sp.y);
        } else {
          ctx.textAlign = "right";
          ctx.fillText(pin, sp.x - 6 * zoom, sp.y);
        }
      }
    };
    const singlePinIO =
      ["input", "output", "constant", "clock"].includes(comp.type);
    defs.in.forEach((pin, i) => {
      if (!singlePinIO || defs.in.length > 1) drawPin("in", pin, i, defs.in.length);
      else this.drawPinSilent(comp, "in", pin);
    });
    defs.out.forEach((pin, i) => {
      if (!singlePinIO || defs.out.length > 1) drawPin("out", pin, i, defs.out.length);
      else this.drawPinSilent(comp, "out", pin);
    });
  }

  // Draw a lone pin without its name label (input/constant/output/clock boxes
  // already show their value or label where the name would collide).
  drawPinSilent(comp, kind, pin) {
    const ctx = this.ctx;
    const pos = this.pinWorldPos(comp, kind, pin);
    const sp = this.toScreen(pos);
    const value = this.pinDisplayValue(comp, kind, pin);
    const isBus = busPinsFor(comp, this.circuit.subcircuits).has(pin);
    const radius = Math.max(3, PIN_HIT * 0.75 * 0.75 * this.camera.zoom);
    ctx.lineWidth = 1;
    ctx.strokeStyle = isBus ? COLORS.busOn : COLORS.border;
    if (isBus) {
      ctx.fillStyle =
        typeof value === "number" && value > 0 ? COLORS.busOn : COLORS.bg;
      ctx.fillRect(sp.x - radius, sp.y - radius, radius * 2, radius * 2);
      ctx.strokeRect(sp.x - radius, sp.y - radius, radius * 2, radius * 2);
    } else {
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, radius, 0, Math.PI * 2);
      ctx.fillStyle =
        value === true ? COLORS.high : value === false ? COLORS.low : COLORS.bg;
      ctx.fill();
      ctx.stroke();
    }
  }

  _drawGhost() {
    const ctx = this.ctx;
    const wp = this.toWorld(this.mouse.x, this.mouse.y);
    const [w, h] = this._size({ type: this.placingType, def: this.placingDef });
    const x = Math.round(wp.x / GRID - w / 2) * GRID;
    const y = Math.round(wp.y / GRID - h / 2) * GRID;
    const s = this.toScreen({ x, y });
    ctx.beginPath();
    ctx.roundRect(s.x, s.y, w * GRID * this.camera.zoom, h * GRID * this.camera.zoom, 6);
    ctx.fillStyle = "rgba(66, 165, 245, 0.15)";
    ctx.fill();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = COLORS.selected;
    ctx.stroke();
    ctx.setLineDash([]);
  }
}