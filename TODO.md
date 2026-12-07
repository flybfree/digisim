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

- [ ] Auto-reload static assets in dev (cache-busting query strings on
      `index.html` script tags, so no more hard-reload dance)
- [ ] Copy-able circuit JSON from the inspector (share/paste circuits
      without a file round-trip)
- [ ] Multi-select + marquee (shift-click / drag box) and group move/delete
- [ ] Align/distribute tools for selected components
- [ ] Save circuits to browser localStorage as autosave (survive a refresh)
- [ ] Repo topics on GitHub: `simulator`, `digital-logic`, `fastapi`
      (`gh repo edit flybfree/digisim --add-topic …`)
