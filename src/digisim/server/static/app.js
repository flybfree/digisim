// app.js — digisim web UI: state, API calls, palette, inspector, panels.

import { Editor } from "./editor.js";
import { WaveformView } from "./waves.js";
import { autoLayout } from "./layout.js";
import { busBits, bitLabels, bitWidth, maxValue, toggleBit } from "./bits.js";
import {
  addBlock,
  blockName,
  duplicateSubcircuit,
  encapsulate,
  isPort,
  renameComponent,
  renameSubcircuit,
} from "./hierarchy.js";
import {
  DISPLAY_NOTE,
  DISPLAY_TAG,
  DP_DOT,
  HEX_DISPLAY,
  isDisplay,
  RAW_DISPLAY,
  SEGMENT_BOX,
  SEGMENT_LINES,
  SEGMENT_NAMES,
  SEGMENT_OFF,
  SEGMENT_ON,
} from "./segments.js";
import {
  SESSION_KEY,
  parseSession,
  serializeSession,
  PANEL_KEY,
  PANEL_DEFAULT_HEIGHT,
  parsePanel,
  serializePanel,
  clampPanelHeight,
  expandedPanelHeight,
  panelLimits,
  EXAMPLES_KEY,
  parseExamples,
  serializeExamples,
  WAVE_KEY,
  WAVE_LANE_H_DEFAULT,
  parseWave,
  serializeWave,
} from "./session.js";

const $ = (sel) => document.querySelector(sel);

const PALETTE = [
  {
    group: "Sources",
    items: [
      ["input", "Input"],
      ["switch_8", "8 Switches"],
      ["constant", "Const"],
      ["clock", "Clock"],
    ],
  },
  {
    group: "Sinks",
    items: [
      ["output", "Output"],
      ["led_8", "8 LEDs"],
      [RAW_DISPLAY, "7-Seg (a–g)"],
      [HEX_DISPLAY, "7-Seg (auto hex)"],
    ],
  },
  {
    group: "Gates",
    items: [
      ["and", "AND"],
      ["or", "OR"],
      ["not", "NOT"],
      ["xor", "XOR"],
      ["xnor", "XNOR"],
      ["nand", "NAND"],
      ["nor", "NOR"],
      ["buff", "BUFF"],
    ],
  },
  {
    group: "Memory",
    items: [
      ["d_ff", "D FF"],
      ["t_ff", "T FF"],
      ["jk_ff", "JK FF"],
      ["sr_ff", "SR FF"],
    ],
  },
  {
    group: "Bus",
    items: [
      ["merge", "Merge"],
      ["split", "Split"],
      ["and_n", "AND▸"],
      ["or_n", "OR▸"],
      ["xor_n", "XOR▸"],
      ["not_n", "NOT▸"],
      ["adder", "Adder"],
      ["mux", "Mux"],
      ["dmux", "DMux"],
    ],
  },
];

let circuit = null; // live circuit JSON (source of truth for editing)
let lastValid = null; // snapshot used to revert failed edits
let editor = null;
let waveView = null;
let defStack = []; // subcircuit names currently open for editing

// Autosave: the current circuit (+ which subcircuit is open) is mirrored to
// localStorage on every committed edit so a refresh keeps your work. Key and
// format live in session.js; localStorage is owned here.
let autosaveTimer = null;

// -- API --------------------------------------------------------------------

async function api(path, opts) {
  const res = await fetch(path, opts);
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(detail.detail || res.statusText);
  }
  return res.json();
}

function showError(message) {
  const el = $("#error");
  if (message) {
    el.textContent = message;
    el.hidden = false;
  } else {
    el.hidden = true;
  }
}

// Transient success hint (e.g. "Copied"), distinct from the error banner.
let flashTimer = null;
function flash(message) {
  let el = document.querySelector(".toast");
  if (!el) {
    el = document.createElement("div");
    el.className = "toast";
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add("show");
  if (flashTimer) clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    el.classList.remove("show");
    flashTimer = null;
  }, 1600);
}

// -- persistence ------------------------------------------------------------

async function persist() {
  if (defStack.length) {
    // Editing a subcircuit definition on the canvas. Re-attach (undo/redo
    // may have replaced the editor's circuit object); validate on "Done".
    circuit.subcircuits = circuit.subcircuits || {};
    circuit.subcircuits[defStack[defStack.length - 1]] = editor.circuit;
    showError("");
    editor.render();
    scheduleAutosave();
    return;
  }
  circuit = editor.circuit;
  lastValid = structuredClone(circuit);
  try {
    const data = await api("/api/circuit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(circuit),
    });
    circuit = data;
    editor.setCircuit(circuit);
    showError("");
    if (editor.selected) showInspector(editor.selected);
    renderSubPalette();
    await refresh();
    scheduleAutosave();
  } catch (err) {
    circuit = lastValid;
    editor.setCircuit(circuit);
    showError(String(err.message || err));
    scheduleAutosave(); // keep the last circuit that actually validated
  }
}

// -- autosave (localStorage) -------------------------------------------------
// Best-effort: silently does nothing when storage is unavailable (private
// mode, quota). Debounced so a burst of edits (align, group drag, rapid
// commits) coalesces into a single write of the settled circuit.

function scheduleAutosave() {
  if (autosaveTimer) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(saveSession, 400);
}

function saveSession() {
  autosaveTimer = null;
  if (!circuit) return;
  try {
    localStorage.setItem(SESSION_KEY, serializeSession(circuit, defStack));
  } catch {
    /* storage unavailable or full — autosave is best-effort, ignore */
  }
}

function clearSession() {
  if (autosaveTimer) {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

function loadSession() {
  try {
    return parseSession(localStorage.getItem(SESSION_KEY));
  } catch {
    return null; // storage unavailable
  }
}

async function restoreSession() {
  const data = loadSession();
  if (!data) return false;
  await loadCircuitData(data.circuit);
  // Reopen whatever subcircuit the user was editing (bottom-up).
  if (Array.isArray(data.defStack) && data.defStack.length) {
    for (const name of data.defStack) {
      if (circuit?.subcircuits?.[name]) enterDefEdit(name);
    }
    updateDefBar();
  }
  return true;
}

// -- propagation delays (opt-in) ---------------------------------------------
// Off by default: the engine then ignores every component's ``delay`` and
// settles instantly, exactly as it always has. Turning it on makes a
// component's output changes appear ``delay`` steps late, which is what makes
// ripple timing and hazards visible. The preference survives a reload.

const DELAYS_KEY = "digisim-delays";
let delaysOn = false;
try {
  delaysOn = localStorage.getItem(DELAYS_KEY) === "1";
} catch {
  /* storage unavailable — start with delays off */
}

function setDelaysOn(on) {
  delaysOn = !!on;
  try {
    localStorage.setItem(DELAYS_KEY, delaysOn ? "1" : "0");
  } catch {
    /* best-effort preference */
  }
  updateDelaysButton();
}

// Longest delay anywhere in the circuit, subcircuit bodies included: the
// number of steps a run needs before the slowest output has settled.
function maxDelayInCircuit() {
  if (!circuit) return 0;
  let max = 0;
  const scan = (components) => {
    for (const comp of components || []) {
      if (comp.delay > max) max = comp.delay;
    }
  };
  scan(circuit.components);
  for (const def of Object.values(circuit.subcircuits || {})) {
    scan(def.components);
  }
  return max;
}

function updateDelaysButton() {
  const btn = $("#delays");
  if (!btn) return;
  btn.textContent = delaysOn ? "Delays on" : "Delays off";
  btn.classList.toggle("on", delaysOn);
  btn.title = delaysOn
    ? "Outputs appear Delay steps after they change, so ripple timing and " +
      "hazards show up in the waveform. Click to settle instantly."
    : "Model each component's Delay in steps instead of settling instantly. " +
      "Set a Delay on a component in the inspector.";
}

async function refresh() {
  try {
    const result = await api("/api/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ steps: 0, delays: delaysOn }),
    });
    editor.setSignals(result.signals);
    renderInputs(result.inputs);
    renderOutputs(result.outputs, result.displays);
    $("#circuit-name").textContent = `${result.circuit_name} — t=${result.time}`;
  } catch (err) {
    showError(String(err.message || err));
  }
}

async function simulate(requestedSteps, extendForDelays = false) {
  let steps = Number(requestedSteps) || 0;
  if (delaysOn && extendForDelays) {
    // An output only becomes visible once its gate's delay has elapsed, so a
    // run shorter than the slowest delay would just show stale values.
    const needed = maxDelayInCircuit() + 1;
    if (steps < needed) {
      steps = needed;
      const field = $("#steps");
      if (field) field.value = String(steps);
      flash(
        `delays on — ran ${steps} step${steps === 1 ? "" : "s"} so the slowest output could settle`
      );
    }
  }
  try {
    const result = await api("/api/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ steps, delays: delaysOn }),
    });
    showError("");
    editor.setSignals(result.signals);
    renderOutputs(result.outputs, result.displays);
    renderWaveform(result.waveform);
    $("#circuit-name").textContent = `${result.circuit_name} — t=${result.time}`;
  } catch (err) {
    showError(String(err.message || err));
  }
}

