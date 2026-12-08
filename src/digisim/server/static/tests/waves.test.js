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
