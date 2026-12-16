// Unit tests for the pure subcircuit authoring operations (hierarchy.js).
// Run with: node --test src/digisim/server/static/tests/hierarchy.test.js

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addBlock,
  duplicateSubcircuit,
  encapsulate,
  pinWidth,
  portNames,
  portsOf,
  renameComponent,
  renameSubcircuit,
} from "../hierarchy.js";

// A half adder definition, the shape the docs promise: ports are the input and
// output components, and their ids are the pin names on every instance.
function halfAdderDef() {
  return {
    components: [
      { id: "input1", type: "input", x: 0, y: 0 },
      { id: "input2", type: "input", x: 0, y: 4 },
      { id: "x1", type: "xor", x: 4, y: 1 },
      { id: "n1", type: "and", x: 4, y: 5 },
      { id: "output1", type: "output", x: 9, y: 1 },
      { id: "output2", type: "output", x: 9, y: 5 },
    ],
    wires: [
      { from: ["input1", "out"], to: ["x1", "a"] },
      { from: ["input2", "out"], to: ["x1", "b"] },
      { from: ["input1", "out"], to: ["n1", "a"] },
      { from: ["input2", "out"], to: ["n1", "b"] },
      { from: ["x1", "out"], to: ["output1", "in"] },
      { from: ["n1", "out"], to: ["output2", "in"] },
    ],
  };
}

// Top circuit with one half_adder instance wired up under the default names.
function circuitWithInstance() {
  return {
    components: [
      { id: "a", type: "input", x: 0, y: 0 },
      { id: "b", type: "input", x: 0, y: 4 },
      { id: "ha1", type: "sub", def: "half_adder", x: 6, y: 0 },
      { id: "s", type: "output", x: 14, y: 0 },
      { id: "co", type: "output", x: 14, y: 4 },
    ],
    wires: [
      { from: ["a", "out"], to: ["ha1", "input1"] },
      { from: ["b", "out"], to: ["ha1", "input2"] },
      { from: ["ha1", "output1"], to: ["s", "in"] },
      { from: ["ha1", "output2"], to: ["co", "in"] },
    ],
    subcircuits: { half_adder: halfAdderDef() },
  };
}

// The engine rejects an input pin driven by more than one wire, so every
// operation here must preserve that invariant.
function assertSingleDrivenPins(circuit, label) {
  for (const { defName, scope } of [
    { defName: null, scope: circuit },
    ...Object.entries(circuit.subcircuits || {}).map(([name, def]) => ({
      defName: name,
      scope: def,
    })),
  ]) {
    const seen = new Set();
    for (const w of scope.wires || []) {
      const key = `${defName ?? "top"}:${w.to.join(".")}`;
      assert.ok(!seen.has(key), `${label}: ${key} driven twice`);
      seen.add(key);
    }
  }
}

// -- port ordering -------------------------------------------------------------

test("ports are ordered by position, not creation order", () => {
  const def = {
    components: [
      { id: "late", type: "input", x: 0, y: 9 },
      { id: "B", type: "input", x: 0, y: 4 },
      { id: "A", type: "input", x: 0, y: 0 },
      { id: "cout", type: "output", x: 9, y: 5 },
      { id: "sum", type: "output", x: 9, y: 1 },
    ],
    wires: [],
  };
  assert.deepEqual(portNames(def), { in: ["A", "B", "late"], out: ["sum", "cout"] });
});

test("ports at the same height fall back to x, then name", () => {
  const def = {
    components: [
      { id: "b", type: "input", x: 3, y: 2 },
      { id: "a", type: "input", x: 0, y: 2 },
    ],
    wires: [],
  };
  assert.deepEqual(portsOf(def).in.map((p) => p.id), ["a", "b"]);
});

test("ports report their width so the canvas can mark bus pins", () => {
  const def = {
    components: [
      { id: "D", type: "input", width: 4, x: 0, y: 0 },
      { id: "Q", type: "output", width: 4, x: 9, y: 0 },
      { id: "EN", type: "input", x: 0, y: 6 },
    ],
    wires: [],
  };
  assert.deepEqual(
    portsOf(def).in.map((p) => [p.id, p.width]),
    [
      ["D", 4],
      ["EN", 1],
    ]
  );
});