async function resetSim() {
  try {
    const result = await api("/api/reset", { method: "POST" });
    showError("");
    editor.setSignals(result.signals);
    renderOutputs(result.outputs, result.displays);
    renderWaveform(result.waveform);
    $("#circuit-name").textContent = `${result.circuit_name} — t=${result.time}`;
  } catch (err) {
    showError(String(err.message || err));
  }
}

// -- loading circuits ---------------------------------------------------------

async function loadCircuitData(data, { undoable = false } = {}) {
  autoLayout(data);
  // Replacing the user's work is one undo step; a session restore starts fresh.
  if (undoable && circuit) editor.snapshot();
  else editor.resetHistory();
  circuit = data;
  defStack = [];
  editor.setCircuit(circuit);
  editor.fitToContent();
  updateDefBar();
  renderSubPalette();
  await persist();
  renderWaveform({ signals: [], samples: [] });
}

async function loadExample(name) {
  try {
    const data = await api(`/api/examples/${encodeURIComponent(name)}`);
    await openCircuit(data, name);
  } catch (err) {
    showError(String(err.message || err));
  }
}

async function newCircuit() {
  await loadCircuitData({ name: "Untitled", components: [], wires: [] }, { undoable: true });
}

// -- blocks: saved circuits as parts of a larger one ---------------------------

function hasWork() {
  return !!(circuit?.components?.length || Object.keys(circuit?.subcircuits || {}).length);
}

// "block", "replace" or "cancel".
function askHowToOpen(name) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "json-dialog";
    dialog.innerHTML = `
      <form method="dialog">
        <div class="json-dialog-title"></div>
        <p class="inspector-note">
          <b>Add as block</b> keeps your work and adds this as a part you can place
          and wire; its Input and Output components become the pins.
          <b>Replace</b> swaps out the whole canvas (Undo brings it back).
        </p>
        <div class="json-dialog-actions">
          <button value="cancel">Cancel</button>
          <button value="replace">Replace</button>
          <button value="block" class="json-dialog-load" autofocus>Add as block</button>
        </div>
      </form>`;
    dialog.querySelector(".json-dialog-title").textContent = `Open “${name}”`;
    document.body.appendChild(dialog);
    dialog.addEventListener("close", () => {
      const choice = dialog.returnValue || "cancel";
      dialog.remove();
      resolve(choice);
    });
    dialog.showModal();
  });
}

// Every way of bringing a circuit in (example, file, paste) goes through here.
// Resolves to false if the user cancelled or the block was rejected.
async function openCircuit(data, name) {
  const label = name || data?.name || "circuit";
  const choice = hasWork() ? await askHowToOpen(label) : "replace";
  if (choice === "cancel") return false;
  if (choice === "replace") {
    await loadCircuitData(data, { undoable: hasWork() });
    return true;
  }
  return addAsBlock(data, label);
}

async function addAsBlock(data, name) {
  autoLayout(data);
  for (const def of Object.values(data.subcircuits || {})) autoLayout(def);
  try {
    // Have the server check the block on its own before it joins the design;
    // persist() below puts the real circuit back.
    await api("/api/circuit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  } catch (err) {
    showError(`cannot add block: ${err.message || err}`);
    return false;
  }
  const result = hierarchyEdit((doc) => addBlock(doc, data, blockName(name)));
  if (!result.ok) {
    if (!defStack.length) await persist();
    return false;
  }
  editor.setPlacing("sub", result.name);
  const hidden = (data.components || []).some((c) =>
    ["switch_8", "led_8"].includes(c.type) || isDisplay(c.type)
  );
  const clocked = (data.components || []).some((c) => c.type === "clock");
  flash(
    `click the canvas to place ${result.name}` +
      (clocked ? " — wire a Clock to its clock pin" : "") +
      (hidden ? " (its switches, LEDs and displays stay inside the block)" : "")
  );
  return true;
}

// -- subcircuits (hierarchy) ---------------------------------------------------

function updateDefBar() {
  const bar = $("#def-bar");
  if (!bar) return;
  if (defStack.length) {
    bar.hidden = false;
    $("#def-name").textContent = defStack[defStack.length - 1];
  } else {
    bar.hidden = true;
  }
}

function renderSubPalette() {
  let section = document.querySelector("#palette .palette-subs");
  const names = Object.keys(circuit?.subcircuits || {});
  if (!names.length) {
    if (section) section.remove();
    return;
  }
  if (!section) {
    section = document.createElement("div");
    section.className = "palette-group palette-subs";
    const heading = document.createElement("span");
    heading.className = "palette-heading";
    heading.textContent = "Sub";
    section.appendChild(heading);
    const buttons = document.createElement("div");
    buttons.className = "palette-buttons";
    section.appendChild(buttons);
    $("#palette").appendChild(section);
  }
  const buttons = section.querySelector(".palette-buttons");
  buttons.innerHTML = "";
  for (const name of names) {
    const button = document.createElement("button");
    button.textContent = name;
    button.title = `Place ${name} (double-click an instance to edit its definition)`;
    button.onclick = () => editor.setPlacing("sub", name);
    buttons.appendChild(button);
  }
}

function enterDefEdit(name) {
  if (!circuit?.subcircuits?.[name]) {
    showError(`subcircuit "${name}" not found`);
    return;
  }
  if (editor.placingType) editor.setPlacing(null);
  defStack.push(name);
  editor.resetHistory();
  autoLayout(circuit.subcircuits[name]);
  editor.setCircuit(circuit.subcircuits[name]);
  editor.setSignals({});
  editor._clearSelection();
  showInspector(null);
  editor.fitToContent();
  updateDefBar();
  showError("");
  scheduleAutosave();
}

async function exitDefEdit() {
  defStack.pop();
  const target = defStack.length
    ? circuit.subcircuits[defStack[defStack.length - 1]]
    : circuit;
  editor.setCircuit(target);
  editor.resetHistory();
  updateDefBar();
  if (!defStack.length) {
    await persist(); // validates the whole circuit; reverts on error
    await refresh();
  }
  scheduleAutosave(); // remember which subcircuit (if any) is now open
}

async function deleteSubcircuit() {
  const name = defStack[defStack.length - 1];
  if (!window.confirm(`Delete subcircuit "${name}" and all of its instances?`)) {
    return;
  }
  defStack.pop();
  delete circuit.subcircuits[name];
  const strip = (scope) => {
    const gone = new Set(
      (scope.components || [])
        .filter((x) => x.type === "sub" && x.def === name)
        .map((x) => x.id)
    );
    scope.components = (scope.components || []).filter(
      (x) => !(x.type === "sub" && x.def === name)
    );
    scope.wires = (scope.wires || []).filter(
      (w) => !gone.has(w.from[0]) && !gone.has(w.to[0])
    );
  };
  strip(circuit);
  for (const def of Object.values(circuit.subcircuits || {})) strip(def);
  const target = defStack.length
    ? circuit.subcircuits[defStack[defStack.length - 1]]
    : circuit;
  editor.setCircuit(target);
  editor.resetHistory();
  updateDefBar();
  renderSubPalette();
  if (!defStack.length) {
    await persist();
    await refresh();
  }
  scheduleAutosave();
}

async function newSubcircuit() {
  if (!circuit) {
    showError("no circuit loaded");
    return;
  }
  let name = window.prompt("Subcircuit name:", "half_adder");
  if (!name) return;
  name = name.trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    showError("name must be letters, digits or _, starting with a letter");
    return;
  }
  circuit.subcircuits = circuit.subcircuits || {};
  if (circuit.subcircuits[name]) {
    showError(`subcircuit "${name}" already exists`);
    return;
  }
  circuit.subcircuits[name] = { components: [], wires: [] };
  enterDefEdit(name);
  renderSubPalette();
  scheduleAutosave();
}

