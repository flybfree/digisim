import { test } from "node:test";
import assert from "node:assert/strict";
import { installGlobals, makeElement } from "./dom-stub.js";
import { WaveformView } from "../waves.js";

installGlobals();

test("WaveformView.setData builds lanes, tracks visibility, toggles placeholder", () => {
  const container = makeElement("div");
  const wv = new WaveformView(container);

  wv.setData(["a", "b"], [[0, { a: 0, b: 1 }], [1, { a: 1, b: 0 }]]);
  assert.deepEqual([...wv.visible].sort(), ["a", "b"]);
  assert.equal(wv.legend._children.length, 2);
  assert.equal(wv.canvas.style.display, "block");
  assert.equal(wv.placeholder.style.display, "none");

  // Narrowing the signals keeps only the surviving ones visible.
  wv.setData(["a"], [[0, { a: 0 }], [1, { a: 1 }]]);
  assert.deepEqual([...wv.visible], ["a"]);

  // Empty data restores the placeholder and hides the canvas.
  wv.setData([], []);
  assert.equal(wv.placeholder.style.display, "");
  assert.equal(wv.canvas.style.display, "none");
});

// -- row height / fitting all traces -------------------------------------------

const many = (n) => Array.from({ length: n }, (_, i) => `s${i}`);
const samplesFor = (names, steps = 4) =>
  Array.from({ length: steps }, (_, t) => [
    t,
    Object.fromEntries(names.map((name, i) => [name, (t + i) % 2])),
  ]);

// The scrolling #waveform-section that #waveform sits inside. A browser computes
// scrollHeight from the content; the stub cannot, so derive it the same way:
// the tabs row and legend above the canvas, plus the canvas at its row height.
function mount(wv, { viewport = 860, legendH = 40, headH = 30 } = {}) {
  const scroller = makeElement("div");
  scroller.clientHeight = viewport;
  scroller.scrollTop = 0;
  const canvasH = () => parseFloat(wv.canvas.style.height) || 0;
  Object.defineProperty(scroller, "scrollHeight", {
    get: () => Math.round(headH + legendH + canvasH() + 8),
  });
  scroller.getBoundingClientRect = () => ({
    left: 0, top: 0, right: 800, bottom: viewport, width: 800, height: viewport, x: 0, y: 0,
  });
  wv.scroller = scroller;
  wv.legend.getBoundingClientRect = () => ({
    left: 0, top: 0, right: 800, bottom: legendH, width: 800, height: legendH, x: 0, y: 0,
  });
  // The canvas sits below the tabs row and the legend, which is what the fit
  // has to leave room for.
  const top = () => headH + legendH - scroller.scrollTop;
  wv.canvas.getBoundingClientRect = () => {
    const h = canvasH();
    return { left: 0, top: top(), right: 800, bottom: top() + h, width: 800, height: h, x: 0, y: top() };
  };
  return scroller;
}

test("clampLaneHeight bounds junk instead of trusting the caller", async () => {
  const { clampLaneHeight, LANE_H_MIN, LANE_H_MAX } = await import("../waves.js");
  assert.equal(clampLaneHeight(10), 10);
  assert.equal(clampLaneHeight(1), LANE_H_MIN, "too small -> min");
  assert.equal(clampLaneHeight(9999), LANE_H_MAX, "too big -> max");
  assert.equal(clampLaneHeight(9.6), 10, "rounded");
  for (const junk of [undefined, null, NaN, "tall", {}]) {
    assert.equal(clampLaneHeight(junk), 26, `${String(junk)} -> default`);
  }
});

test("fitRows compresses so every trace fits the panel without scrolling", () => {
  const wv = new WaveformView(makeElement("div"));
  const names = many(80);
  wv.setData(names, samplesFor(names));
  mount(wv, { viewport: 860, legendH: 40 });

  // 80 signals at the default 26px would be 2108px of canvas in an 860px panel.
  assert.equal(wv.canvas.style.height, "2108px");

  wv.fitRows();
  // available = 860 - 40 (legend) - 20 (axis) - 12 (padding) = 788 -> 9px a row.
  assert.equal(wv.laneH, 9);
  assert.equal(wv.fitted, true);
  assert.equal(wv.canvas.style.height, `${80 * 9 + 28}px`, "all 80 lanes now fit");
  assert.ok(80 * wv.laneH + 28 <= 860 - 40, "and nothing overflows the panel");
});

test("fitted rows re-solve when signals are hidden or shown", () => {
  const wv = new WaveformView(makeElement("div"));
  const names = many(80);
  wv.setData(names, samplesFor(names));
  mount(wv, { viewport: 860, legendH: 40 });
  wv.fitRows();
  assert.equal(wv.laneH, 9);

  wv.visible = new Set(names.slice(0, 8));
  wv.render();
  assert.equal(wv.laneH, 48, "fewer traces -> taller rows, capped at the max");

  wv.visible = new Set(names);
  wv.render();
  assert.equal(wv.laneH, 9, "and back again on the next render");
});

