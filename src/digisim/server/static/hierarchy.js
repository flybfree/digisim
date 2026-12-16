// hierarchy.js — pure subcircuit *authoring* operations: naming ports,
// renaming and duplicating definitions, and encapsulating a selection into a
// new definition. No DOM, so they are unit-tested under Node (`node --test`).
// Imported by app.js and editor.js.
//
// A definition's ports *are* its input/output components: the component id is
// the port name, so it is what an instance's pins are called and what wires
// reference. That makes naming the single most important authoring operation,
// and the reason every function here rewrites wires in every scope as well as
// the component itself. A rejected operation never touches the circuit: each
// function validates fully before the first mutation.

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Pins a bus gate carries multi-bit values on, and where the width comes from.
// Mirrors the bus-pin sets in editor.js, which decide how a pin is *drawn*;
// this decides how wide a *port* must be when it is created.
const BUS_WIDE = {
  adder: ["a", "b", "sum"],
  mux: ["a", "b", "out"],
  dmux: ["in", "a", "b"],
  and_n: ["a", "b", "out"],
  or_n: ["a", "b", "out"],
  xor_n: ["a", "b", "out"],
  not_n: ["a", "out"],
  merge: ["out"],
  split: ["in"],
};

export function isValidPortName(name) {
  return typeof name === "string" && IDENT.test(name);
}