// -- hierarchy editing ---------------------------------------------------------

// Runs one of hierarchy.js's operations through the editor, which applies it to
// a copy, records a single undo step for the whole document (a port rename
// reaches every scope, so undo has to as well), and persists. On failure the
// circuit is untouched and the reason is shown.
function hierarchyEdit(mutate) {
  const result = editor.applyDocumentEdit(mutate);
  if (!result.ok) {
    showError(result.error);
    return result;
  }
  showError("");
  if (editor.selected) showInspector(editor.selected);
  renderSubPalette();
  return result;
}

// Renaming a component, a port, or a whole definition is the same two-step
// prompt: ask for the new name, then let the operation validate it.
function promptName(title, current) {
  const answer = window.prompt(title, current);
  if (answer == null) return null;
  return answer.trim();
}

function renameDefinition() {
  const name = defStack[defStack.length - 1];
  if (!name) return;
  const wanted = promptName("Subcircuit name:", name);
  if (!wanted || wanted === name) return;
  const result = hierarchyEdit((doc) => renameSubcircuit(doc, name, wanted));
  if (result.ok) {
    // The bar and the autosaved session both track the definition by name.
    defStack[defStack.length - 1] = wanted;
    updateDefBar();
  }
}

function duplicateDefinition() {
  const name = defStack[defStack.length - 1];
  if (!name) return;
  const wanted = promptName("Name for the copy:", `${name}_copy`);
  if (!wanted) return;
  const result = hierarchyEdit((doc) => duplicateSubcircuit(doc, name, wanted));
  if (result.ok) flash(`copied ${name} as ${result.name} — place it from the Sub palette`);
}

function suggestDefName(ids) {
  const base = String(ids[0] || "").replace(/[_0-9]+$/, "");
  const root = /^[A-Za-z_][A-Za-z0-9_]*$/.test(base) ? base : "block";
  let name = `${root}_block`;
  let n = 2;
  while (circuit?.subcircuits?.[name]) name = `${root}_block${n++}`;
  return name;
}

// The way a flat drawing becomes a reusable part: select the components, name
// the block, and the wires that crossed its edge turn into named ports.
function encapsulateSelection() {
  const ids = editor.selectedComponentIds();
  if (!ids.length) {
    showError("select the components to encapsulate first");
    return;
  }
  const wanted = promptName(
    `Encapsulate ${ids.length} component${ids.length > 1 ? "s" : ""} as subcircuit:`,
    suggestDefName(ids)
  );
  if (!wanted) return;
  const scope = defStack.length ? defStack[defStack.length - 1] : null;
  const result = hierarchyEdit((doc) => encapsulate(doc, ids, wanted, { scope }));
  if (result.ok) {
    editor._clearSelection();
    editor.selected = { kind: "component", id: result.instanceId };
    editor.selection = new Set(["c:" + result.instanceId]);
    editor.render();
    showInspector(editor.selected);
    editor.fitToContent();
    flash(
      `${wanted}: ports ${result.ports.in.join(", ")} | ${result.ports.out.join(", ")} — ` +
        "double-click the instance to edit it"
    );
  }
}

function updateEncapsulateButton() {
  const button = $("#encapsulate");
  if (button) button.disabled = !editor?.selectedComponentIds().length;
}

// -- panels ---------------------------------------------------------------------

function renderInputs(inputs) {
  const box = $("#inputs");
  // Rebuilt wholesale on every simulation, so hold the place of a focused bit
  // button or numeric field: keyboard users must be able to tab to a bit and
  // flip it with Space repeatedly.
  const focusKey = box.contains(document.activeElement)
    ? document.activeElement.dataset.focusKey
    : null;
  box.innerHTML = "";
  if (!inputs.length) {
    box.className = "placeholder";
    box.textContent = "no inputs";
    return;
  }
  box.className = "";
  for (const input of inputs) {
    const row = document.createElement("div");
    row.className = "input-row";
    const label = document.createElement("label");
    label.textContent = input.label;
    let control;
    if ((input.width ?? 1) > 1) {
      // Bus: individual bit buttons plus the numeric field. Bits read MSB on the
      // left, the way a binary number is written, so the row matches the split
      // pins of a Split component and the b3..b0 labels in waveforms.
      row.append(label, makeBits(input), makeBusValue(input));
    } else {
      control = document.createElement("input");
      control.type = "checkbox";
      control.checked = Boolean(input.value);
      control.onchange = () => toggleInput(input.id, control.checked);
      row.append(label, control);
    }
    box.appendChild(row);
  }
  if (focusKey) {
    // Compared in JS rather than through a selector: component ids come from
    // imported JSON and are not restricted to identifier characters.
    const next = [...box.querySelectorAll("[data-focus-key]")].find(
      (el) => el.dataset.focusKey === focusKey,
    );
    next?.focus();
  }
}

// One clickable button per bit, MSB first. Values are masked to the width
// before drawing (bits.js), so what is displayed is what the engine holds.
function makeBits(input) {
  const width = bitWidth(input.width);
  const bits = busBits(input.value, width);
  const labels = bitLabels(width);
  const group = document.createElement("div");
  group.className = "bits";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", `${input.label} bits`);
  bits.forEach((on, position) => {
    const index = labels[position];
    const bit = document.createElement("button");
    bit.type = "button";
    bit.className = `bit${on ? " bit-on" : ""}`;
    bit.textContent = String(on);
    bit.dataset.focusKey = `${input.id}#bit${index}`;
    bit.title = `bit ${index} (place value ${2 ** index}) — ${on ? "high" : "low"}, click to toggle`;
    bit.onclick = () => toggleInputBit(input.id, index, width);
    group.appendChild(bit);
  });
  return group;
}

