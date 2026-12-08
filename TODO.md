# TODO

## Deferred features

- [x] **Propagation delays** — per-component `delay` (steps), opt-in via
      `Simulation(delays=True)` / `/api/simulate {delays}` / CLI `--delays` /
      toolbar **Delays** toggle. Timed settle schedules output publications
      instead of publishing instantly, so ripple staggers, hazards glitch and
      delayed loops oscillate; off is the untouched instant path. Inspector
      **Delay** field + `t+N` canvas badge
- [ ] **Verilog import** — parse a useful subset (`assign`, gates,
      `always @(posedge)`) into circuit JSON; start with combinational-only
      modules
- [x] **Browser-side JS tests** — dependency-free `node --test` suite under
      `static/tests/` (pin defs/widths, geometry, hit-testing & capture circles,
      wiring, selection/align, undo, `autoLayout`, autosave session, waveform
      lanes); pure bits extracted to `layout.js`/`session.js`. Gestures/render
      still verified manually (Playwright layer optional)

## UI ergonomics

- [x] **Resizable bottom panel** — drag strip, expand button + `Alt+W`, keyboard
      nudges; height persisted, ceiling measured from the live chrome so the
      canvas keeps a working floor
- [x] **Collapsible examples bar** — one disclosure button + `Alt+E`, persisted;
      also drops 12 buttons out of the tab order
- [x] **See every waveform trace** — `Fit rows` solves row height (and grows the
      panel when rows bottom out), `Ctrl+wheel` row zoom, hover readout naming a
      trace when rows are too short to label
- [x] **Fit button** (`Shift+F`) — reframes the canvas after the panel takes
      height away

## Small fixes & polish

- [x] Auto-reload static assets in dev — static mount sends `Cache-Control:
      no-cache` so edited JS/CSS reload without a hard refresh (covers the
      ES-module graph, not just `index.html`)
- [x] Multi-select + marquee (shift-click toggles, marquee drag, group move)
- [x] Align/distribute tools for selected components (floating align bar)
- [x] Copy-able circuit JSON (toolbar **Copy JSON** / **Paste JSON** — share/
      paste circuits without a file round-trip, with a paste-box fallback)
- [x] Save circuits to browser localStorage as autosave (survive a refresh —
      includes subcircuit defs + the open def; debounced, best-effort)
- [x] Repo topics on GitHub: `simulator`, `digital-logic`, `fastapi`
