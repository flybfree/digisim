# TODO

## Deferred features

- [ ] **Propagation delays** — per-component `delay` in simulation steps so
      hazards/ripple timing become visible (engine: schedule output updates
      instead of instant settling; editor: delay field in the inspector)
- [ ] **Verilog import** — parse a useful subset (`assign`, gates,
      `always @(posedge)`) into circuit JSON; start with combinational-only
      modules
- [ ] **Browser-side JS tests** — headless test runner for `editor.js` /
      `waves.js` (geometry, hit-testing, symbol tracing) so UI logic stops
      relying on manual browser checks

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
- [ ] Repo topics on GitHub: `simulator`, `digital-logic`, `fastapi`
      (`gh repo edit flybfree/digisim --add-topic …`)