// Toggles read the live local value rather than the one this row was rendered
// from: the row is only refreshed when the simulation answers, so a second
// click made before that answer lands must still see the first click.
async function toggleInputBit(inputId, index, width) {
  const scope = editor?.circuit ?? circuit;
  const comp = scope?.components?.find((c) => c.id === inputId);
  await toggleInput(inputId, toggleBit(comp ? comp.value : 0, index, width));
}

function makeBusValue(input) {
  const control = document.createElement("input");
  control.type = "number";
  control.min = "0";
  control.max = String(maxValue(input.width));
  control.value = input.value;
  control.className = "bus-value";
  control.dataset.focusKey = `${input.id}#value`;
  control.title = `${bitWidth(input.width)}-bit value, 0–${maxValue(input.width)}`;
  control.onchange = () => toggleInput(input.id, Number(control.value) || 0);
  return control;
}

async function toggleInput(inputId, value) {
  // Update the local circuit(s) too so the editor ghost/state stays in sync. The
  // canvas scope and the document are normally one object, but undo/redo can
  // leave them as two until the next persist, so write to both.
  for (const scope of new Set([circuit, editor?.circuit])) {
    const comp = scope?.components?.find((c) => c.id === inputId);
    if (comp) comp.value = value;
  }
  try {
    const result = await api("/api/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ steps: 0, inputs: { [inputId]: value }, delays: delaysOn }),
    });
    showError("");
    editor.setSignals(result.signals);
    renderInputs(result.inputs);
    renderOutputs(result.outputs, result.displays);
    // The inspector has its own Value field for the same component; refresh it so
    // the two controls never disagree. Guarded by defStack because the panel
    // always drives the top-level circuit, while the inspector shows whatever the
    // canvas is on — a same-named component inside a definition is another object.
    if (!defStack.length && editor.selected?.kind === "component" && editor.selected.id === inputId) {
      showInspector(editor.selected);
    }
    scheduleAutosave();
  } catch (err) {
    showError(String(err.message || err));
  }
}

function formatValue(value) {
  if (typeof value === "number") {
    return `${value} (0x${value.toString(16)})`;
  }
  return value ? "1" : "0";
}

