# Architecture

```
                 ┌───────────────────────────┐
   browser       │  index.html + app.js      │  UI glue: panels, inputs,
  (vanilla JS)   │  editor.js  waves.js      │  canvas editor, waveforms
                 └────────────┬──────────────┘
                              │ fetch JSON
                 ┌────────────▼──────────────┐
                 │  server/app.py  (FastAPI) │  one shared Circuit+Simulation
                 └────────────┬──────────────┘
                              │
   engine      core.py ── Circuit (circuit.py) ── Simulation (sim.py)
   (pure       gates.py  sequential.py  buses.py  hierarchy.py
    Python)    waveforms.py   paths.py   serve.py   cli.py
```

No JavaScript build step and no Python-side rendering: the frontend talks to
the engine only through the JSON API.

Two modules exist so the same code runs in a checkout and in a packaged binary.
**`paths.py`** answers "where are the bundled files" for both worlds — a
PyInstaller `--onefile` run lives in a temporary `sys._MEIPASS` with no repository
above it, so anything doing `__file__` arithmetic finds nothing and serves an
empty page. **`serve.py`** is the launcher the executable runs: usual port, banner,
open the browser, and a message box when there is no console to print to.
`python -m digisim serve` goes through it too, so the artifact is not a special
case; `GET /api/info` reports what `paths.py` decided, which is how a broken
bundle gets diagnosed instead of merely suspected.

## Value model (`core.py`)

A pin carries a `Value`: `bool` for 1-bit signals, or a tuple of `bool`
**MSB-first** for buses. Helpers `_int_to_bits` / `_bits_to_int` convert at
the JSON boundary, so 1-bit pins serialize as `true/false` and buses as
plain integers.

`Component` is the base class: declared `input_pins` / `output_pins`, an
`evaluate(time) -> {pin: value}` pure function of its `inputs` dict, and
`pin_width(kind, pin)` (default 1) which the loader uses to validate wires.
`Input`/`Constant` carry `width`, bus parts carry `bits`.

`Clock` derives its output from the step counter (`(time // half) % 2 == 1`,
starts low) — clocks are stateless functions of time.

## Circuit graph (`circuit.py`)

`Circuit` indexes wires into:

- `dependents[(comp, pin)]` — fan-out: who to reschedule when that pin changes
  (used by the propagator)
- `_input_wires[comp]` — wires driving each component's input pins;
  `apply_input_wires()` copies source values across right before evaluation

`from_json()` first runs hierarchy flattening (below), then builds the graph
and validates: unique ids, known types, wire endpoints, no double drivers,
no receiver driven twice, and **width equality across every wire**. The
original payload is kept as `Circuit.source` so `to_json()` round-trips the
subcircuit form the editor edits.

## Simulation loop (`sim.py`)

Event-driven settling, not per-tick evaluation of everything:

1. `settle()` seeds a work queue with all components. Pop a component, copy
   its driven inputs, call `evaluate`; if any output changed, push its
   dependents. The queue draining = a fixed point is reached. A component
   rescheduled forever means a combinational loop → `OscillationError` after
   `MAX_SETTLE_ITERS = 100 000` visits.
2. `step()` = one clock tick: settle, then find every flip-flop whose `C`
   pin is high but was low in the **baseline** snapshot taken after the
   previous settle — call `on_edge()` on those, settle again, and repeat
   until no new rising edges appear. This *edge cascading within a step* is
   what makes ripple counters work: the first FF's new `Q` clocks the next
   FF in the same step.
3. The step's settled snapshot is recorded by the `WaveformRecorder`, then
   `time += 1` (so samples carry pre-increment time, matching how clocks are
   evaluated).

`reset()` clears FF states and output registers, zeroes time, clears the
recorder and any publication still waiting to become visible, then re-settles —
inputs keep their externally set values.

### Propagation delays (`delays=True`)

`Simulation(circuit, delays=True)` swaps `settle()`'s body for a time-aware
one (`_settle_timed`) while the instant path (`_settle_instant`) stays exactly
as above — the flag is off by default everywhere, so nothing else changes.