function fail(error) {
  return { ok: false, error };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function byLayout(a, b) {
  return a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// -- ports ---------------------------------------------------------------------

// Ports are ordered by where they sit in the definition — top to bottom, then
// left to right — not by the order they were created. Two consequences users
// can rely on: dragging a port reorders the pins of every instance, and a port
// added later lands where it is drawn rather than at the end of the list.
// digisim.hierarchy.def_ports sorts identically; the two must agree, because
// the editor draws pins in this order and the server flattens wires by name.
export function portsOf(def) {
  const pick = (type) =>
    (def?.components || [])
      .filter((c) => c.type === type)
      .map((c) => ({ id: c.id, width: c.width ?? 1, x: c.x ?? 0, y: c.y ?? 0 }))
      .sort(byLayout);
  return { in: pick("input"), out: pick("output") };
}

export function portNames(def) {
  const ports = portsOf(def);
  return { in: ports.in.map((p) => p.id), out: ports.out.map((p) => p.id) };
}

export function portWidth(def, name) {
  const comp = (def?.components || []).find((c) => c.id === name);
  if (!comp || (comp.type !== "input" && comp.type !== "output")) return 1;
  return comp.width ?? 1;
}

export function isPort(comp) {
  return !!comp && (comp.type === "input" || comp.type === "output");
}

// Width a pin carries, used when a new port has to be given one. Wrong here
// means a width-mismatch error from the server on the next save, naming the
// offending wire, and the port's Width field fixes it — so this only needs to
// get the common cases right.
export function pinWidth(circuit, comp, pin) {
  if (!comp) return 1;
  if (/^b\d+$/.test(pin)) return 1; // merge/split bit pins are single bits
  if (comp.type === "sub") return portWidth(circuit?.subcircuits?.[comp.def], pin);
  if (BUS_WIDE[comp.type]?.includes(pin)) return comp.bits ?? 4;
  if (comp.type === "input" || comp.type === "constant" || comp.type === "output") {
    return comp.width ?? 1;
  }
  return 1;
}

// -- scopes --------------------------------------------------------------------

// Every place components live: the top circuit, then each definition. A rename
// has to visit all of them, because a port rename reaches every instance wire
// in the design, including instances nested inside other definitions.
export function* scopes(circuit) {
  if (!circuit) return;
  yield { defName: null, scope: circuit };
  for (const [defName, def] of Object.entries(circuit.subcircuits || {})) {
    yield { defName, scope: def };
  }
}

function instanceIds(circuit, defName) {
  const ids = new Set();
  if (!defName) return ids;
  for (const { scope } of scopes(circuit)) {
    for (const c of scope.components || []) {
      if (c.type === "sub" && c.def === defName) ids.add(c.id);
    }
  }
  return ids;
}

function uniqueInstanceId(circuit, defName) {
  const ids = new Set();
  for (const { scope } of scopes(circuit)) {
    for (const c of scope.components || []) ids.add(c.id);
  }
  let n = 1;
  while (ids.has(`${defName}${n}`)) n += 1;
  return `${defName}${n}`;
}

function uniqueDefName(circuit, base) {
  let n = 1;
  let name = `${base}_copy`;
  while (circuit.subcircuits?.[name]) {
    n += 1;
    name = `${base}_copy${n}`;
  }
  return name;
}

// -- renaming ------------------------------------------------------------------

// Renames a component within one scope. When that component is a port, every
// wire touching an instance of the definition follows the new name too, which
// is what makes renaming ports safe to offer in the inspector.
export function renameComponent(circuit, defName, oldId, newId) {
  const holder = defName ? circuit?.subcircuits?.[defName] : circuit;
  if (!holder) return fail(defName ? `subcircuit "${defName}" not found` : "no circuit loaded");
  if (!isValidPortName(newId)) {
    return fail("name must be letters, digits or _ and start with a letter or _");
  }
  const comp = (holder.components || []).find((c) => c.id === oldId);
  if (!comp) return fail(`component "${oldId}" not found`);
  if (newId === oldId) return { ok: true };
  if ((holder.components || []).some((c) => c.id === newId)) {
    return fail(`"${newId}" is already used in this ${defName ? "subcircuit" : "circuit"}`);
  }

  for (const w of holder.wires || []) {
    if (w.from[0] === oldId) w.from[0] = newId;
    if (w.to[0] === oldId) w.to[0] = newId;
  }

  if (isPort(comp)) {
    const instances = instanceIds(circuit, defName);
    if (instances.size) {
      for (const { scope } of scopes(circuit)) {
        for (const w of scope.wires || []) {
          if (instances.has(w.from[0]) && w.from[1] === oldId) w.from[1] = newId;
          if (instances.has(w.to[0]) && w.to[1] === oldId) w.to[1] = newId;
        }
      }
    }
  }

  comp.id = newId;
  // The inspector shows `label || id`; a label that only ever echoed the old
  // id would keep showing it after the rename, so drop it and let the id show.
  if (comp.label === oldId) delete comp.label;
  return { ok: true };
}

export function renameSubcircuit(circuit, oldName, newName) {
  if (!circuit?.subcircuits?.[oldName]) return fail(`subcircuit "${oldName}" not found`);
  if (!isValidPortName(newName)) {
    return fail("name must be letters, digits or _ and start with a letter or _");
  }
  if (newName === oldName) return { ok: true };
  if (circuit.subcircuits[newName]) return fail(`subcircuit "${newName}" already exists`);

  circuit.subcircuits[newName] = circuit.subcircuits[oldName];
  delete circuit.subcircuits[oldName];
  for (const { scope } of scopes(circuit)) {
    for (const c of scope.components || []) {
      if (c.type === "sub" && c.def === oldName) c.def = newName;
    }
  }
  return { ok: true };
}

// Copies a definition without its instances: the point is to start a variant
// (a 4-bit slice from a 1-bit one) and then place the new one from the palette.
export function duplicateSubcircuit(circuit, name, newName) {
  const def = circuit?.subcircuits?.[name];
  if (!def) return fail(`subcircuit "${name}" not found`);
  const target = newName || uniqueDefName(circuit, name);
  if (!isValidPortName(target)) {
    return fail("name must be letters, digits or _ and start with a letter or _");
  }
  if (circuit.subcircuits[target]) return fail(`subcircuit "${target}" already exists`);
  circuit.subcircuits[target] = clone(def);
  return { ok: true, name: target };
}

// -- encapsulation -------------------------------------------------------------

function portLabel(comp, pin) {
  const base = String(comp?.label || comp?.id || "port").replace(/[^A-Za-z0-9_]/g, "_");
  const suffix = pin === "out" || pin === "in" ? "" : `_${pin}`;
  const safe = /^[A-Za-z_]/.test(base) ? base : `p_${base}`;
  return `${safe}${suffix}`;
}

function makePort(type, name, width) {
  const port = { id: name, type, x: 0, y: 0 };
  if (width > 1) port.width = width;
  return port;
}

// Turns the selected components of the current scope into a definition and
// leaves a single instance where they were. Wires crossing the boundary become
// ports: a fan-out from one pin leaves through a single output port, and one
// external driver enters through a single input port, so duplicating a wire's
// fan-out does not duplicate its port.
//
// New ports inherit the vertical position of the pins they serve, which keeps
// the block readable — and since pin order follows position (see portsOf),
// it also gives sensible pin order on the instance.
export function encapsulate(circuit, ids, name, options = {}) {
  if (!circuit) return fail("no circuit loaded");
  // Which scope is being encapsulated: the top circuit, or a definition when
  // the user is editing one. The new definition always joins the document's
  // namespace, so a block built inside a definition can be reused everywhere.
  const holder = options.scope ? circuit.subcircuits?.[options.scope] : circuit;
  if (!holder) return fail(`subcircuit "${options.scope}" not found`);
  const selected = new Set(ids || []);
  if (!selected.size) return fail("select the components to encapsulate first");
  if (!isValidPortName(name)) {
    return fail("name must be letters, digits or _ and start with a letter or _");
  }
  if (circuit.subcircuits?.[name]) return fail(`subcircuit "${name}" already exists`);

  const components = holder.components || [];
  const missing = [...selected].filter((id) => !components.some((c) => c.id === id));
  if (missing.length) return fail(`not in this circuit: ${missing.join(", ")}`);

  // Boundary ports of the scope being edited belong to *that* scope's contract:
  // pulling them into a child definition would leave instances elsewhere wired
  // to ports that no longer exist.
  if (options.scope) {
    const portIds = [...selected]
      .map((id) => components.find((c) => c.id === id))
      .filter(isPort)
      .map((c) => c.id);
    if (portIds.length) {
      return fail(`leave the ports ${portIds.join(", ")} out of the selection`);
    }
  }

  // Crossing wires are recorded as *keys* ("comp.pin") rather than port names,
  // because the final name of a port is only known after collisions are
  // resolved below. Baking a name in here is how inner wires end up wired to a
  // port that no longer exists.
  const outPorts = new Map(); // "src.pin" -> port name
  const inPorts = new Map(); // "src.pin" -> port name
  const anchors = new Map(); // "src.pin" -> y of the pin the port serves
  const insideWires = []; // wires wholly inside: moved verbatim
  const outsideWires = []; // wires wholly outside: untouched
  const leaving = []; // {key, to} external loads of an internal driver
  const entering = []; // {key, from} internal loads of an external driver

  for (const w of holder.wires || []) {
    const [fc, fp] = w.from;
    const [tc, tp] = w.to;
    const fromIn = selected.has(fc);
    const toIn = selected.has(tc);
    if (!fromIn && !toIn) {
      outsideWires.push(w);
      continue;
    }
    if (fromIn && toIn) {
      insideWires.push(w);
      continue;
    }
    // One net, one port: keyed by the *driving* pin, so a fan-out never
    // becomes two ports.
    const key = `${fc}.${fp}`;
    const mapping = fromIn ? outPorts : inPorts;
    if (!mapping.has(key)) {
      // A port is always named for the pin that drives it: an output port for
      // its internal source, an input port for the external net that arrives
      // (so a 1-bit slice's inputs become `a`, `b`, `cin` — what the ports are
      // *for* — rather than `x1_a`). Its height follows the inside of the
      // block, keeping the definition readable and the instance's pins ordered.
      const driver = components.find((c) => c.id === fc);
      const anchor = fromIn ? driver : components.find((c) => c.id === tc);
      mapping.set(key, portLabel(driver, fp));
      anchors.set(key, anchor?.y ?? 0);
    }
    if (fromIn) leaving.push({ key, to: [tc, tp] });
    else entering.push({ key, from: [fc, fp], to: [tc, tp] });
  }

  const chosen = components.filter((c) => selected.has(c.id));
  const minX = Math.min(...chosen.map((c) => c.x ?? 0));
  const minY = Math.min(...chosen.map((c) => c.y ?? 0));
  const maxX = Math.max(...chosen.map((c) => c.x ?? 0));

  // Unique names first. Ports become components of the definition, so a name
  // already used *inside the block* is taken: naming an output port after the
  // gate that drives it (`n1`) would otherwise collide with `n1` itself. The
  // fallbacks stay readable — `n1_out`, then a number — and a port can always
  // be renamed in the inspector afterwards.
  const taken = new Set(chosen.map((c) => c.id));
  const ports = [];
  const place = (type, mapping, x) => {
    const created = [];
    for (const [key, desired] of [...mapping]) {
      const suffix = type === "output" ? "_out" : "_in";
      const candidates = [desired, `${desired}${suffix}`];
      for (let n = 2; n < 100; n += 1) candidates.push(`${desired}${n}`);
      const unique = candidates.find((c) => !taken.has(c));
      taken.add(unique);
      mapping.set(key, unique);
      const [compId, pin] = key.split(".");
      const port = makePort(
        type,
        unique,
        pinWidth(circuit, components.find((c) => c.id === compId), pin)
      );
      port.x = x;
      port.y = anchors.get(key) ?? minY;
      created.push(port);
    }
    // Ports on the *same* side serving pins at the same height would overlap on
    // the canvas and get an ambiguous pin order, so nudge duplicates apart.
    // Opposite sides may share a height, hence sorting within `created` only.
    created.sort((a, b) => a.y - b.y || (a.id < b.id ? -1 : 1));
    for (let i = 1; i < created.length; i += 1) {
      if (created[i].y <= created[i - 1].y) created[i].y = created[i - 1].y + 2;
    }
    ports.push(...created);
  };
  place("input", inPorts, minX - 4);
  place("output", outPorts, maxX + 6);
  if (ports.some((p) => !p.id)) return fail("too many ports share a name");

  const moved = new Set(chosen.map((c) => c.id));
  const instanceId = uniqueInstanceId(circuit, name);

  // One external wire per input port: a net reused at several pins inside the
  // block gives several entering records under one key, and emitting them all
  // would drive one input pin from two wires, which the engine rejects.
  const enteringWires = new Map();
  for (const [key, port] of inPorts) {
    const [compId, pin] = key.split(".");
    enteringWires.set(key, { from: [compId, pin], to: [instanceId, port] });
  }
  // Each outside load of an output port keeps its own wire; an exact repeat
  // (same port, same target) collapses to one.
  const leavingWires = new Map();
  for (const { key, to } of leaving) {
    leavingWires.set(`${key}|${to.join(".")}`, {
      from: [instanceId, outPorts.get(key)],
      to,
    });
  }

  // Commit only now that every lookup and name has succeeded.
  holder.components = components
    .filter((c) => !moved.has(c.id))
    .concat({ id: instanceId, type: "sub", def: name, x: minX, y: minY });
  holder.wires = outsideWires.concat(
    [...leavingWires.values()],
    [...enteringWires.values()]
  );
  circuit.subcircuits = circuit.subcircuits || {};
  circuit.subcircuits[name] = {
    components: chosen.map(clone).concat(ports),
    wires: insideWires.map(clone).concat(
      // Inside the block, an entering net starts at its port...
      entering.map(({ key, to }) => ({ from: [inPorts.get(key), "out"], to })),
      // ...and an output port is driven by the pin it stands for — once per
      // net, even when that net leaves at several places outside.
      [...outPorts].map(([key, port]) => {
        const [compId, pin] = key.split(".");
        return { from: [compId, pin], to: [port, "in"] };
      })
    ),
  };

  return { ok: true, instanceId, name, ports: portNames(circuit.subcircuits[name]) };
}

// -- importing a saved circuit as a block --------------------------------------

// A definition name made from a file, example or circuit name.
export function blockName(text) {
  const slug = String(text ?? "")
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!slug || slug.toLowerCase() === "untitled") return "block";
  return /^\d/.test(slug) ? `block_${slug}` : slug;
}

// Ports still carrying the editor's automatic id ("input3") take their label as
// the pin name, when the label can serve as one.
function namePortsFromLabels(def) {
  for (const comp of def.components) {
    if (!isPort(comp) || !/^(input|output)\d+$/.test(comp.id)) continue;
    if (isValidPortName(comp.label)) renameComponent(def, null, comp.id, comp.label);
  }
}

// Adds a whole saved circuit to `circuit` as a definition, along with any
// definitions it carries itself. An identical definition already present is
// reused; a different one with the same name is never overwritten, the newcomer
// is renamed instead. `block` is not modified.
export function addBlock(circuit, block, wanted) {
  if (!Array.isArray(block?.components)) return fail("that is not a circuit");
  const { subcircuits = {}, name: _name, ...body } = clone(block);
  const root = { ...body, wires: body.wires || [] };
  // A clock sealed inside a block could not be shared or driven by the design
  // around it, so the block's own clocks become input pins.
  for (const comp of root.components) {
    if (comp.type !== "clock") continue;
    comp.type = "input";
    delete comp.period;
  }
  if (!root.components.some(isPort)) {
    return fail(
      "a block needs at least one Input or Output component: they become its pins"
    );
  }
  namePortsFromLabels(root);

  // The block's own definitions, then the block itself under a key that cannot
  // clash with a definition name.
  const ROOT = " root";
  const incoming = { ...subcircuits, [ROOT]: root };
  const base = blockName(wanted ?? block.name);
  const existing = circuit.subcircuits || {};
  const names = Object.fromEntries(Object.keys(subcircuits).map((n) => [n, n]));
  names[ROOT] = base;
  const rewritten = (key) => {
    const def = clone(incoming[key]);
    for (const c of def.components) {
      if (c.type === "sub" && names[c.def]) c.def = names[c.def];
    }
    return def;
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // Renaming one definition changes the ones that use it, so repeat until no
  // name collides with a different definition.
  for (let changed = true; changed; ) {
    changed = false;
    for (const key of Object.keys(incoming)) {
      const name = names[key];
      const clash =
        (existing[name] && !same(existing[name], rewritten(key))) ||
        Object.keys(incoming).some((other) => other !== key && names[other] === name);
      if (!clash) continue;
      const taken = new Set([...Object.keys(existing), ...Object.values(names)]);
      let n = 2;
      const stem = key === ROOT ? base : key;
      while (taken.has(`${stem}_${n}`)) n += 1;
      names[key] = `${stem}_${n}`;
      changed = true;
    }
  }

  circuit.subcircuits = circuit.subcircuits || {};
  for (const key of Object.keys(incoming)) {
    circuit.subcircuits[names[key]] ??= rewritten(key);
  }
  return { ok: true, name: names[ROOT] };
}