// A small SVG copy of a display's digit for the I/O Status panel.
function segmentDigit(segments) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${SEGMENT_BOX.w} ${SEGMENT_BOX.h}`);
  svg.setAttribute("class", "seg-digit");
  svg.setAttribute("role", "img");
  const lit = SEGMENT_NAMES.filter((name) => segments[name]);
  svg.setAttribute("aria-label", `lit segments: ${lit.join(" ") || "none"}${segments.dp ? ", decimal point" : ""}`);
  for (const name of SEGMENT_NAMES) {
    const [x1, y1, x2, y2] = SEGMENT_LINES[name];
    const line = document.createElementNS(ns, "line");
    for (const [key, v] of Object.entries({ x1, y1, x2, y2 })) line.setAttribute(key, v);
    line.setAttribute("stroke", segments[name] ? SEGMENT_ON : SEGMENT_OFF);
    line.setAttribute("stroke-width", "1.3");
    line.setAttribute("stroke-linecap", "round");
    svg.appendChild(line);
  }
  const dot = document.createElementNS(ns, "circle");
  for (const [key, v] of Object.entries({ cx: DP_DOT.x, cy: DP_DOT.y, r: DP_DOT.r })) {
    dot.setAttribute(key, v);
  }
  dot.setAttribute("fill", segments.dp ? SEGMENT_ON : SEGMENT_OFF);
  svg.appendChild(dot);
  return svg;
}

// Eight dots mirroring an LED bank, b7 on the left.
function ledRow(leds) {
  const row = document.createElement("span");
  row.className = "led-row";
  row.setAttribute("role", "img");
  const bits = Object.values(leds);
  row.setAttribute("aria-label", `LEDs ${bits.map(Number).join("")}`);
  for (const lit of bits) {
    const dot = document.createElement("span");
    dot.style.background = lit ? SEGMENT_ON : SEGMENT_OFF;
    row.appendChild(dot);
  }
  return row;
}

function renderOutputs(outputs, displays = []) {
  const table = $("#outputs");
  table.innerHTML = "";
  if (!outputs.length && !displays.length) {
    const row = table.insertRow();
    const cell = row.insertCell();
    cell.colSpan = 2;
    cell.className = "placeholder";
    cell.textContent = "no outputs";
    return;
  }
  const head = table.insertRow();
  head.insertCell().textContent = "Name";
  head.insertCell().textContent = "Value";
  for (const out of outputs) {
    const row = table.insertRow();
    row.insertCell().textContent = out.label;
    const value = row.insertCell();
    value.textContent = formatValue(out.value);
    value.className = out.value ? "sig-high" : "sig-low";
  }
  for (const display of displays) {
    const row = table.insertRow();
    const name = row.insertCell();
    name.textContent = display.label;
    if (display.leds) {
      row.insertCell().append(ledRow(display.leds), formatValue(display.value));
      continue;
    }
    const tag = document.createElement("small");
    tag.className = "display-tag";
    tag.textContent = DISPLAY_TAG[display.type];
    name.appendChild(tag);
    row.insertCell().appendChild(segmentDigit(display.segments));
  }
}

function renderWaveform(waveform) {
  waveView.setData(waveform.signals, waveform.samples);
}

// -- truth table ---------------------------------------------------------------

function renderTruth(data) {
  const box = $("#truth-table");
  box.innerHTML = "";
  const table = document.createElement("table");
  const head = table.insertRow();
  for (const input of data.inputs) head.insertCell().textContent = input.label;
  for (const output of data.outputs) {
    const cell = head.insertCell();
    cell.textContent = output.label;
    cell.className = "truth-out";
  }
  for (const row of data.rows) {
    const tr = table.insertRow();
    const index = data.rows.indexOf(row);
    const nIn = data.inputs.length;
    for (let k = 0; k < nIn; k++) {
      const bit = (index >> (nIn - 1 - k)) & 1;
      const cell = tr.insertCell();
      cell.textContent = bit ? "1" : "0";
      cell.className = bit ? "sig-high" : "sig-low";
    }
    for (const [i, value] of row.entries()) {
      const cell = tr.insertCell();
      const width = data.outputs[i]?.width ?? 1;
      cell.textContent = width > 1 ? formatValue(value) : value ? "1" : "0";
      cell.className = value ? "sig-high" : "sig-low truth-out";
    }
  }
  box.appendChild(table);
}

function showDataTab(tab) {
  $("#waveform").hidden = tab !== "waveform";
  $("#truth-table").hidden = tab !== "truth";
  $("#tab-waveform").classList.toggle("active", tab === "waveform");
  $("#tab-truth").classList.toggle("active", tab === "truth");
}

async function showTruthTable() {
  try {
    const data = await api("/api/truth-table", { method: "POST" });
    showError("");
    renderTruth(data);
    showDataTab("truth");
    if (panel.collapsed) setPanelCollapsed(false); // asked to see it, so show it
  } catch (err) {
    showError(String(err.message || err));
  }
}

// -- save / load ---------------------------------------------------------------

function exportCircuit() {
  if (!circuit) {
    showError("no circuit loaded");
    return;
  }
  const blob = new Blob([JSON.stringify(circuit, null, 2)], {
    type: "application/json",
  });
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(blob);
  const slug = (circuit.name || "circuit")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_");
  anchor.download = `${slug}.json`;
  anchor.click();
  URL.revokeObjectURL(anchor.href);
}

async function importCircuit(file) {
  await loadCircuitJson(await file.text(), "import failed", file.name.replace(/\.json$/i, ""));
}

// Parse a JSON string as a circuit and load it (shared by Paste and Import).
// `label` prefixes the error message so callers can say where it came from.
async function loadCircuitJson(text, label = "invalid circuit JSON", name) {
  try {
    const data = JSON.parse(text);
    if (!Array.isArray(data?.components)) throw new Error("no components list");
    showError("");
    return await openCircuit(data, name);
  } catch (err) {
    showError(`${label}: ${err.message || err}`);
    return false;
  }
}

async function copyCircuitJson() {
  if (!circuit) {
    showError("no circuit loaded");
    return;
  }
  const text = JSON.stringify(circuit, null, 2);
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false; // permission denied / document not focused — try fallback
  }
  if (!ok) ok = legacyCopy(text);
  if (ok) {
    showError("");
    flash("Circuit JSON copied to clipboard");
  } else {
    showError("couldn't reach the clipboard — use Export to save a file");
  }
}

function legacyCopy(text) {
  // Fallback for non-secure origins (e.g. a LAN IP) where the async
  // clipboard API is unavailable.
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.top = "-1000px";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

async function pasteCircuitJson() {
  let text = "";
  try {
    if (navigator.clipboard && navigator.clipboard.readText) {
      text = await navigator.clipboard.readText();
    }
  } catch {
    text = ""; // denied / unavailable — fall through to the paste dialog
  }
  if (text && text.trim()) {
    if (await loadCircuitJson(text, "clipboard is not valid circuit JSON")) {
    }
  } else {
    openPasteDialog(); // empty or blocked: let the user paste by hand
  }
}

function openPasteDialog() {
  const dialog = document.createElement("dialog");
  dialog.className = "json-dialog";
  dialog.innerHTML = `
    <form method="dialog">
      <div class="json-dialog-title">Paste circuit JSON</div>
      <textarea class="json-dialog-text" rows="12" spellcheck="false"
        placeholder='Paste circuit JSON here, e.g. {"name": …, "components": […], "wires": […]}'></textarea>
      <div class="json-dialog-actions">
        <button value="cancel">Cancel</button>
        <button value="load" class="json-dialog-load" formnovalidate>Load</button>
      </div>
    </form>`;
  document.body.appendChild(dialog);
  const ta = dialog.querySelector("textarea");
  dialog.addEventListener("close", () => {
    const text = ta.value;
    const loaded = dialog.returnValue === "load";
    dialog.remove();
    if (loaded && text.trim()) loadCircuitJson(text, "pasted text is not valid circuit JSON");
  });
  dialog.showModal();
  ta.focus();
}

// -- inspector --------------------------------------------------------------------

function showInspector(selection) {
  const box = $("#inspector");
  if (!selection || !circuit) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.innerHTML = "";

  if (selection.kind === "component") {
    // Look in the scope the canvas is editing: while a definition is open its
    // components live in circuit.subcircuits, not on the document itself, and
    // without this the inspector stays empty inside a definition.
    const scope = editor?.circuit || circuit;
    const comp = scope.components.find((c) => c.id === selection.id);
    if (!comp) {
      box.hidden = true;
      return;
    }
    const title = document.createElement("div");
    title.className = "inspector-title";
    title.textContent = comp.type;
    box.appendChild(title);
    if (isDisplay(comp.type)) {
      title.textContent = DISPLAY_TAG[comp.type];
      const note = document.createElement("p");
      note.className = "inspector-note";
      note.textContent = DISPLAY_NOTE[comp.type];
      box.appendChild(note);
    }

    // A definition's ports *are* its input/output components, and the component
    // id is the pin name that appears on every instance — so this field, not
    // Label, is what names a port. Renaming rewrites the wires inside the
    // definition and every instance wire elsewhere in the design.
    if (isPort(comp)) {
      const inDef = defStack.length > 0;
      const portRow = document.createElement("label");
      portRow.className = "inspector-row";
      const portText = document.createElement("span");
      portText.textContent = inDef ? "Port" : "Name";
      const portInput = document.createElement("input");
      portInput.type = "text";
      portInput.value = comp.id;
      portInput.title = inDef
        ? "Port name — this is the pin name on every instance of the subcircuit"
        : "Component name — how this pad is labelled in the waveform panel";
      portInput.onchange = () => {
        const wanted = portInput.value.trim();
        if (!wanted || wanted === comp.id) {
          portInput.value = comp.id;
          return;
        }
        const oldId = comp.id;
        const defName = defStack.length ? defStack[defStack.length - 1] : null;
        const result = hierarchyEdit((doc) => renameComponent(doc, defName, oldId, wanted));
        if (!result.ok) {
          portInput.value = oldId; // rejected: put the truth back
          return;
        }
        // The selection tracked the old id, which no longer exists; keep the
        // same component selected so the inspector stays open on its new name.
        editor.selected = { kind: "component", id: wanted };
        editor.selection = new Set(["c:" + wanted]);
        showInspector(editor.selected);
        editor.render();
      };
      portRow.append(portText, portInput);
      box.appendChild(portRow);
    }

    const labelRow = document.createElement("label");
    labelRow.className = "inspector-row";
    const labelText = document.createElement("span");
    labelText.textContent = "Label";
    const labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.value = comp.label || comp.id;
    labelInput.onchange = () => {
      editor.snapshot();
      comp.label = labelInput.value;
      persist();
    };
    labelRow.append(labelText, labelInput);
    box.appendChild(labelRow);

    if (comp.type === "input" || comp.type === "constant" || comp.type === "output") {
      const widthRow = document.createElement("label");
      widthRow.className = "inspector-row";
      const widthSpan = document.createElement("span");
      widthSpan.textContent = "Width";
      const widthInput = document.createElement("input");
      widthInput.type = "number";
      widthInput.min = "1";
      widthInput.max = "32";
      widthInput.value = comp.width ?? 1;
      widthInput.onchange = () => {
        editor.snapshot();
        comp.width = Math.min(32, Math.max(1, Number(widthInput.value) || 1));
        persist();
      };
      widthRow.append(widthSpan, widthInput);
      box.appendChild(widthRow);
    }

    if (["input", "constant", "switch_8"].includes(comp.type)) {
      const row = document.createElement("label");
      row.className = "inspector-row";
      const span = document.createElement("span");
      span.textContent = "Value";
      const input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.value = comp.value ?? 0;
      input.onchange = () => {
        editor.snapshot();
        comp.value = Math.max(0, Number(input.value) || 0);
        persist();
      };
      row.append(span, input);
      box.appendChild(row);
    }

    if (
      ["merge", "split", "not_n", "and_n", "or_n", "xor_n", "adder", "mux", "dmux"].includes(
        comp.type
      )
    ) {
      const row = document.createElement("label");
      row.className = "inspector-row";
      const span = document.createElement("span");
      span.textContent = "Bits";
      const input = document.createElement("input");
      input.type = "number";
      input.min = "1";
      input.max = "32";
      input.value = comp.bits ?? 4;
      input.onchange = () => {
        editor.snapshot();
        comp.bits = Math.min(32, Math.max(1, Number(input.value) || 4));
        persist();
      };
      row.append(span, input);
      box.appendChild(row);
    }

    // Propagation delay in steps. Only meaningful for something that computes
    // an output from an input, so sources and the output pad are left out.
    // Inert until the toolbar Delays toggle is on.
    if (!["input", "constant", "clock", "output", "switch_8", "led_8"].includes(comp.type) && !isDisplay(comp.type)) {
      const row = document.createElement("label");
      row.className = "inspector-row";
      const span = document.createElement("span");
      span.textContent = "Delay";
      const input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.max = "64";
      input.value = comp.delay ?? 0;
      input.title =
        "Steps before this component's output shows a change (0 = instant). " +
        "Only applied while the toolbar Delays toggle is on.";
      input.onchange = () => {
        editor.snapshot();
        const delay = Math.min(64, Math.max(0, Math.trunc(Number(input.value) || 0)));
        if (delay) comp.delay = delay;
        else delete comp.delay; // keep the saved JSON clean
        input.value = String(delay);
        persist();
      };
      row.append(span, input);
      box.appendChild(row);
    }

    if (comp.type === "clock") {
      const row = document.createElement("label");
      row.className = "inspector-row";
      const span = document.createElement("span");
      span.textContent = "Period";
      const input = document.createElement("input");
      input.type = "number";
      input.min = "2";
      input.value = comp.period ?? 4;
      input.onchange = () => {
        editor.snapshot();
        comp.period = Math.max(2, Number(input.value) || 2);
        persist();
      };
      row.append(span, input);
      box.appendChild(row);
    }

    if (comp.type === "sub") {
      const row = document.createElement("label");
      row.className = "inspector-row";
      const span = document.createElement("span");
      span.textContent = "Subcircuit";
      const text = document.createElement("span");
      text.textContent = comp.def || "?";
      row.append(span, text);
      box.appendChild(row);
      const edit = document.createElement("button");
      edit.textContent = "Edit subcircuit";
      edit.onclick = () => enterDefEdit(comp.def);
      box.appendChild(edit);
    }

    const del = document.createElement("button");
    del.className = "inspector-delete";
    del.textContent = "Delete";
    del.onclick = () => editor.deleteSelected();
    box.appendChild(del);
  } else if (selection.kind === "wire") {
    // Index into the scope on the canvas, not the document (see above).
    const wire = (editor?.circuit || circuit).wires[selection.index];
    const title = document.createElement("div");
    title.className = "inspector-title";
    title.textContent = wire
      ? `${wire.from[0]}.${wire.from[1]} → ${wire.to[0]}.${wire.to[1]}`
      : "wire";
    box.appendChild(title);
    const del = document.createElement("button");
    del.className = "inspector-delete";
    del.textContent = "Delete";
    del.onclick = () => editor.deleteSelected();
    box.appendChild(del);
  } else if (selection.kind === "multi") {
    const comps = editor.selectedComponentIds().length;
    const wires = editor.selectedWireIndices().length;
    const title = document.createElement("div");
    title.className = "inspector-title";
    const parts = [];
    if (comps) parts.push(`${comps} component${comps > 1 ? "s" : ""}`);
    if (wires) parts.push(`${wires} wire${wires > 1 ? "s" : ""}`);
    title.textContent = `${parts.join(" and ")} selected`;
    box.appendChild(title);
    const hint = document.createElement("div");
    hint.className = "inspector-row";
    hint.textContent = "Drag one to move all; use the align bar.";
    box.appendChild(hint);
    const del = document.createElement("button");
    del.className = "inspector-delete";
    del.textContent = "Delete all";
    del.onclick = () => editor.deleteSelected();
    box.appendChild(del);
  }
}

// -- init --------------------------------------------------------------------------

function buildPalette() {
  const palette = $("#palette");
  for (const group of PALETTE) {
    const section = document.createElement("div");
    section.className = "palette-group";
    const heading = document.createElement("span");
    heading.className = "palette-heading";
    heading.textContent = group.group;
    section.appendChild(heading);
    const buttons = document.createElement("div");
    buttons.className = "palette-buttons";
    for (const [type, label] of group.items) {
      const button = document.createElement("button");
      button.textContent = label;
      button.title = DISPLAY_NOTE[type] ?? `Place ${label}`;
      button.onclick = () => editor.setPlacing(type);
      buttons.appendChild(button);
    }
    section.appendChild(buttons);
    palette.appendChild(section);
  }
}

function updateGateStyleButton() {
  const btn = $("#gate-style");
  if (btn) {
    btn.textContent = editor.gateStyle === "shapes" ? "Shapes" : "ANSI boxes";
    btn.title =
      "ANSI/IEEE Std 91 gate symbols: currently " +
      (editor.gateStyle === "shapes"
        ? "distinctive shapes — click for ANSI boxes"
        : "ANSI boxes — click for distinctive shapes");
  }
}

function updateAlignBar() {
  const bar = $("#align-bar");
  if (!bar) return;
  const n = editor.selectedComponentIds().length;
  bar.hidden = n < 2;
  for (const btn of bar.querySelectorAll("[data-align]")) {
    if (btn.dataset.align === "distx" || btn.dataset.align === "disty") {
      btn.disabled = n < 3;
    }
  }
}

// -- bottom panel size ---------------------------------------------------------
// The waveform / truth-table panel can be grown: drag the handle between it and
// the canvas, or expand it to the ceiling with the button (Alt+W). Only the
// normal height is remembered — "expanded" means "as tall as this window
// currently allows", so it stays sensible when the window itself is resized.
// Limits, parsing and clamping live in session.js.

const panel = { height: PANEL_DEFAULT_HEIGHT, expanded: false, collapsed: false };

// The canvas needs a working minimum, and the panel can never take more than
// what is left after the fixed chrome above it. Keep CANVAS_FLOOR in step with
// #canvas-wrap's min-height in styles.css; without this ceiling the fraction
// in session.js pushed the page into scrolling instead of shrinking the canvas.
const CANVAS_FLOOR = 180;

function panelCeiling() {
  const vh = window.innerHeight || 800;
  let chrome = 0;
  for (const sel of ["header", "#toolbar", "#bottom-bar"]) {
    const el = document.querySelector(sel);
    if (el) chrome += el.getBoundingClientRect().height;
  }
  return vh - chrome - CANVAS_FLOOR - 28; // 28: #bottom's vertical padding
}

function panelHeight() {
  const vh = window.innerHeight || 800;
  const cap = panelCeiling();
  return panel.expanded
    ? expandedPanelHeight(vh, cap)
    : clampPanelHeight(panel.height, vh, cap);
}

function applyPanel() {
  document.documentElement.style.setProperty("--bottom-h", `${panelHeight()}px`);
  const btn = $("#panel-expand");
  if (btn) {
    const on = panel.expanded;
    btn.setAttribute("aria-expanded", String(on));
    btn.innerHTML = on ? "&#x2921;" : "&#x2922;"; // squeeze / expand arrows
    btn.title = on ? "Restore panel (Alt+W)" : "Expand panel (Alt+W)";
  }
  $("#bottom").hidden = panel.collapsed;
  const collapse = $("#panel-collapse");
  if (collapse) {
    const hidden = panel.collapsed;
    collapse.setAttribute("aria-expanded", String(!hidden));
    collapse.textContent = hidden ? "▴ Show panels" : "▾ Hide panels";
    collapse.title = hidden ? "Show panels (Alt+B)" : "Hide panels (Alt+B)";
  }
  const handle = $("#bottom-resize");
  if (handle) {
    handle.dataset.collapsed = String(panel.collapsed);
    const { min, max } = panelLimits(window.innerHeight || 800, panelCeiling());
    handle.setAttribute("aria-valuemin", String(min));
    handle.setAttribute("aria-valuemax", String(max));
    handle.setAttribute("aria-valuenow", String(panelHeight()));
  }
  editor.resize(); // the canvas box just changed height
  // Fitted waveform rows are sized from the panel's viewport, so a panel resize
  // has to re-solve them; the container's ResizeObserver will not fire because
  // the waveform is content-height and its width did not change.
  waveView?.render();
}

function savePanel() {
  try {
    localStorage.setItem(PANEL_KEY, serializePanel(panel));
  } catch {
    // Full or unavailable storage: the panel still works, it is just not
    // remembered next time — the same trade-off as the autosave session.
  }
}

function restorePanel() {
  let stored = null;
  try {
    stored = parsePanel(localStorage.getItem(PANEL_KEY));
  } catch {
    stored = null;
  }
  if (stored) {
    panel.height = stored.height;
    panel.expanded = stored.expanded;
    panel.collapsed = stored.collapsed;
  }
  applyPanel();
}

function setPanelExpanded(on) {
  // Asking to expand a hidden panel means "show it, big", not a toggle of a
  // state nobody can see.
  panel.expanded = panel.collapsed || !!on;
  panel.collapsed = false;
  applyPanel();
  savePanel();
}

function setPanelCollapsed(on) {
  panel.collapsed = !!on;
  applyPanel();
  savePanel();
}

function wirePanelResize() {
  const handle = $("#bottom-resize");
  if (!handle) return;

  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      handle.setPointerCapture?.(e.pointerId); // keeps the drag alive off-element
    } catch {
      /* synthetic events can carry an inactive pointer id; the drag still works */
    }
    const startY = e.clientY;
    const startHeight = panelHeight();
    document.body.classList.add("panel-dragging");
    const move = (ev) => {
      panel.expanded = false; // taking over manually
      // Dragging up grows the panel.
      panel.height = clampPanelHeight(
        startHeight - (ev.clientY - startY),
        window.innerHeight,
        panelCeiling()
      );
      applyPanel();
    };
    const stop = () => {
      document.body.classList.remove("panel-dragging");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      savePanel(); // once, at the end — not on every frame
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  });

  handle.addEventListener("dblclick", () => {
    panel.expanded = false;
    panel.height = PANEL_DEFAULT_HEIGHT;
    applyPanel();
    savePanel();
  });

  // The handle is focusable, so the panel is resizable without a mouse:
  // arrows nudge, Shift nudges further, Home resets, Enter toggles expanded.
  handle.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 60 : 20;
    let handled = true;
    const clamp = (h) => clampPanelHeight(h, window.innerHeight, panelCeiling());
    // Read the visible height *before* dropping out of expanded, otherwise the
    // nudge would start from the stored height and jump.
    const current = panelHeight();
    if (e.key === "ArrowUp") {
      panel.expanded = false;
      panel.height = clamp(current + step);
    } else if (e.key === "ArrowDown") {
      panel.expanded = false;
      panel.height = clamp(current - step);
    } else if (e.key === "Home") {
      panel.expanded = false;
      panel.height = clamp(PANEL_DEFAULT_HEIGHT);
    } else if (e.key === "Enter" || e.key === " ") {
      setPanelExpanded(!panel.expanded);
    } else {
      handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation(); // Space belongs to the handle, not the editor's pan
      applyPanel();
      savePanel();
    }
  });

  $("#panel-expand").onclick = () => setPanelExpanded(!panel.expanded);
  $("#panel-collapse").onclick = () => setPanelCollapsed(!panel.collapsed);

  // All chrome shortcuts live in this one handler, so a key can never be
  // claimed twice and conflicts are visible in a single read.
  window.addEventListener("keydown", (e) => {
    const tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    const key = (e.key || "").toLowerCase();
    if (e.altKey && !e.ctrlKey && !e.metaKey && key === "w") {
      e.preventDefault();
      setPanelExpanded(!panel.expanded);
    } else if (e.altKey && !e.ctrlKey && !e.metaKey && key === "b") {
      e.preventDefault();
      setPanelCollapsed(!panel.collapsed);
    } else if (e.altKey && !e.ctrlKey && !e.metaKey && key === "e") {
      e.preventDefault();
      setExamplesCollapsed(!examplesBar.collapsed);
    } else if (e.shiftKey && !e.ctrlKey && !e.metaKey && key === "f") {
      // Resizing the panel can push the circuit out of the canvas, so getting
      // it all back in view has to be one keystroke away.
      e.preventDefault();
      editor.fitToContent();
    }
  });

  // Resizing the window moves the ceiling, so re-apply to stay inside limits.
  window.addEventListener("resize", applyPanel);
}

// -- examples bar --------------------------------------------------------------
// A dozen bundled examples wrap the bar to two rows, which is a lot of canvas to
// spend on something used occasionally. It collapses to a small pill, remembered
// per browser; the hidden list also leaves the tab order. _overlayInsets() reads
// the bar's height from the DOM, so Fit gives the space back automatically.

const examplesBar = { collapsed: false };

function applyExamplesBar() {
  const bar = $("#examples-bar");
  const list = $("#examples");
  const toggle = $("#examples-toggle");
  if (!bar || !list || !toggle) return;
  const collapsed = examplesBar.collapsed;
  list.hidden = collapsed;
  bar.dataset.collapsed = String(collapsed); // styling hook for the tight pill
  // The chevron and label live inside this button, so aria-expanded and the CSS
  // rotation are all that changes — no text to rewrite.
  toggle.setAttribute("aria-expanded", String(!collapsed));
  toggle.title = collapsed ? "Show examples (Alt+E)" : "Collapse examples (Alt+E)";
}

function saveExamplesBar() {
  try {
    localStorage.setItem(EXAMPLES_KEY, serializeExamples(examplesBar));
  } catch {
    // Full or unavailable storage: the bar still collapses, it is just not
    // remembered next time — the same trade-off as the autosave session.
  }
}

function restoreExamplesBar() {
  let stored = null;
  try {
    stored = parseExamples(localStorage.getItem(EXAMPLES_KEY));
  } catch {
    stored = null;
  }
  if (stored) examplesBar.collapsed = stored.collapsed;
  applyExamplesBar(); // before the list is fetched, so there is no flash of it
}

function setExamplesCollapsed(on) {
  examplesBar.collapsed = !!on;
  applyExamplesBar();
  saveExamplesBar();
}

function wireExamplesBar() {
  const toggle = $("#examples-toggle");
  if (toggle) toggle.onclick = () => setExamplesCollapsed(!examplesBar.collapsed);
}

// -- waveform rows -------------------------------------------------------------
// Eighty signals at 26px a row is 2100px of canvas — about 6% of the traces on
// screen at a time, and 2000px of scrolling for the rest. Rows can be compressed
// to fit the panel ("Fit rows") or with Ctrl+wheel, and which is remembered.
// The stored form is session.js's; waves.js clamps the height it actually draws.

const wavePrefs = { laneH: WAVE_LANE_H_DEFAULT, fitted: false };

function updateWaveFitButton() {
  const btn = $("#wave-fit");
  if (btn) btn.setAttribute("aria-pressed", String(wavePrefs.fitted));
}

function saveWavePrefs() {
  try {
    localStorage.setItem(WAVE_KEY, serializeWave(wavePrefs));
  } catch {
    // Full or unavailable storage: rows still zoom, they are just not remembered.
  }
}

function restoreWavePrefs() {
  let stored = null;
  try {
    stored = parseWave(localStorage.getItem(WAVE_KEY));
  } catch {
    stored = null;
  }
  if (stored) {
    wavePrefs.laneH = stored.laneH;
    wavePrefs.fitted = stored.fitted;
  }
  // Apply before persisting, so restoring does not write the value straight back.
  if (wavePrefs.fitted) waveView.fitRows();
  else waveView.setLaneHeight(wavePrefs.laneH);
  updateWaveFitButton();
  waveView.onLaneH = (laneH, fitted) => {
    wavePrefs.laneH = laneH;
    wavePrefs.fitted = fitted;
    updateWaveFitButton();
    saveWavePrefs();
  };
  // Rows have a legible floor, so "show all 80 traces" sometimes means the panel
  // has to grow instead. The view measures how far it overhangs the panel, so
  // this is exact; if the window cannot pay for it, say so rather than silently
  // leaving traces below the fold.
  waveView.onNeedHeight = (deficitPx, count) => {
    const before = panelHeight();
    const want = clampPanelHeight(before + deficitPx + 2, window.innerHeight, panelCeiling());
    const givable = Math.max(0, want - before);
    if (givable > 0) {
      panel.expanded = false;
      panel.height = want;
      applyPanel(); // re-renders the waveform, which re-solves the fitted rows
      savePanel();
    }
    // Grow as far as the window allows, then say honestly if that was not enough
    // rather than leaving traces below the fold in silence.
    if (deficitPx > givable + 2) {
      flash(
        `${count} traces need ${Math.round(deficitPx)}px more panel than this window can give ` +
          `(${Math.round(givable)}px). Make the window taller, or tick fewer traces.`
      );
    }
  };
}

function wireWaveRows() {
  const btn = $("#wave-fit");
  if (!btn) return;
  btn.onclick = () => {
    if (waveView.fitted) waveView.resetRows();
    else waveView.fitRows();
  };
}

// -- quit ---------------------------------------------------------------------
// Closing the tab leaves the program running, and the Windows binary has no
// window of its own to close. The button only shows when the server can stop.

async function wireQuit() {
  try {
    const info = await api("/api/info");
    $("#quit").hidden = !info.can_quit;
  } catch {
    return; // no info, no button
  }
  $("#quit").onclick = quitApp;
}

async function quitApp() {
  if (!window.confirm("Quit digisim?")) return;
  saveSession();
  try {
    await api("/api/quit", { method: "POST", headers: { "X-Digisim": "quit" } });
  } catch (err) {
    showError(String(err.message || err));
    return;
  }
  const done = document.createElement("p");
  done.className = "stopped";
  done.textContent = "digisim has stopped. You can close this tab.";
  document.body.replaceChildren(done);
}

async function init() {
  editor = new Editor($("#canvas"), {
    onStateChange: persist,
    onSelect: showInspector,
    onWidthMismatch: (a, b, wa, wb) =>
      showError(
        `cannot connect ${a.comp.id}.${a.pin} (${wa}-bit) to ${b.comp.id}.${b.pin} (${wb}-bit): widths differ`
      ),
    onEditDef: enterDefEdit,
    onSwitch: (id, value) => {
      // The simulation drives the top-level circuit only; inside a definition
      // a switch is just an edit to that definition.
      if (!defStack.length) return toggleInput(id, value);
      editor.snapshot();
      editor.circuit.components.find((c) => c.id === id).value = value;
      editor.render();
      persist();
    },
    onHistoryChange: (canUndo, canRedo) => {
      $("#undo").disabled = !canUndo;
      $("#redo").disabled = !canRedo;
    },
    onSelectionChange: () => {
      updateAlignBar();
      updateEncapsulateButton();
    },
  });
  // Whole-document view for undo and for hierarchy edits: while a definition is
  // open the canvas edits an object *inside* `circuit`, so the editor needs the
  // app to say where the document is and to re-point the canvas at it.
  editor.setDocumentAccess({
    get: () => {
      if (defStack.length) {
        circuit.subcircuits = circuit.subcircuits || {};
        circuit.subcircuits[defStack[defStack.length - 1]] = editor.circuit;
      }
      return circuit;
    },
    restore: (document) => {
      circuit = document;
      const open = defStack[defStack.length - 1];
      const target = open ? circuit.subcircuits?.[open] : circuit;
      editor.setCircuit(target || circuit);
      if (!target) defStack.pop(); // the definition was removed underneath us
      renderSubPalette();
      updateEncapsulateButton();
      scheduleAutosave();
    },
  });
  window.editor = editor; // for debugging and browser tests
  window.digisimDebug = () => ({
    defStack: [...defStack],
    hasSession: (() => {
      try {
        return localStorage.getItem(SESSION_KEY) !== null;
      } catch {
        return false;
      }
    })(),
  });
  window.digisimClearSession = clearSession; // discard the autosave (for testing)
  waveView = new WaveformView($("#waveform"));
  waveView.scroller = $("#waveform-section");
  restoreWavePrefs();
  wireWaveRows();
  buildPalette();
  $("#run").onclick = () => simulate(Number($("#steps").value) || 0, true);
  $("#step").onclick = () => simulate(1);
  $("#reset").onclick = resetSim;
  $("#new").onclick = newCircuit;
  wireQuit();
  $("#undo").onclick = () => editor.undo();
  $("#redo").onclick = () => editor.redo();
  $("#new-sub").onclick = newSubcircuit;
  $("#encapsulate").onclick = encapsulateSelection;
  $("#def-rename").onclick = renameDefinition;
  $("#def-duplicate").onclick = duplicateDefinition;
  $("#gate-style").onclick = () => {
    editor.setGateStyle();
    updateGateStyleButton();
  };
  updateGateStyleButton();
  $("#delays").onclick = () => {
    setDelaysOn(!delaysOn);
    if (delaysOn && maxDelayInCircuit() === 0) {
      flash(
        "delays on — nothing has a Delay yet, so nothing lags. Select a component and set one."
      );
    }
    refresh(); // re-display the circuit under the newly chosen semantics
  };
  updateDelaysButton();
  for (const btn of document.querySelectorAll("#align-bar [data-align]")) {
    btn.onclick = () => editor.alignSelected(btn.dataset.align);
  }
  $("#def-done").onclick = exitDefEdit;
  $("#def-delete").onclick = deleteSubcircuit;
  $("#truth").onclick = showTruthTable;
  $("#export").onclick = exportCircuit;
  $("#import").onclick = () => $("#file-input").click();
  $("#copy-json").onclick = copyCircuitJson;
  $("#paste-json").onclick = pasteCircuitJson;
  $("#file-input").onchange = (e) => {
    const file = e.target.files[0];
    if (file) importCircuit(file);
    e.target.value = "";
  };
  $("#tab-waveform").onclick = () => showDataTab("waveform");
  $("#tab-truth").onclick = showTruthTable;
  $("#fit").onclick = () => editor.fitToContent();
  restorePanel();
  wirePanelResize();
  restoreExamplesBar();
  wireExamplesBar();
  window.addEventListener("resize", () => editor.resize());

  try {
    const examples = await api("/api/examples");
    const ul = $("#examples");
    ul.innerHTML = "";
    for (const example of examples) {
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.textContent = example.name;
      button.onclick = () => loadExample(example.name);
      li.appendChild(button);
      ul.appendChild(li);
    }
  } catch (err) {
    showError(String(err.message || err));
  }

  // Restore the autosaved session so a refresh keeps the user's work.
  // Falls through silently to the empty canvas when there is nothing saved.
  try {
    await restoreSession();
  } catch {
    /* a bad session must never block startup */
  }
}

init();