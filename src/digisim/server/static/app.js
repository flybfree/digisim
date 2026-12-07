// app.js — digisim web UI: state, API calls, palette, inspector, panels.

import { Editor } from "./editor.js";
import { WaveformView } from "./waves.js";

const $ = (sel) => document.querySelector(sel);

const PALETTE = [
  {
    group: "Sources",
    items: [
      ["input", "Input"],
      ["constant", "Const"],
      ["clock", "Clock"],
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
    ],
  },
];

let circuit = null; // live circuit JSON (source of truth for editing)
let lastValid = null; // snapshot used to revert failed edits
let editor = null;
let waveView = null;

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

// -- persistence ------------------------------------------------------------

async function persist() {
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
    await refresh();
  } catch (err) {
    circuit = lastValid;
    editor.setCircuit(circuit);
    showError(String(err.message || err));
  }
}

async function refresh() {
  try {
    const result = await api("/api/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ steps: 0 }),
    });
    editor.setSignals(result.signals);
    renderInputs(result.inputs);
    renderOutputs(result.outputs);
    $("#circuit-name").textContent = `${result.circuit_name} — t=${result.time}`;
  } catch (err) {
    showError(String(err.message || err));
  }
}

async function simulate(steps) {
  try {
    const result = await api("/api/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ steps }),
    });
    showError("");
    editor.setSignals(result.signals);
    renderOutputs(result.outputs);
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
    renderOutputs(result.outputs);
    renderWaveform(result.waveform);
    $("#circuit-name").textContent = `${result.circuit_name} — t=${result.time}`;
  } catch (err) {
    showError(String(err.message || err));
  }
}

// -- loading circuits ---------------------------------------------------------

function autoLayout(circuit) {
  const needs = circuit.components.some((c) => c.x == null || c.y == null);
  if (!needs) return;
  const wires = circuit.wires || [];
  const col = new Map(circuit.components.map((c) => [c.id, 0]));
  const sourcesOf = (id) => wires.filter((w) => w.to[0] === id).map((w) => w.from[0]);
  for (let pass = 0; pass <= circuit.components.length; pass++) {
    let changed = false;
    for (const c of circuit.components) {
      const srcs = sourcesOf(c.id);
      if (srcs.length) {
        const m = Math.max(...srcs.map((s) => col.get(s) ?? 0)) + 1;
        if (m > col.get(c.id)) {
          col.set(c.id, m);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  const byCol = new Map();
  for (const c of circuit.components) {
    const k = col.get(c.id) ?? 0;
    if (!byCol.has(k)) byCol.set(k, []);
    byCol.get(k).push(c);
  }
  for (const [cx, list] of byCol) {
    list.forEach((c, i) => {
      c.x = cx * 8;
      c.y = i * 4;
    });
  }
}

async function loadCircuitData(data) {
  autoLayout(data);
  circuit = data;
  editor.setCircuit(circuit);
  editor.fitToContent();
  await persist();
  renderWaveform({ signals: [], samples: [] });
}

async function loadExample(name) {
  try {
    const data = await api(`/api/examples/${encodeURIComponent(name)}`);
    await loadCircuitData(data);
  } catch (err) {
    showError(String(err.message || err));
  }
}

async function newCircuit() {
  await loadCircuitData({ name: "Untitled", components: [], wires: [] });
}

// -- panels ---------------------------------------------------------------------

function renderInputs(inputs) {
  const box = $("#inputs");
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
      control = document.createElement("input");
      control.type = "number";
      control.min = "0";
      control.value = input.value;
      control.className = "bus-value";
      control.onchange = () => toggleInput(input.id, Number(control.value) || 0);
    } else {
      control = document.createElement("input");
      control.type = "checkbox";
      control.checked = Boolean(input.value);
      control.onchange = () => toggleInput(input.id, control.checked);
    }
    row.append(label, control);
    box.appendChild(row);
  }
}

async function toggleInput(inputId, value) {
  // Update the local circuit too so the editor ghost/state stays in sync.
  const comp = circuit.components.find((c) => c.id === inputId);
  if (comp) comp.value = value;
  try {
    const result = await api("/api/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ steps: 0, inputs: { [inputId]: value } }),
    });
    showError("");
    editor.setSignals(result.signals);
    renderOutputs(result.outputs);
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

function renderOutputs(outputs) {
  const table = $("#outputs");
  table.innerHTML = "";
  if (!outputs.length) {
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
  try {
    const data = JSON.parse(await file.text());
    await loadCircuitData(data);
  } catch (err) {
    showError(`import failed: ${err.message || err}`);
  }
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
    const comp = circuit.components.find((c) => c.id === selection.id);
    if (!comp) {
      box.hidden = true;
      return;
    }
    const title = document.createElement("div");
    title.className = "inspector-title";
    title.textContent = comp.type;
    box.appendChild(title);

    const labelRow = document.createElement("label");
    labelRow.className = "inspector-row";
    const labelText = document.createElement("span");
    labelText.textContent = "Label";
    const labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.value = comp.label || comp.id;
    labelInput.onchange = () => {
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
        comp.width = Math.min(32, Math.max(1, Number(widthInput.value) || 1));
        persist();
      };
      widthRow.append(widthSpan, widthInput);
      box.appendChild(widthRow);
    }

    if (comp.type === "input" || comp.type === "constant") {
      const row = document.createElement("label");
      row.className = "inspector-row";
      const span = document.createElement("span");
      span.textContent = "Value";
      const input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.value = comp.value ?? 0;
      input.onchange = () => {
        comp.value = Math.max(0, Number(input.value) || 0);
        persist();
      };
      row.append(span, input);
      box.appendChild(row);
    }

    if (
      ["merge", "split", "not_n", "and_n", "or_n", "xor_n", "adder", "mux"].includes(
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
        comp.bits = Math.min(32, Math.max(1, Number(input.value) || 4));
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
        comp.period = Math.max(2, Number(input.value) || 2);
        persist();
      };
      row.append(span, input);
      box.appendChild(row);
    }

    const del = document.createElement("button");
    del.className = "inspector-delete";
    del.textContent = "Delete";
    del.onclick = () => editor.deleteSelected();
    box.appendChild(del);
  } else if (selection.kind === "wire") {
    const wire = circuit.wires[selection.index];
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
      button.title = `Place ${label}`;
      button.onclick = () => editor.setPlacing(type);
      buttons.appendChild(button);
    }
    section.appendChild(buttons);
    palette.appendChild(section);
  }
}

async function init() {
  editor = new Editor($("#canvas"), {
    onStateChange: persist,
    onSelect: showInspector,
    onWidthMismatch: (a, b, wa, wb) =>
      showError(
        `cannot connect ${a.comp.id}.${a.pin} (${wa}-bit) to ${b.comp.id}.${b.pin} (${wb}-bit): widths differ`
      ),
  });
  window.editor = editor; // for debugging and browser tests
  waveView = new WaveformView($("#waveform"));
  buildPalette();
  $("#run").onclick = () => simulate(Number($("#steps").value) || 0);
  $("#step").onclick = () => simulate(1);
  $("#reset").onclick = resetSim;
  $("#new").onclick = newCircuit;
  $("#truth").onclick = showTruthTable;
  $("#export").onclick = exportCircuit;
  $("#import").onclick = () => $("#file-input").click();
  $("#file-input").onchange = (e) => {
    const file = e.target.files[0];
    if (file) importCircuit(file);
    e.target.value = "";
  };
  $("#tab-waveform").onclick = () => showDataTab("waveform");
  $("#tab-truth").onclick = showTruthTable;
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
}

init();