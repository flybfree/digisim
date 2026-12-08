// waves.js — canvas waveform viewer: step traces per signal, legend with
// visibility toggles, wheel zoom (time) and Ctrl+wheel zoom (rows), drag pan,
// fit-all-rows, hover readout, and a time axis.

const LANE_H = 26; // comfortable default — the height it shipped with
export const LANE_H_MIN = 4; // dense enough that ~80 traces fit one tall panel
export const LANE_H_MAX = 48;
const GUTTER = 120; // left space for signal names
const GUTTER_DENSE = 10; // names are unreadable at small row heights, so give
// the plot its width back
const AXIS_H = 20;
const LABEL_MIN_LANE_H = 11; // below this, names come from the legend / hover
const BUS_LABEL_MIN_LANE_H = 14; // hex values need room for the glyphs

const COLORS = {
  bg: "#181b20",
  grid: "#23272e",
  text: "#d7dbe0",
  dim: "#8a919c",
  trace: "#4caf50",
  axis: "#39404b",
  lane: "rgba(255, 255, 255, 0.03)", // zebra stripe: separates dense rows
  hover: "rgba(66, 165, 245, 0.13)",
  hoverText: "#8ab4f8",
};

// Row heights are user-controlled and persisted, so junk from storage (or a
// wild wheel gesture) has to be bounded rather than trusted.
export function clampLaneHeight(px) {
  const want = Number.isFinite(px) ? Math.round(px) : LANE_H;
  return Math.min(LANE_H_MAX, Math.max(LANE_H_MIN, want));
}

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
    this.laneH = LANE_H;
    this.fitted = false; // rows sized to fit the panel, recomputed on render
    this.scroller = null; // the element that clips the plot; app.js assigns it
    this.onLaneH = null; // app.js persists (laneH, fitted)
    this.onNeedHeight = null; // app.js grows the panel when rows bottom out
    this._hover = null;

    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey || e.shiftKey) {
        this._zoomRows(e);
        return;
      }
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const next = Math.min(200, Math.max(2, this.scale * factor));
      // Keep the time under the cursor fixed while zooming.
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const gutter = this._gutter();
      const timeAtCursor = (x - gutter + this.offset) / this.scale;
      this.scale = next;
      this.offset = timeAtCursor * this.scale - (x - gutter);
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

    // With rows compressed to a few pixels the names cannot be drawn, so
    // hovering is how you find out what a trace is.
    this.canvas.addEventListener("mousemove", (e) => {
      if (pan) return;
      const rect = this.canvas.getBoundingClientRect();
      const hover = this._laneAt(e.clientX - rect.left, e.clientY - rect.top);
      const changed =
        !hover !== !this._hover ||
        (hover && this._hover && (hover.signal !== this._hover.signal || hover.t !== this._hover.t));
      this._hover = hover;
      if (changed) this.render();
    });
    this.canvas.addEventListener("mouseleave", () => {
      if (!this._hover) return;
      this._hover = null;
      this.render();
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
    this._hover = null;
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
    const available = (this.canvas.clientWidth || 600) - this._gutter() - 20;
    this.scale = n > 1 ? Math.max(3, Math.min(80, available / n)) : 40;
    this.offset = 0;
  }

  _visible() {
    return this.signals.filter((s) => this.visible.has(s));
  }

  _gutter() {
    return this.laneH >= LABEL_MIN_LANE_H ? GUTTER : GUTTER_DENSE;
  }

  // Vertical breathing room inside a row. The fixed 4px suits the default 26px
  // rows, but at the 4px floor it would eat the whole row and leave the two
  // logic levels landing on adjacent pixels, so it scales down with the rows.
  _laneTop() {
    return Math.min(4, this.laneH * 0.5);
  }

  // -- row height (vertical zoom) ----------------------------------------------
  // Eighty signals at 26px is 2100px of canvas: you see a few lanes and scroll
  // for two thousand pixels to reach the rest. Rows can be compressed instead,
  // either one step at a time with Ctrl+wheel or all the way to fit the panel.

  setLaneHeight(px, { fitted = false } = {}) {
    this.laneH = clampLaneHeight(px);
    this.fitted = fitted;
    this.render();
    this.onLaneH?.(this.laneH, this.fitted);
  }

  // Compress (or relax) rows so every visible trace is on screen at once.
  fitRows() {
    this.fitted = true;
    this._refit();
    this.render(); // must be before the ask: the overflow is measured from the DOM
    const n = this._visible().length;
    // Anything still hanging below the fold — rows at their legible floor, or
    // chrome the fit could not account for — is paid for by growing the panel.
    const deficit = this._overflowPx();
    if (deficit > 0) this.onNeedHeight?.(deficit, n);
    this.onLaneH?.(this.laneH, this.fitted);
  }

  resetRows() {
    this.fitted = false;
    this.laneH = LANE_H;
    this.render();
    this.onLaneH?.(this.laneH, this.fitted);
  }

  _refit() {
    const n = this._visible().length || 1;
    this.laneH = clampLaneHeight(Math.floor(this._availableHeight() / n));
  }

  _legendHeight() {
    if (!this.legend || this.legend.style.display === "none") return 0;
    return this.legend.getBoundingClientRect().height || 0;
  }

  // Which element actually clips the plot. The app that owns the layout assigns
  // this (WaveformView.scroller); the ancestor walk is only a fallback for
  // standalone use. Detecting it by "scrollHeight > clientHeight" alone would
  // miss the normal case — a panel with room to spare is not overflowing.
  _scroller() {
    if (this.scroller) return this.scroller;
    for (let el = this.container?.parentElement; el; el = el.parentElement) {
      const ch = el.clientHeight;
      if (ch && el.scrollHeight > ch + 1) return el;
    }
    return null;
  }

  // The canvas is content-height, so its own box says nothing about what is on
  // screen: the viewport is the scroller's, minus whatever sits above the canvas.
  _availableHeight() {
    const scroller = this._scroller();
    if (!scroller) {
      const guess = Math.round((window.innerHeight || 800) * 0.4);
      return Math.max(LANE_H_MIN, guess - this._legendHeight() - AXIS_H - 12);
    }
    // Measure what is above the canvas inside the panel — tabs row, legend,
    // margins, scrolled away or not. Estimating that chrome is how a fit came
    // out ~30px short in the real page and left traces below the fold.
    const above = Math.max(
      0,
      this.canvas.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        (scroller.scrollTop || 0)
    );
    return Math.max(LANE_H_MIN, Math.round(scroller.clientHeight - above - 8));
  }

  // How far the plot overhangs the panel. Measured rather than estimated: the
  // scroller's scrollHeight already counts the legend, the tabs row and the
  // padding — exactly the chrome that is impossible to guess from here.
  _overflowPx() {
    const scroller = this._scroller();
    if (!scroller) return 0;
    return Math.max(0, Math.round(scroller.scrollHeight - scroller.clientHeight));
  }

  _zoomRows(e) {
    const rect = this.canvas.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const lane = (y - this._laneTop()) / this.laneH; // which row is under the cursor
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    this.fitted = false;
    const before = this.laneH;
    this.laneH = clampLaneHeight(this.laneH * factor);
    if (this.laneH !== before) {
      // Keep that row under the cursor as the canvas grows or shrinks.
      const scroller = this._scroller();
      if (scroller) scroller.scrollTop += lane * this.laneH - lane * before;
    }
    this.render();
    this.onLaneH?.(this.laneH, this.fitted);
  }

  _laneAt(x, y) {
    const visible = this._visible();
    if (!visible.length || !this.samples.length) return null;
    const lane = Math.floor((y - this._laneTop()) / this.laneH);
    if (lane < 0 || lane >= visible.length) return null;
    const gutter = this._gutter();
    const tMin = this.samples[0][0];
    let t = Math.round((x - gutter + this.offset) / this.scale + tMin);
    const tMax = this.samples[this.samples.length - 1][0];
    t = Math.max(tMin, Math.min(tMax, t));
    return { signal: visible[lane], lane, t };
  }

  _clampOffset() {
    const n = this.samples.length;
    const plotW = (this.canvas.clientWidth || 600) - this._gutter();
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
        // Fitted rows exist to show everything, so re-solve when the count changes.
        if (this.fitted) this._refit();
        this.render();
      };
      label.append(box, document.createTextNode(signal));
      this.legend.appendChild(label);
    }
  }

  render() {
    if (!this.signals.length || !this.samples.length) return;
    if (this.fitted) this._refit();
    const dpr = window.devicePixelRatio || 1;
    const width = this.canvas.clientWidth || 600;
    const laneH = this.laneH;
    const gutter = this._gutter();
    const visible = this._visible();
    const height = Math.max(120, visible.length * laneH + AXIS_H + 8);
    this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, width, height);

    const times = this.samples.map(([t]) => t);
    const tMin = times.length ? times[0] : 0;

    // Zebra stripes. At 4px rows this is the only thing keeping neighbours
    // apart; at 26px it is barely visible.
    if (visible.length > 1) {
      ctx.fillStyle = COLORS.lane;
      const top = this._laneTop();
      for (let lane = 1; lane < visible.length; lane += 2) {
        ctx.fillRect(0, lane * laneH + top, width, laneH);
      }
    }

    // Time grid + axis labels
    const every = Math.max(1, Math.ceil(36 / this.scale));
    ctx.font = "10px system-ui, sans-serif";
    ctx.textBaseline = "top";
    for (let i = 0; i < this.samples.length; i++) {
      const t = times[i];
      if (t % every !== 0) continue;
      const x = gutter + (t - tMin) * this.scale - this.offset;
      if (x < gutter - 1 || x > width) continue;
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
    ctx.moveTo(gutter, height - AXIS_H);
    ctx.lineTo(width, height - AXIS_H);
    ctx.stroke();

    // Lanes
    const laneTop = this._laneTop();
    visible.forEach((signal, lane) => {
      const y0 = lane * laneH + laneTop;
      if (gutter > GUTTER_DENSE) {
        ctx.fillStyle = COLORS.text;
        ctx.font = `${laneH >= 16 ? 11 : 9}px system-ui, sans-serif`;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, y0, gutter - 8, laneH);
        ctx.clip(); // never let a long name bleed into the plot
        ctx.fillText(signal, gutter - 8, y0 + laneH / 2 - 2);
        ctx.restore();
        ctx.textAlign = "left";
      }

      const firstValue = this.samples.length
        ? this.samples[0][1][signal]
        : undefined;
      if (typeof firstValue === "number") {
        this._drawBusLane(signal, y0, gutter, laneH);
        return;
      }

      // Pin the two levels to the row's edges. The floor is small on purpose:
      // at the 4px minimum it keeps high and low about 1.7px apart rather than
      // collapsing them onto the same pixel, which would hide the value.
      const pad = Math.max(0.5, laneH * 0.16);
      const yHigh = y0 + pad;
      const yLow = y0 + laneH - 1 - pad;
      ctx.strokeStyle = COLORS.trace;
      ctx.lineWidth = laneH >= 10 ? 1.6 : 1;
      ctx.beginPath();
      let prevY = null;
      let lastX = null;
      for (const [t, snapshot] of this.samples) {
        const x = gutter + (t - tMin) * this.scale - this.offset;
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

    if (this._hover) this._drawHover(visible, gutter, laneH, tMin, height);
  }

  _drawHover(visible, gutter, laneH, tMin, height) {
    const { signal, lane, t } = this._hover;
    if (lane < 0 || lane >= visible.length || visible[lane] !== signal) return;
    const ctx = this.ctx;
    const snapshot =
      this.samples.find(([st]) => st === t)?.[1] || this.samples[this.samples.length - 1][1];
    const y0 = lane * laneH + this._laneTop();

    ctx.fillStyle = COLORS.hover;
    ctx.fillRect(0, y0, this.canvas.clientWidth, laneH);

    // Which sample is being read.
    const x = gutter + (t - tMin) * this.scale - this.offset;
    if (x >= gutter && x <= this.canvas.clientWidth) {
      ctx.strokeStyle = "rgba(138, 180, 248, 0.55)";
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height - AXIS_H);
      ctx.stroke();
    }

    // Names are hidden in dense rows, so say what this trace is and what it
    // holds at the cursor.
    const value = snapshot[signal];
    const text = `${signal} = ${typeof value === "number" ? `0x${value.toString(16)}` : value ? "1" : "0"}`;
    ctx.font = "11px ui-monospace, monospace";
    const w = ctx.measureText(text).width + 10;
    ctx.fillStyle = "rgba(24, 27, 32, 0.92)";
    ctx.fillRect(gutter + 4, 2, w, 16);
    ctx.strokeStyle = "rgba(138, 180, 248, 0.5)";
    ctx.strokeRect(gutter + 4, 2, w, 16);
    ctx.fillStyle = COLORS.hoverText;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(text, gutter + 9, 5);
  }

  _drawBusLane(signal, y0, gutter, laneH) {
    const ctx = this.ctx;
    const tMin = this.samples.length ? this.samples[0][0] : 0;
    let prev = null;
    let runStart = 0;
    const flush = (endT, value) => {
      const x0 = gutter + (runStart - tMin) * this.scale - this.offset;
      const x1 = gutter + (endT - tMin) * this.scale - this.offset + this.scale;
      if (x1 < gutter || x0 > this.canvas.clientWidth) return;
      const changed = prev !== null && value !== prev;
      ctx.strokeStyle = "rgba(66, 165, 245, 0.8)";
      ctx.lineWidth = laneH >= 10 ? 1.4 : 1;
      const pad = Math.max(0.5, laneH * 0.16);
      const bottom = y0 + laneH - 1 - pad;
      // Horizontal bar at the value level.
      ctx.beginPath();
      ctx.moveTo(Math.max(x0, gutter), bottom);
      ctx.lineTo(x1, bottom);
      ctx.stroke();
      if (changed) {
        ctx.beginPath();
        ctx.moveTo(x0, bottom);
        ctx.lineTo(x0, y0 + pad);
        ctx.stroke();
      }
      if (this.scale > 24 && laneH >= BUS_LABEL_MIN_LANE_H) {
        ctx.fillStyle = "#8ab4f8";
        ctx.font = "10px ui-monospace, monospace";
        ctx.textBaseline = "top";
        ctx.fillText(`0x${Number(value).toString(16)}`, Math.max(x0 + 3, gutter + 3), y0 + 2);
      }
    };
    this.samples.forEach(([t, snapshot], i) => {
      const value = snapshot[signal];
      const next = this.samples[i + 1];
      if (prev === null || value !== prev) {
        if (prev !== null) flush(t - 1, prev);
        prev = value;
        runStart = t;
      }
      if (!next) flush(t, value);
    });
    ctx.lineWidth = 1;
  }
}
