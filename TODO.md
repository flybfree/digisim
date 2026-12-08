# TODO

## Deferred features

- [ ] **Propagation delays** — per-component `delay` in simulation steps so
      hazards/ripple timing become visible (engine: schedule output updates
      instead of instant settling; editor: delay field in the inspector)
- [ ] **Verilog import** — parse a useful subset (`assign`, gates,
      `always @(posedge)`) into circuit JSON; start with combinational-only
      modules
- [x] **Browser-side JS tests** — dependency-free `node --test` suite under
      `static/tests/` (pin defs/widths, geometry, hit-testing & capture circles,
      wiring, selection/align, undo, `autoLayout`, autosave session, waveform
      lanes); pure bits extracted to `layout.js`/`session.js`. Gestures/render
      still verified manually (Playwright layer optional)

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