test("a port added later lands where it is drawn, not at the end", () => {
  const def = halfAdderDef();
  // A clock port dropped at the top of the left edge.
  def.components.push({ id: "C", type: "input", x: 0, y: -4 });
  assert.deepEqual(portNames(def).in, ["C", "input1", "input2"]);
});

// -- renaming ports ------------------------------------------------------------

test("renaming a port renames it in the definition and its wires", () => {
  const circuit = circuitWithInstance();
  const result = renameComponent(circuit, "half_adder", "input1", "A");
  assert.equal(result.ok, true);
  const def = circuit.subcircuits.half_adder;
  assert.ok(def.components.some((c) => c.id === "A"));
  assert.deepEqual(
    def.wires.filter((w) => w.from[0] === "A").map((w) => w.to.join(".")),
    ["x1.a", "n1.a"]
  );
});

test("renaming a port follows every instance wire in every scope", () => {
  const circuit = circuitWithInstance();
  // A second instance, plus a nested definition holding a third instance.
  circuit.components.push({ id: "ha2", type: "sub", def: "half_adder", x: 6, y: 8 });
  circuit.wires.push({ from: ["b", "out"], to: ["ha2", "output1"] }); // placeholder wire
  circuit.subcircuits.wrapper = {
    components: [
      { id: "inner", type: "sub", def: "half_adder", x: 0, y: 0 },
      { id: "p", type: "output", x: 6, y: 0 },
    ],
    wires: [{ from: ["inner", "output1"], to: ["p", "in"] }],
  };
  circuit.components.push({ id: "w", type: "sub", def: "wrapper", x: 20, y: 0 });
  circuit.wires.push({ from: ["w", "p"], to: ["co", "in"] });

  assert.equal(renameComponent(circuit, "half_adder", "output1", "SUM").ok, true);

  const pins = (scope) =>
    scope.wires.flatMap((w) => [w.from, w.to])
      .filter(([comp, pin]) => ["ha1", "ha2", "inner"].includes(comp) && pin === "SUM")
      .map(([comp]) => comp);
  assert.deepEqual(pins(circuit).sort(), ["ha1", "ha2"]);
  assert.deepEqual(pins(circuit.subcircuits.wrapper), ["inner"]);
});

test("renaming a port is refused when the name is taken in that scope", () => {
  const circuit = circuitWithInstance();
  const result = renameComponent(circuit, "half_adder", "input1", "x1");
  assert.equal(result.ok, false);
  assert.match(result.error, /already used/);
  // Nothing moved: the definition is untouched.
  assert.ok(circuit.subcircuits.half_adder.components.some((c) => c.id === "input1"));
  assert.equal(circuit.wires[0].to[1], "input1");
});

test("renaming a port to another port's name is refused", () => {
  const circuit = circuitWithInstance();
  const result = renameComponent(circuit, "half_adder", "input1", "output1");
  assert.equal(result.ok, false);
  assert.match(result.error, /already used/);
});

test("renaming a port rejects names wires cannot reference", () => {
  const circuit = circuitWithInstance();
  for (const bad of ["", "1A", "a b", "sum.out", "A-B", "sum!"]) {
    const result = renameComponent(circuit, "half_adder", "input1", bad);
    assert.equal(result.ok, false, `${JSON.stringify(bad)} should be rejected`);
  }
  assert.equal(circuit.subcircuits.half_adder.components[0].id, "input1");
});

test("renaming a port to its own name is a no-op", () => {
  const circuit = circuitWithInstance();
  assert.equal(renameComponent(circuit, "half_adder", "input1", "input1").ok, true);
});

test("renaming a plain component inside a definition leaves instance pins alone", () => {
  const circuit = circuitWithInstance();
  assert.equal(renameComponent(circuit, "half_adder", "x1", "xorA").ok, true);
  const def = circuit.subcircuits.half_adder;
  assert.ok(def.components.some((c) => c.id === "xorA"));
  assert.deepEqual(
    def.wires.filter((w) => w.to[0] === "xorA").map((w) => w.from.join(".")),
    ["input1.out", "input2.out"]
  );
  assert.equal(circuit.wires[2].from[1], "output1", "port names untouched");
});

