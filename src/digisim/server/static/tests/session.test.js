import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseSession,
  serializeSession,
  SESSION_VERSION,
  SESSION_KEY,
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
