// waves.js — canvas waveform viewer: step traces per signal, legend with
// visibility toggles, wheel zoom, drag pan, and a time axis.

const LANE_H = 26;
const GUTTER = 120; // left space for signal names
const AXIS_H = 20;

const COLORS = {
  bg: "#181b20",
  grid: "#23272e",
  text: "#d7dbe0",
  dim: "#8a919c",
  trace: "#4caf50",
  axis: "#39404b",
};

export class WaveformView {
  constructor(container) {
    this.container = container;
    this.container.innerHTML = "";
    this.legend = document.createElement("div");
    this.legend.className = "wave-legend";
    this.canvas = document.createElement("canvas");
    this.canvas.className = "wave-canvas";
    this.placeholder = document.createElement("div");
    this.placeholder.className = "placeholder";
    this.placeholder.textContent = "run a simulation to see waveforms";
    this.container.append(this.placeholder, this.legend, this.canvas);
    this.ctx = this.canvas.getContext("2d");
    this.signals = [];
    this.visible = new Set();
    this.samples = [];
    this.scale = 40; // px per time step
    this.offset = 0; // px scrolled left

    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const next = Math.min(200, Math.max(2, this.scale * factor));
      // Keep the time under the cursor fixed while zooming.
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const timeAtCursor = (x - GUTTER + this.offset) / this.scale;
      this.scale = next;
      this.offset = timeAtCursor * this.scale - (x - GUTTER);
      this._clampOffset();
      this.render();
    });

    let pan = null;
    this.canvas.addEventListener("mousedown", (e) => {
      pan = { startX: e.clientX, startOffset: this.offset };
      this.canvas.style.cursor = "grabbing";
    });
    window.addEventListener("mousemove", (e) => {
      if (!pan) return;
      this.offset = pan.startOffset - (e.clientX - pan.startX);
      this._clampOffset();
      this.render();
    });
    window.addEventListener("mouseup", () => {
      pan = null;
      this.canvas.style.cursor = "grab";
    });

    new ResizeObserver(() => this.render()).observe(this.container);
  }

  setData(signals, samples) {
    this.signals = signals || [];
    this.samples = samples || [];
    const keep = new Set(
      [...this.visible].filter((s) => this.signals.includes(s))
    );
    this.visible = keep.size ? keep : new Set(this.signals);
    this._buildLegend();
    if (!this.signals.length || !this.samples.length) {
      this.placeholder.style.display = "";
      this.canvas.style.display = "none";
      this.legend.style.display = "none";
      return;
    }
    this.placeholder.style.display = "none";
    this.canvas.style.display = "block";
    this.legend.style.display = "flex";
    this.fit();
    this.render();
  }

  fit() {
    const n = this.samples.length;
    const available = (this.canvas.clientWidth || 600) - GUTTER - 20;
    this.scale = n > 1 ? Math.max(3, Math.min(80, available / n)) : 40;
    this.offset = 0;
  }

  _clampOffset() {
    const n = this.samples.length;
    const plotW = (this.canvas.clientWidth || 600) - GUTTER;
    const content = Math.max(0, n * this.scale);
    this.offset = Math.max(0, Math.min(this.offset, Math.max(0, content - plotW)));
  }

  _buildLegend() {
    this.legend.innerHTML = "";
    for (const signal of this.signals) {
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = this.visible.has(signal);
      box.onchange = () => {
        if (box.checked) this.visible.add(signal);
        else this.visible.delete(signal);
        this.render();
      };
      label.append(box, document.createTextNode(signal));
      this.legend.appendChild(label);
    }
  }

  render() {
    if (!this.signals.length || !this.samples.length) return;
    const dpr = window.devicePixelRatio || 1;
    const width = this.canvas.clientWidth || 600;
    const visible = this.signals.filter((s) => this.visible.has(s));
    const height = Math.max(120, visible.length * LANE_H + AXIS_H + 8);
    this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, width, height);

    const plotW = width - GUTTER;
    const times = this.samples.map(([t]) => t);
    const tMin = times.length ? times[0] : 0;

    // Time grid + axis labels
    const every = Math.max(1, Math.ceil(36 / this.scale));
    ctx.font = "10px system-ui, sans-serif";
    ctx.textBaseline = "top";
    for (let i = 0; i < this.samples.length; i++) {
      const t = times[i];
      if (t % every !== 0) continue;
      const x = GUTTER + (t - tMin) * this.scale - this.offset;
      if (x < GUTTER - 1 || x > width) continue;
      ctx.strokeStyle = COLORS.grid;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height - AXIS_H);
      ctx.stroke();
      ctx.fillStyle = COLORS.dim;
      ctx.fillText(String(t), x + 2, height - AXIS_H + 6);
    }
    ctx.strokeStyle = COLORS.axis;
    ctx.beginPath();
    ctx.moveTo(GUTTER, height - AXIS_H);
    ctx.lineTo(width, height - AXIS_H);
    ctx.stroke();

    // Lanes
    visible.forEach((signal, lane) => {
      const y0 = lane * LANE_H + 4;
      ctx.fillStyle = COLORS.text;
      ctx.font = "11px system-ui, sans-serif";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(signal, GUTTER - 8, y0 + LANE_H / 2 - 2);
      ctx.textAlign = "left";

      const yHigh = y0 + 5;
      const yLow = y0 + LANE_H - 9;
      ctx.strokeStyle = COLORS.trace;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let prevY = null;
      let lastX = null;
      for (const [t, snapshot] of this.samples) {
        const x = GUTTER + (t - tMin) * this.scale - this.offset;
        const y = snapshot[signal] ? yHigh : yLow;
        if (prevY === null) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, prevY);
          if (y !== prevY) ctx.lineTo(x, y);
        }
        prevY = y;
        lastX = x;
      }
      if (lastX !== null) ctx.lineTo(lastX + this.scale, prevY);
      ctx.stroke();
      ctx.lineWidth = 1;
    });
  }
}