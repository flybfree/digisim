"use strict";

const $ = (sel) => document.querySelector(sel);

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
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = input.value;
    checkbox.dataset.inputId = input.id;
    checkbox.onchange = () => toggleInput(input.id, checkbox.checked);
    row.append(label, checkbox);
    box.appendChild(row);
  }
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
    value.textContent = out.value ? "1" : "0";
    value.className = out.value ? "sig-high" : "sig-low";
  }
}

const MAX_WAVEFORM_ROWS = 256;

function renderWaveform(waveform) {
  const box = $("#waveform");
  const { signals, samples } = waveform;
  if (!signals.length) {
    box.className = "placeholder";
    box.textContent = "run a simulation to see waveforms";
    return;
  }
  box.className = "";
  const table = document.createElement("table");
  const head = table.insertRow();
  head.insertCell().textContent = "t";
  for (const signal of signals) head.insertCell().textContent = signal;
  for (const [time, snapshot] of samples.slice(-MAX_WAVEFORM_ROWS)) {
    const row = table.insertRow();
    row.insertCell().textContent = time;
    for (const signal of signals) {
      const value = snapshot[signal];
      const cell = row.insertCell();
      cell.textContent = value ? "1" : "0";
      cell.className = value ? "sig-high" : "sig-low";
    }
  }
  box.innerHTML = "";
  box.appendChild(table);
}

function renderResult(result) {
  $("#circuit-name").textContent =
    `${result.circuit_name} — t=${result.time}`;
  renderInputs(result.inputs);
  renderOutputs(result.outputs);
  renderWaveform(result.waveform);
}

async function loadCircuit(circuit) {
  try {
    const data = await api("/api/circuit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(circuit),
    });
    showError("");
    $("#circuit-name").textContent = data.name;
    renderInputs([]);
    renderOutputs([]);
    renderWaveform({ signals: [], samples: [] });
    // Prime the input list from the loaded circuit.
    const inputs = data.components
      .filter((c) => c.type === "input")
      .map((c) => ({ id: c.id, label: c.label ?? c.id, value: Boolean(c.value) }));
    renderInputs(inputs);
  } catch (err) {
    showError(String(err.message || err));
  }
}

async function loadExample(name) {
  try {
    const circuit = await api(`/api/examples/${encodeURIComponent(name)}`);
    await loadCircuit(circuit);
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
    renderResult(result);
  } catch (err) {
    showError(String(err.message || err));
  }
}

async function toggleInput(inputId, value) {
  try {
    const result = await api("/api/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ steps: 0, inputs: { [inputId]: value } }),
    });
    showError("");
    renderOutputs(result.outputs);
  } catch (err) {
    showError(String(err.message || err));
  }
}

async function reset() {
  try {
    const result = await api("/api/reset", { method: "POST" });
    showError("");
    renderResult(result);
  } catch (err) {
    showError(String(err.message || err));
  }
}

async function init() {
  $("#run").onclick = () => simulate(Number($("#steps").value) || 0);
  $("#step").onclick = () => simulate(1);
  $("#reset").onclick = reset;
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