test("renaming a top-level component rewrites its wires", () => {
  const circuit = circuitWithInstance();
  assert.equal(renameComponent(circuit, null, "a", "A").ok, true);
  assert.equal(circuit.wires[0].from[0], "A");
});

test("renaming clears a label that only echoed the old name", () => {
  const circuit = circuitWithInstance();
  const def = circuit.subcircuits.half_adder;
  def.components[0].label = "input1";
  renameComponent(circuit, "half_adder", "input1", "A");
  assert.equal(def.components[0].label, undefined);
});

test("a label the user typed survives a rename", () => {
  const circuit = circuitWithInstance();
  const def = circuit.subcircuits.half_adder;
  def.components[0].label = "A operand";
  renameComponent(circuit, "half_adder", "input1", "A");
  assert.equal(def.components[0].label, "A operand");
});

test("renaming reports what it could not find", () => {
  const circuit = circuitWithInstance();
  assert.equal(renameComponent(circuit, "half_adder", "nope", "A").ok, false);
  assert.match(renameComponent(circuit, "missing_def", "input1", "A").error, /not found/);
});

// -- renaming and copying definitions -----------------------------------------

test("renaming a subcircuit follows every instance, nested ones included", () => {
  const circuit = circuitWithInstance();
  circuit.subcircuits.wrapper = {
    components: [{ id: "inner", type: "sub", def: "half_adder", x: 0, y: 0 }],
    wires: [],
  };
  assert.equal(renameSubcircuit(circuit, "half_adder", "HA").ok, true);
  assert.ok(circuit.subcircuits.HA);
  assert.equal(circuit.subcircuits.half_adder, undefined);
  assert.equal(circuit.components[2].def, "HA");
  assert.equal(circuit.subcircuits.wrapper.components[0].def, "HA");
});

test("renaming a subcircuit will not overwrite another definition", () => {
  const circuit = circuitWithInstance();
  circuit.subcircuits.other = { components: [], wires: [] };
  const result = renameSubcircuit(circuit, "half_adder", "other");
  assert.equal(result.ok, false);
  assert.match(result.error, /already exists/);
  assert.ok(circuit.subcircuits.half_adder, "still there");
});

test("duplicating a definition copies it without its instances", () => {
  const circuit = circuitWithInstance();
  const result = duplicateSubcircuit(circuit, "half_adder", "half_adder_b");
  assert.equal(result.ok, true);
  assert.deepEqual(
    circuit.subcircuits.half_adder_b.components.map((c) => c.id),
    circuit.subcircuits.half_adder.components.map((c) => c.id)
  );
  // Mutating the copy must not disturb the original.
  circuit.subcircuits.half_adder_b.components[0].id = "changed";
  assert.equal(circuit.subcircuits.half_adder.components[0].id, "input1");
  assert.equal(circuit.components.filter((c) => c.type === "sub").length, 1);
});

test("duplicating picks a usable name when one is not given", () => {
  const circuit = circuitWithInstance();
  assert.equal(duplicateSubcircuit(circuit, "half_adder").name, "half_adder_copy");
  assert.equal(duplicateSubcircuit(circuit, "half_adder").name, "half_adder_copy2");
});

// -- encapsulation -------------------------------------------------------------

// A full adder drawn flat: two gates and an xor, wired to top-level pads.
function flatFullAdder() {
  return {
    components: [
      { id: "a", type: "input", x: 0, y: 0 },
      { id: "b", type: "input", x: 0, y: 4 },
      { id: "cin", type: "input", x: 0, y: 8 },
      { id: "x1", type: "xor", x: 4, y: 1 },
      { id: "x2", type: "xor", x: 8, y: 2 },
      { id: "n1", type: "and", x: 4, y: 6 },
      { id: "n2", type: "and", x: 8, y: 7 },
      { id: "o1", type: "or", x: 12, y: 8 },
      { id: "sum", type: "output", x: 16, y: 2 },
      { id: "cout", type: "output", x: 16, y: 8 },
    ],
    wires: [
      { from: ["a", "out"], to: ["x1", "a"] },
      { from: ["b", "out"], to: ["x1", "b"] },
      { from: ["x1", "out"], to: ["x2", "a"] },
      { from: ["cin", "out"], to: ["x2", "b"] },
      { from: ["x1", "out"], to: ["n2", "a"] },
      { from: ["cin", "out"], to: ["n2", "b"] },
      { from: ["a", "out"], to: ["n1", "a"] },
      { from: ["b", "out"], to: ["n1", "b"] },
      { from: ["n1", "out"], to: ["o1", "a"] },
      { from: ["n2", "out"], to: ["o1", "b"] },
      { from: ["x2", "out"], to: ["sum", "in"] },
      { from: ["o1", "out"], to: ["cout", "in"] },
    ],
  };
}

