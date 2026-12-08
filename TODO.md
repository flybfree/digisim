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

## Packaging

- [x] **`digisim serve`** — picks a free port, prints the URL, opens the browser;
      `--no-browser` / `--host` / `--port` / `--print-url` / `--examples DIR`;
      message-box fallback so a windowed build never fails silently
- [x] **Frozen-safe resource paths** (`digisim/paths.py`) — static UI and examples
      resolve inside the bundle (`sys._MEIPASS`) or the checkout, with `DIGISIM_EXAMPLES`
      as the override; `/api/info` exposes what was found
- [x] **PyInstaller build** — `scripts/build.py`, one-file (or `--dir`), uvicorn
      collected whole, `digisim.spec` ⇄ `paths.py` contract asserted by the suite
- [x] **CI matrix + release** — `.github/workflows/release.yml` builds Linux and
      Windows (PyInstaller cannot cross-compile), smoke-tests each artifact from a
      scratch directory, publishes to a `v*` release
- [ ] **macOS build** — needs a runner and an unsigned-binary note; the code is
      platform-neutral, the CI job is not
- [ ] **winget package** — free, and the only move that genuinely improves the
      unsigned-Windows experience: SmartScreen reputation accrues with installs

- [ ] **Icon and version metadata** for the Windows binary (`version_info` in the
      spec), plus an app icon for Linux `.desktop` entries
- [ ] **Linux packaging** beyond the raw binary — AppImage / .deb, or a `digisim.desktop`
      launcher so it appears in the app menu

### Decided against (it's a hobby project)

- **Code signing.** Azure Artifact Signing is $9.99/month (individuals in the
  US/Canada only, paid Azure subscription required, billing starts on signup) and
  an OV certificate is ~$150–300/year with a hardware token or cloud HSM — and
  neither removes the SmartScreen prompt, which is reputation-based, while EV no
  longer bypasses it at all since 2024. Releases ship `CHECKSUMS.txt` (SHA-256,
  computed by CI over the published bytes) and the README explains the first-run
  prompt instead. Revisit only if unsigned downloads start costing users.
- **macOS signing/notarization** — moot while there is no Mac build; the $99/yr
  Apple Developer Program is worth it only once someone actually wants one.

## Small fixes & polish

- [x] Auto-reload static assets in dev — static mount sends `Cache-Control:
      no-cache` so edited JS/CSS reload without a hard refresh (covers the
      ES-module graph, not just `index.html`)
- [x] Multi-select + marquee (shift-click toggles, marquee drag, group move)
- [x] Align/distribute tools for selected components (floating align bar)
- [x] Make subcircuits usable for real: **Port** name field in the inspector
      (renames the pin on every instance, wires and all), instance pins ordered
      by port position, **Encapsulate** (selection → definition with ports
      created from the crossing wires), **Rename** / **Duplicate** definition,
      inspector working inside a definition, and one undo step covering every
      scope for cross-scope edits
- [x] Copy-able circuit JSON (toolbar **Copy JSON** / **Paste JSON** — share/
      paste circuits without a file round-trip, with a paste-box fallback)
- [x] Bus inputs show their individual bits in the Inputs panel: one clickable
      button per bit (MSB left) next to the numeric field, both kept in sync and
      both showing the width-masked value the engine actually holds (32-bit safe)
- [x] Save circuits to browser localStorage as autosave (survive a refresh —
      includes subcircuit defs + the open def; debounced, best-effort)
- [x] Repo topics on GitHub: `simulator`, `digital-logic`, `fastapi`