test("setLaneHeight clamps and reports to the persistence hook", () => {
  const wv = new WaveformView(makeElement("div"));
  wv.setData(["a", "b"], [[0, { a: 0, b: 1 }], [1, { a: 1, b: 0 }]]);
  const seen = [];
  wv.onLaneH = (laneH, fitted) => seen.push([laneH, fitted]);

  wv.setLaneHeight(500);
  assert.equal(wv.laneH, 48);
  wv.setLaneHeight(1);
  assert.equal(wv.laneH, 4);
  wv.resetRows();
  assert.equal(wv.laneH, 26);
  assert.equal(wv.fitted, false);
  assert.deepEqual(seen, [[48, false], [4, false], [26, false]]);
});

test("the name gutter makes way for the plot when rows are too small to label", () => {
  const wv = new WaveformView(makeElement("div"));
  wv.setData(["a", "b"], [[0, { a: 0, b: 1 }], [1, { a: 1, b: 0 }]]);
  wv.setLaneHeight(26);
  assert.equal(wv._gutter(), 120, "names get their column");
  wv.setLaneHeight(6);
  assert.equal(wv._gutter(), 10, "unreadable names do not steal 120px");
});

test("_laneAt maps a pointer position to a trace and a sample time", () => {
  const wv = new WaveformView(makeElement("div"));
  wv.setData(["a", "b", "c"], [
    [0, { a: 0, b: 1, c: 0 }],
    [1, { a: 1, b: 1, c: 0 }],
    [2, { a: 0, b: 0, c: 1 }],
  ]);
  wv.setLaneHeight(4); // dense: names hidden, so hover is how you identify a trace
  const gutter = wv._gutter();
  wv.scale = 40;
  wv.offset = 0;

  assert.equal(wv._laneAt(gutter + 10, 4).signal, "a");
  assert.equal(wv._laneAt(gutter + 10, 4 + 5).signal, "b");
  assert.equal(wv._laneAt(gutter + 10, 4 + 9).signal, "c");
  assert.equal(wv._laneAt(gutter + 10, 4 + 5).t, 0);
  assert.equal(wv._laneAt(gutter + 45, 4 + 5).t, 1, "one step is one scale-width");
  assert.equal(wv._laneAt(gutter + 9999, 4 + 5).t, 2, "clamped to the last sample");
  assert.equal(wv._laneAt(gutter, 9999), null, "below the last lane there is no trace");
});

test("render survives a hover, including on a bus signal", () => {
  const wv = new WaveformView(makeElement("div"));
  wv.setData(["a", "bus"], [
    [0, { a: 0, bus: 0 }],
    [1, { a: 1, bus: 12 }],
  ]);
  mount(wv, {});
  wv.setLaneHeight(6);
  wv._hover = { signal: "bus", lane: 1, t: 1 };
  wv.render(); // must not throw: bus lanes and the hover badge draw differently
  assert.ok(wv.canvas._ctx.calls.length > 0);
});

test("fitRows asks for a taller panel once rows hit the legible floor", () => {
  const wv = new WaveformView(makeElement("div"));
  const names = many(80);
  wv.setData(names, samplesFor(names));
  mount(wv, { viewport: 214, legendH: 51 }); // only 131px for the plot: 1px a row
  const asks = [];
  wv.onNeedHeight = (px, count) => asks.push([px, count]);

  wv.fitRows();
  assert.equal(wv.laneH, 4, "clamped to the floor rather than unreadable");
  // The panel must grow by exactly what hangs below the fold:
  // 30 (tabs) + 51 (legend) + 80*4 + 28 (canvas) + 8 - 214 viewport.
  assert.deepEqual(asks, [[30 + 51 + 80 * 4 + 28 + 8 - 214, 80]]);
});

test("fitRows stays quiet when the traces already fit", () => {
  const wv = new WaveformView(makeElement("div"));
  const names = many(8);
  wv.setData(names, samplesFor(names));
  mount(wv, { viewport: 860, legendH: 51 });
  const asks = [];
  wv.onNeedHeight = (px, count) => asks.push([px, count]);
  wv.fitRows();
  assert.deepEqual(asks, []);
  assert.ok(wv.laneH > 4, "rows got a comfortable height instead");
});

test("a fitted panel that overhangs by a little asks for exactly that much", () => {
  const wv = new WaveformView(makeElement("div"));
  const names = many(20);
  wv.setData(names, samplesFor(names));
  const scroller = mount(wv, { viewport: 200, legendH: 40 });
  const asks = [];
  wv.onNeedHeight = (deficit, count) => asks.push([deficit, count]);
  wv.fitRows();
  // Rows are at the floor, and 20 traces at 4px still need 108px of plot; the
  // ask is the measured overflow, not a guess about chrome.
  const expected = Math.max(0, 30 + 40 + (20 * wv.laneH + 28) + 8 - 200);
  assert.equal(asks.length, expected > 0 ? 1 : 0);
  if (expected > 0) assert.deepEqual(asks[0], [expected, 20]);
});