test("encapsulating a selection replaces it with one instance", () => {
  const circuit = flatFullAdder();
  const result = encapsulate(circuit, ["x1", "x2", "n1", "n2", "o1"], "full_adder");
  assert.equal(result.ok, true);
  assertSingleDrivenPins(circuit, "full adder block");
  assert.equal(result.instanceId, "full_adder1");
  assert.deepEqual(
    circuit.components.map((c) => c.id),
    ["a", "b", "cin", "sum", "cout", "full_adder1"]
  );
  assert.equal(circuit.components[5].type, "sub");
  assert.equal(circuit.components[5].def, "full_adder");
  assert.deepEqual(
    Object.keys(circuit.subcircuits).sort(),
    ["full_adder"]
  );
});

test("encapsulating names ports after the nets that cross the boundary", () => {
  const circuit = flatFullAdder();
  const result = encapsulate(circuit, ["x1", "x2", "n1", "n2", "o1"], "full_adder");
  assert.deepEqual(result.ports.in, ["a", "b", "cin"]);
  assert.deepEqual(result.ports.out.sort(), ["o1_out", "x2_out"]);
  // Inside the block, each entering net starts at its port.
  const def = circuit.subcircuits.full_adder;
  for (const port of ["a", "b", "cin"]) {
    assert.ok(
      def.wires.some((w) => w.from[0] === port && w.from[1] === "out"),
      `${port} drives something inside`
    );
  }
  // Outside, the instance carries what the pads used to receive.
  assert.ok(circuit.wires.some((w) => w.from[0] === "full_adder1" && w.to[0] === "sum"));
  assert.ok(circuit.wires.some((w) => w.from[0] === "full_adder1" && w.to[0] === "cout"));
  assert.ok(circuit.wires.every((w) => !["x1", "x2", "n1", "n2", "o1"].includes(w.from[0])));
});

test("encapsulating keeps the internals wired exactly as drawn", () => {
  const circuit = flatFullAdder();
  encapsulate(circuit, ["x1", "x2", "n1", "n2", "o1"], "full_adder");
  const def = circuit.subcircuits.full_adder;
  const wires = def.wires.map((w) => `${w.from.join(".")}>${w.to.join(".")}`).sort();
  assert.deepEqual(wires, [
    "a.out>x1.a",
    "a.out>n1.a",
    "b.out>x1.b",
    "b.out>n1.b",
    "cin.out>n2.b",
    "cin.out>x2.b",
    "n1.out>o1.a",
    "n2.out>o1.b",
    // The two nets that leave become output ports, named after their driver;
    // `o1` is taken by the gate still inside the block, so it becomes `o1_out`.
    "o1.out>o1_out.in",
    "x2.out>x2_out.in",
    "x1.out>n2.a",
    "x1.out>x2.a",
  ].sort());
});

test("encapsulating one net yields one port, however many places it lands", () => {
  const circuit = {
    components: [
      { id: "clk", type: "clock", x: 0, y: 0 },
      { id: "f1", type: "d_ff", x: 4, y: 0 },
      { id: "f2", type: "d_ff", x: 4, y: 6 },
      { id: "f3", type: "d_ff", x: 4, y: 12 },
      { id: "led", type: "output", x: 10, y: 12 },
    ],
    wires: [
      { from: ["clk", "out"], to: ["f1", "C"] },
      { from: ["clk", "out"], to: ["f2", "C"] },
      { from: ["clk", "out"], to: ["f3", "C"] },
      { from: ["f1", "Q"], to: ["f2", "D"] },
      { from: ["f2", "Q"], to: ["f3", "D"] },
      { from: ["f3", "Q"], to: ["led", "in"] },
    ],
  };
  const result = encapsulate(circuit, ["f1", "f2", "f3"], "stage");
  assert.deepEqual(result.ports.in, ["clk"], "three clock taps share one port");
  assert.deepEqual(result.ports.out, ["f3_Q"], "only the net that leaves the block");
  const def = circuit.subcircuits.stage;
  assertSingleDrivenPins(circuit, "clocked stage");
  assert.equal(def.components.filter((c) => c.type === "input").length, 1);
  assert.equal(
    def.wires.filter((w) => w.from[0] === "clk").length,
    3,
    "and it feeds all three inside"
  );
});