Each component has `delay: int = 0` steps. In the timed path a component whose
`delay` is 0 behaves as before: publish now, reschedule dependents, so
zero-delay combinational cones still reach a fixed point and a zero-delay loop
still raises `OscillationError`. A component with `delay > 0` instead pushes the
new value onto a heap of pending publications due at `time + delay`, leaving
downstream reading the old value; the next settle that has reached that time
publishes it and reschedules dependents. Consequences worth knowing:

- a feedback loop that contains a delay *does* converge — it toggles once per
  step, i.e. a ring oscillator;
- `_scheduled[(comp, pin)]` records where a pin is headed, so a queued change
  that has since been superseded is dropped when it comes due: a pulse narrower
  than the delay never propagates;
- `step()` publishes what is due at the new time before recording, which is
  what turns a delay into a visible one-step-per-gate lag in the waveform;
- flip-flops still latch in `on_edge()`; the delay applies to *publishing* `Q`,
  so a delayed `Q` clocks the next stage later rather than corrupting state.

`set_delays(enabled)` toggles mid-run and drops the in-flight queue; the next
settle recomputes everything, so switching off lands on the instant state. The
truth table deliberately never enables delays — it asks what the circuit
settles to, not when.

### Flip-flops (`sequential.py`)

Each FF stores `state`, reports it on `Q` via `evaluate`, and samples in
`on_edge()`. Because `on_edge` reads `self.inputs` *after* a settle, setup
values are guaranteed stable at the edge. `SRFF` resolves `S=R=1` to `Q=0`
(both gates fight → define a deterministic outcome).

## Buses (`buses.py`)

Bus parts are ordinary components with `pin_width` overrides — the engine
has no special wire types. `Merge`/`Split` convert between N scalar pins and
one bus pin (bit 0 = LSB); `and_n`/`or_n`/`xor_n`/`not_n` zip bit tuples;
`Adder` does a ripple-carry over `int` values with `cin`/`cout`; `Mux`/`DMux`
route whole bus values under a scalar `sel`.

## Subcircuits (`hierarchy.py`)

Loading flattens definitions into a plain circuit:

- each instance `name` gets its definition's components as `name/port-or-comp`
  ids (nested defs recurse, prefix joined by `/`)
- a driven input **port** disappears — its wires are rewired to the external
  driver directly (passthrough); undriven ports become constants 0
- output ports survive as observable components (`ha1/sum`)
- cycle detection (DFS, path-aware), self-reference, unknown defs and port
  wiring errors raise `CircuitError`

The editor *edits the hierarchical form*; only the simulator sees the flat
form, which is why waveform/truth-table names use the `inst/port` convention.

## Server (`server/app.py`)

A single `State` holds one circuit + simulation shared by all clients; every
mutation returns the full `_response()` (inputs, outputs, flat `signals`
snapshot, waveform samples), which keeps the frontend stateless-ish: it just
re-renders whatever the last response contained. Structural problems map to
422, oscillation to 409.

`/api/simulate` takes an optional `delays` flag, applied to the long-lived
`Simulation` via `set_delays()` for that request; the response echoes the mode
in `delays` so the UI can be truthful about what it ran.

## Frontend

- **`editor.js`** — `Editor` class: camera (pan/zoom), grid hit-testing,
  click-to-arm **wiring** (click a pin to arm a lead, click a compatible pin
  to connect; a pin is only grabbed when the cursor is inside its capture
  circle, whose radius is the same one the ring is drawn at), single/multi
  **selection** (marquee drag, shift-click, group move) with the
  **align/distribute** operations, live values from the last response, and
  the ANSI/IEEE 91 symbol rendering (distinctive shapes
  and ANSI boxes share geometry with pin placement so wires land on curves).
  Two mechanisms hold the geometry together, both born from real bugs:
  **`_syncSurface()`** re-sizes the backing store to `CSS box x devicePixelRatio`
  at the start of every `render()` (a stale surface stretches the drawing while
  hit-testing uses real CSS pixels, so clicks land on the wrong component), and
  **`_overlayInsets()`** measures how much of each edge the floating panels have
  claimed — each one declares its edge with `data-overlay` — so `fitToContent()`
  frames the circuit in the space that is genuinely usable. The panel chrome can
  therefore grow, wrap or collapse without any constant going stale.
