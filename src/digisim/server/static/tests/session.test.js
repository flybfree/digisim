import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseSession,
  serializeSession,
  SESSION_VERSION,
  SESSION_KEY,
  PANEL_VERSION,
  PANEL_KEY,
  PANEL_MIN_HEIGHT,
  PANEL_DEFAULT_HEIGHT,
  parsePanel,
  serializePanel,
  clampPanelHeight,
  expandedPanelHeight,
  panelLimits,
  EXAMPLES_KEY,
  EXAMPLES_VERSION,
  parseExamples,
  serializeExamples,
} from "../session.js";

const circuit = {
  name: "x",
  components: [{ id: "a", type: "and", x: 0, y: 0 }],
  wires: [],
};

test("session constants", () => {
  assert.equal(SESSION_KEY, "digisim-session");
  assert.equal(SESSION_VERSION, 1);
});

test("parseSession rejects empty, garbage, and wrong-shape entries", () => {
  assert.equal(parseSession(null), null);
  assert.equal(parseSession(""), null);
  assert.equal(parseSession("{ not json"), null);
  assert.equal(parseSession(JSON.stringify({ v: 99, circuit })), null); // wrong version
  assert.equal(parseSession(JSON.stringify({ v: SESSION_VERSION })), null); // no circuit
  assert.equal(
    parseSession(JSON.stringify({ v: SESSION_VERSION, circuit: { name: "x", foo: 1 }, defStack: [] })),
    null
  ); // circuit missing components/wires
  assert.equal(
    parseSession(JSON.stringify({ v: SESSION_VERSION, savedAt: 1, circuit })),
    null
  ); // defStack missing
});

test("serializeSession -> parseSession round-trips", () => {
  const raw = serializeSession(circuit, ["outer", "inner"]);
  const back = parseSession(raw);
  assert.ok(back);
  assert.equal(back.v, SESSION_VERSION);
  assert.equal(typeof back.savedAt, "number");
  assert.deepEqual(back.circuit, circuit);
  assert.deepEqual(back.defStack, ["outer", "inner"]);
});

test("serializeSession tolerates a missing defStack", () => {
  const back = parseSession(serializeSession(circuit));
  assert.deepEqual(back.defStack, []);
});

// -- bottom panel preferences --------------------------------------------------

test("panelLimits scale with the viewport but never invert", () => {
  assert.deepEqual(panelLimits(1000), { min: PANEL_MIN_HEIGHT, max: 720 });
  // A window shorter than the minimum still gives a usable, non-inverted range.
  const tiny = panelLimits(100);
  assert.equal(tiny.min, PANEL_MIN_HEIGHT);
  assert.ok(tiny.max >= tiny.min);
  assert.deepEqual(panelLimits(undefined), panelLimits(800), "missing viewport falls back");
});

test("clampPanelHeight keeps the panel between the limits", () => {
  assert.equal(clampPanelHeight(400, 1000), 400);
  assert.equal(clampPanelHeight(10, 1000), PANEL_MIN_HEIGHT, "too small -> min");
  assert.equal(clampPanelHeight(99999, 1000), 720, "too big -> max");
  assert.equal(clampPanelHeight(400.6, 1000), 401, "rounded");
});

test("clampPanelHeight ignores junk rather than trusting the caller", () => {
  for (const junk of [undefined, null, NaN, "tall", {}, []]) {
    assert.equal(clampPanelHeight(junk, 1000), PANEL_DEFAULT_HEIGHT, String(junk));
  }
});

test("expandedPanelHeight is the ceiling for the current window", () => {
  assert.equal(expandedPanelHeight(1000), panelLimits(1000).max);
});

test("serializePanel -> parsePanel round-trips", () => {
  const saved = serializePanel({ height: 400, expanded: true });
  assert.deepEqual(parsePanel(saved), {
    v: PANEL_VERSION, height: 400, expanded: true, collapsed: false,
  });
  assert.equal(parsePanel(serializePanel({ height: 200, collapsed: true })).collapsed, true);
  // Saved before panels could be hidden: keep the height, show the panel.
  const older = JSON.stringify({ v: PANEL_VERSION, height: 300, expanded: false });
  assert.equal(parsePanel(older).collapsed, false);
  assert.deepEqual(parsePanel(serializePanel({ height: 200 })), {
    v: PANEL_VERSION, height: 200, expanded: false, collapsed: false,
  });
});

test("parsePanel rejects anything the UI should not trust", () => {
  const bad = [
    null,
    "",
    "not json",
    "[]",
    "null",
    JSON.stringify({ v: 99, height: 300, expanded: false }), // wrong version
    JSON.stringify({ height: 300, expanded: false }), // no version
    JSON.stringify({ v: PANEL_VERSION, height: "300", expanded: false }), // junk height
    JSON.stringify({ v: PANEL_VERSION, height: null, expanded: false }),
    JSON.stringify({ v: PANEL_VERSION, height: 300 }), // expanded must be explicit
    JSON.stringify({ v: PANEL_VERSION, height: 300, expanded: "yes" }),
  ];
  for (const raw of bad) {
    assert.equal(parsePanel(raw), null, `should reject ${String(raw)}`);
  }
});

test("a measured ceiling can tighten the fraction bound", () => {
  // The window is tall enough for 720, but the live page only has room for 400
  // once the header, toolbar and canvas minimum are accounted for.
  assert.equal(panelLimits(1000, 400).max, 400);
  assert.equal(panelLimits(1000, 9999).max, 720, "never exceeds the fraction bound");
  assert.equal(panelLimits(1000, 50).max, PANEL_MIN_HEIGHT, "never below the floor");
  assert.equal(clampPanelHeight(600, 1000, 400), 400);
  assert.equal(expandedPanelHeight(1000, 400), 400);
  assert.equal(expandedPanelHeight(1000, undefined), 720, "no override -> fraction bound");
});

// -- examples bar preferences --------------------------------------------------

test("the examples bar key is distinct from the panel's", () => {
  assert.notEqual(EXAMPLES_KEY, PANEL_KEY);
});

test("serializeExamples -> parseExamples round-trips both states", () => {
  assert.deepEqual(parseExamples(serializeExamples({ collapsed: true })), {
    v: EXAMPLES_VERSION, collapsed: true,
  });
  assert.deepEqual(parseExamples(serializeExamples({ collapsed: false })), {
    v: EXAMPLES_VERSION, collapsed: false,
  });
});

test("serializeExamples defaults to expanded", () => {
  assert.deepEqual(parseExamples(serializeExamples({})), {
    v: EXAMPLES_VERSION, collapsed: false,
  });
  assert.deepEqual(parseExamples(serializeExamples(undefined)), {
    v: EXAMPLES_VERSION, collapsed: false,
  });
  assert.deepEqual(parseExamples(serializeExamples({ collapsed: "yes" })), {
    v: EXAMPLES_VERSION, collapsed: true,
  }, "anything truthy counts as collapsed when writing");
});

test("parseExamples rejects anything the UI should not trust", () => {
  const bad = [
    null,
    "",
    "not json",
    "[]",
    "null",
    JSON.stringify({ v: 99, collapsed: true }), // wrong version
    JSON.stringify({ collapsed: true }), // no version
    JSON.stringify({ v: EXAMPLES_VERSION, collapsed: "yes" }), // not a boolean
    JSON.stringify({ v: EXAMPLES_VERSION }), // collapsed must be explicit
    JSON.stringify({ v: EXAMPLES_VERSION, collapsed: null }),
  ];
  for (const raw of bad) {
    assert.equal(parseExamples(raw), null, `should reject ${String(raw)}`);
  }
});