test("encapsulating gives a bus port the width of the net that crosses", () => {
  const circuit = {
    components: [
      { id: "in1", type: "input", width: 4, x: 0, y: 0 },
      { id: "sp", type: "split", bits: 4, x: 4, y: 0 },
      { id: "out1", type: "output", width: 4, x: 8, y: 0 },
    ],
    wires: [
      { from: ["in1", "out"], to: ["sp", "in"] },
      { from: ["sp", "b0"], to: ["out1", "in"] },
    ],
  };
  // Only the splitter moves inside, so a 4-bit net enters and a 1-bit net leaves.
  const result = encapsulate(circuit, ["sp"], "splitter");
  const def = circuit.subcircuits.splitter;
  const byId = Object.fromEntries(def.components.map((c) => [c.id, c]));
  assert.equal(byId[result.ports.in[0]].width, 4);
  assert.equal(byId[result.ports.out[0]].width ?? 1, 1, "split.b0 is a single bit");
});

test("bus width is read from bus gates too", () => {
  const circuit = {
    components: [
      { id: "a", type: "input", width: 4, x: 0, y: 0 },
      { id: "ad", type: "adder", bits: 4, x: 4, y: 0 },
    ],
    wires: [{ from: ["a", "out"], to: ["ad", "a"] }],
  };
  assert.equal(pinWidth(circuit, circuit.components[1], "sum"), 4);
  assert.equal(pinWidth(circuit, circuit.components[1], "cout"), 1, "carry out is one bit");
  assert.equal(pinWidth(circuit, circuit.components[1], "cin"), 1, "carry in is one bit");
  assert.equal(pinWidth(circuit, { type: "split", bits: 4 }, "b3"), 1);
  assert.equal(pinWidth(circuit, { type: "mux", bits: 4 }, "out"), 4);
});

test("encapsulating keeps untouched wires untouched", () => {
  const circuit = flatFullAdder();
  // A wire between two components that stay outside.
  circuit.components.push({ id: "dbg", type: "output", x: 0, y: 14 });
  circuit.wires.push({ from: ["a", "out"], to: ["dbg", "in"] });
  const before = JSON.stringify({ from: ["a", "out"], to: ["dbg", "in"] });
  encapsulate(circuit, ["x1", "n1"], "stage");
  assert.ok(circuit.wires.map((w) => JSON.stringify(w)).includes(before));
});

test("encapsulating a selection with no boundary crossings still works", () => {
  const circuit = {
    components: [
      { id: "a", type: "input", x: 0, y: 0 },
      { id: "n1", type: "and", x: 4, y: 0 },
      { id: "n2", type: "and", x: 4, y: 4 },
    ],
    wires: [{ from: ["a", "out"], to: ["n1", "a"] }],
  };
  const result = encapsulate(circuit, ["n2"], "lonely");
  assert.equal(result.ok, true);
  assert.deepEqual(result.ports, { in: [], out: [] });
  assert.equal(circuit.subcircuits.lonely.components.length, 1);
});

test("encapsulating ports of the definition being edited is refused", () => {
  const circuit = {
    components: [],
    wires: [],
    subcircuits: {
      parent: {
        components: [
          { id: "P", type: "input", x: 0, y: 0 },
          { id: "g", type: "and", x: 4, y: 0 },
        ],
        wires: [{ from: ["P", "out"], to: ["g", "a"] }],
      },
    },
  };
  const result = encapsulate(circuit, ["P", "g"], "inner", { scope: "parent" });
  assert.equal(result.ok, false);
  assert.match(result.error, /leave the ports P out/);
  assert.equal(circuit.subcircuits.parent.components.length, 2, "definition untouched");
});