- **`app.js`** — palette, panels, inspector, example loading, the subcircuit
  definition-editing flow (edits a definition's body, posts the parent), the
  **undo/redo history** (snapshot stacks in the editor, pushed before every
  mutation; works inside subcircuit editing), **localStorage autosave** of the
  current circuit, its subcircuit defs, and the open definition (debounced,
  best-effort) so a reload restores your work, and **Copy / Paste JSON** to and
  from the clipboard (async clipboard with an `execCommand` / paste-box
  fallback for non-secure origins), and the toolbar **Delays** toggle — a
  persisted preference sent as `delays` on every simulate call, which extends a
  **Run** to cover the longest `delay` in the circuit so its outputs have
  settled. It also owns the **chrome** around the canvas: the bottom panel's
  height (drag strip, expand button, `Alt+W`, keyboard nudges) with a ceiling
  measured from the live header/toolbar so the canvas keeps a working floor; the
  collapsible examples bar (`Alt+E`); the **Fit** button (`Shift+F`); and the
  waveform's row-height preference, including the hook that grows the panel when
  fitted rows cannot all fit. All chrome shortcuts sit in one keydown handler so
  a key can never be claimed twice. Auto-layout, the preference formats, the bus
  bit maths and the hierarchy authoring operations are delegated to the pure
  modules below.
- **`layout.js`** — the **auto-layout** for circuits without coordinates
  (longest-path column layering over the wire graph's *strongly connected
  components*, so latches and other feedback loops stack in one column instead
  of drifting apart), and **`fitView`**, the zoom/centre maths behind **Fit**:
  given a bounding box, a canvas size and the overlay insets, it returns the
  camera, clamped to a zoom band and pinned to the start of the band when even
  the minimum zoom is too far. Pure / DOM-free, so both are unit-testable.
- **`session.js`** — the formats for everything the browser remembers, each
  with its own key and version: the autosaved **session** (circuit, definitions,
  open definition), the **bottom-panel** height and expanded flag (with
  `panelLimits` / `clampPanelHeight` / `expandedPanelHeight`), the collapsed
  **examples bar**, and the **waveform** row height and fitted flag. Every
  parser returns `null` for corrupt, wrong-version or malformed data so the UI
  falls back to its shipped default rather than trusting `localStorage`. Pure.
- **`hierarchy.js`** — the **subcircuit authoring** operations the inspector and
  toolbar call: the port order an instance's pins follow (position, then name —
  the same sort as `hierarchy.py:def_ports`, so the canvas and the server agree),
  port and definition **rename** (rewiring every scope), **duplicate**, and
  **encapsulate** (a selection becomes a definition, its crossing wires becoming
  ports named after the net that crosses). Each validates before mutating, so a
  rejected name leaves the circuit untouched. Pure.
- **`bits.js`** — the bus-value maths behind the Inputs panel's per-bit toggles:
  `busBits` / `bitLabels` for the MSB-first display, `toggleBit` for a click, and
  the mask that keeps the row honest about the width-clipped value the engine
  holds. Deliberately arithmetic rather than JavaScript's `<<`/`^`, which convert
  to a *signed 32-bit* integer and would misbehave on the top bit of a 32-bit
  bus. Pure.
- **`waves.js`** — `WaveformView`: digital lanes for 1-bit signals and value
  bars for buses, wheel-zoom and drag-pan over time, and **row** height as a
  separate axis — `Ctrl+wheel` zooms rows, `fitRows()` solves row height so
  every visible trace fits the panel (asking `app.js` to grow the panel when the
  rows have already hit their legible floor), and hover identifies a trace by
  name and value once rows are too short to carry labels. The scrolling element
  is assigned by `app.js` rather than guessed, and both the available height and
  the overflow are measured from the DOM instead of estimated.

`editor.js`, `waves.js`, `layout.js`, `session.js`, `hierarchy.js`, and `bits.js`
are ES-module–exported and DOM-free at import, so a dependency-free
**`node --test`** suite under `static/tests/` drives them directly (with a small
fake canvas/`window`/`localStorage`); gestures and rendering are still verified
in a real browser.

The browser keeps the authoritative circuit; the server copy exists so the
API/CLI can drive the same state.