test("encapsulating inside a definition builds a nested definition", () => {
  const circuit = {
    components: [{ id: "u", type: "sub", def: "parent", x: 0, y: 0 }],
    wires: [],
    subcircuits: {
      parent: {
        components: [
          { id: "p", type: "input", x: 0, y: 0 },
          { id: "g1", type: "and", x: 4, y: 0 },
          { id: "g2", type: "or", x: 8, y: 1 },
          { id: "q", type: "output", x: 12, y: 1 },
        ],
        wires: [
          { from: ["p", "out"], to: ["g1", "a"] },
          { from: ["g1", "out"], to: ["g2", "a"] },
          { from: ["g2", "out"], to: ["q", "in"] },
        ],
      },
    },
  };
  const result = encapsulate(circuit, ["g1", "g2"], "cell", { scope: "parent" });
  assert.equal(result.ok, true);
  // The new definition joins the document's namespace...
  assert.deepEqual(Object.keys(circuit.subcircuits).sort(), ["cell", "parent"]);
  // ...and the parent definition now holds an instance in its place.
  const parent = circuit.subcircuits.parent;
  assert.deepEqual(
    parent.components.map((c) => c.id + ":" + c.type),
    ["p:input", "q:output", "cell1:sub"]
  );
  assert.deepEqual(result.ports.in, ["p"]);
  assert.deepEqual(result.ports.out, ["g2_out"]);
  assert.ok(parent.wires.some((w) => w.from[0] === "cell1" && w.to[0] === "q"));
  assert.ok(parent.wires.some((w) => w.to[0] === "cell1"));
  // The top scope is untouched apart from nothing at all.
  assert.deepEqual(circuit.components.map((c) => c.id), ["u"]);
});

test("encapsulating into a missing scope says so", () => {
  const circuit = { components: [{ id: "a", type: "and", x: 0, y: 0 }], wires: [] };
  assert.match(encapsulate(circuit, ["a"], "s", { scope: "ghost" }).error, /ghost/);
});

test("encapsulating refuses an unusable name or an existing definition", () => {
  const circuit = flatFullAdder();
  assert.match(encapsulate(circuit, ["x1"], "2bad").error, /letters, digits or _/);
  circuit.subcircuits = { taken: { components: [], wires: [] } };
  assert.match(encapsulate(circuit, ["x1"], "taken").error, /already exists/);
});

test("encapsulating refuses a selection that is not in this scope", () => {
  const circuit = { components: [{ id: "a", type: "and", x: 0, y: 0 }], wires: [] };
  assert.match(encapsulate(circuit, ["a", "ghost"], "s").error, /ghost/);
  assert.match(encapsulate(circuit, [], "s").error, /select/);
});

test("encapsulating never names a port after a component still inside the block", () => {
  const circuit = flatFullAdder();
  encapsulate(circuit, ["x1", "n1", "o1"], "stage");
  const def = circuit.subcircuits.stage;
  const ids = def.components.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, `duplicate ids: ${ids.join(", ")}`);
});

test("port names that would clash fall back to readable variants", () => {
  // Two gates driving the same outside pad would both want the pad's name.
  const circuit = {
    components: [
      { id: "g1", type: "and", x: 0, y: 0 },
      { id: "g2", type: "and", x: 0, y: 4 },
      { id: "o", type: "output", x: 8, y: 2 },
    ],
    wires: [
      { from: ["g1", "out"], to: ["o", "in"] },
      { from: ["g2", "out"], to: ["o", "in"] },
    ],
  };
  const result = encapsulate(circuit, ["g1", "g2"], "pair");
  assert.deepEqual(result.ports.out, ["g1_out", "g2_out"]);
});

test("encapsulated ports are placed on the block's edges and ordered by height", () => {
  const circuit = flatFullAdder();
  encapsulate(circuit, ["x1", "x2", "n1", "n2", "o1"], "full_adder");
  const def = circuit.subcircuits.full_adder;
  const inputs = def.components.filter((c) => c.type === "input");
  const outputs = def.components.filter((c) => c.type === "output");
  assert.ok(inputs.every((c) => c.x < 4), "inputs to the left of the block");
  assert.ok(outputs.every((c) => c.x > 12), "outputs to the right of the block");
  const ys = inputs.map((c) => c.y);
  assert.deepEqual([...ys].sort((a, b) => a - b), ys, "stacked top to bottom");
  assert.deepEqual(portNames(def).in, ["a", "b", "cin"], "pin order follows height");
});

test("encapsulating twice nests the second block inside the first instance", () => {
  const circuit = flatFullAdder();
  const first = encapsulate(circuit, ["x1", "n1"], "slice");
  assert.equal(first.instanceId, "slice1", "instance ids follow the definition name");
  // The instance is now a component of the top scope; encapsulate it with a gate.
  const result = encapsulate(circuit, ["slice1", "x2"], "block");
  assert.equal(result.ok, true);
  assert.equal(circuit.components.some((c) => c.id === "block1" && c.def === "block"), true);
  const def = circuit.subcircuits.block;
  assert.ok(def.components.some((c) => c.type === "sub" && c.def === "slice"));
  // Whatever the nested instance is wired to, those are ports of `slice`.
  const slicePorts = circuit.subcircuits.slice.components
    .filter((c) => c.type === "input" || c.type === "output")
    .map((c) => c.id);
  for (const w of def.wires) {
    for (const [comp, pin] of [w.from, w.to]) {
      if (comp === "slice1") assert.ok(slicePorts.includes(pin), `stale pin ${pin}`);
    }
  }
  assertSingleDrivenPins(circuit, "nested block");
});

test("encapsulating into a definition that already has other definitions is fine", () => {
  const circuit = flatFullAdder();
  circuit.subcircuits = { helper: { components: [], wires: [] } };
  const result = encapsulate(circuit, ["x1"], "stage");
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(circuit.subcircuits).sort(), ["helper", "stage"]);
});

test("addBlock: saved circuit becomes a definition without clobbering others", () => {
  const block = {
    name: "My Gate",
    components: [
      { id: "input1", type: "input", label: "a", x: 0, y: 0 },
      { id: "u", type: "sub", def: "inner", x: 4, y: 0 },
      { id: "y", type: "output", x: 8, y: 0 },
    ],
    wires: [
      { from: ["input1", "out"], to: ["u", "p"] },
      { from: ["u", "q"], to: ["y", "in"] },
    ],
    subcircuits: { inner: { components: [{ id: "p", type: "input" }], wires: [] } },
  };
  const doc = { components: [], wires: [] };
  assert.deepEqual(addBlock(doc, block), { ok: true, name: "My_Gate" });
  assert.equal(doc.subcircuits.My_Gate.wires[0].from[0], "a"); // port named by label
  assert.equal(block.components[0].id, "input1"); // source untouched

  // Importing the same thing again reuses the definitions.
  assert.equal(addBlock(doc, block).name, "My_Gate");
  assert.deepEqual(Object.keys(doc.subcircuits).sort(), ["My_Gate", "inner"]);

  // A different "inner" is renamed, and so is the block that uses it.
  const changed = structuredClone(block);
  changed.subcircuits.inner.components.push({ id: "q", type: "output" });
  assert.equal(addBlock(doc, changed).name, "My_Gate_2");
  assert.equal(doc.subcircuits.My_Gate_2.components[1].def, "inner_2");
  assert.equal(doc.subcircuits.My_Gate.components[1].def, "inner");
});

test("addBlock: needs ports", () => {
  const doc = { components: [], wires: [] };
  const result = addBlock(doc, { components: [{ id: "c", type: "constant" }] }, "c");
  assert.equal(result.ok, false);
  assert.equal(doc.subcircuits, undefined);
});

test("addBlock: a block's clock becomes an input pin", () => {
  const doc = { components: [], wires: [] };
  const clocked = {
    components: [{ id: "clk", type: "clock", period: 4 }, { id: "q", type: "output" }],
    wires: [{ from: ["clk", "out"], to: ["q", "in"] }],
  };
  assert.equal(addBlock(doc, clocked, "c").ok, true);
  assert.deepEqual(doc.subcircuits.c.components[0], { id: "clk", type: "input" });
});
