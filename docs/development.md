# Development

## Repo layout

```
pyproject.toml            # uv-managed; hatchling build; pytest config
src/digisim/
  core.py                 # Component base, Value model, Input/Constant/Clock/Output, Wire, errors
  gates.py                # AND/OR/NOT/XOR/XNOR/NAND/NOR/BUFF
  sequential.py           # FlipFlop base + DFF/TFF/JKFF/SRFF
  buses.py                # merge/split, bitwise gates, adder, mux, dmux + BUS_TYPES
  circuit.py              # Circuit: graph indexes, validation, COMPONENT_TYPES, from_json/file
  sim.py                  # Simulation: settle queue, clocked step + edge cascading, opt-in delays, reset
  waveforms.py            # WaveformRecorder
  hierarchy.py            # subcircuit flattening (raises CircuitError)
  cli.py                  # `python -m digisim run …`, build_truth_table
  server/
    app.py                # FastAPI routes + shared State + /api/examples
    static/
      index.html styles.css
      app.js              # panels, palette, inspector, subcircuit flow, history wiring
      editor.js           # canvas editor + ANSI/IEEE 91 gate symbols
      waves.js            # waveform viewer: time zoom/pan, row zoom, fit-all-rows, hover
      layout.js           # pure auto-layout (SCC-condensed layering) + fitView — unit-tested
      session.js          # localStorage formats + validation (session, panel,
                          #   examples bar, waveform rows) — unit-tested
      tests/              # node --test suite (no deps): dom-stub.js + *.test.js
examples/*.json           # bundled circuits (served by /api/examples)
tests/                    # pytest: engine, buses, hierarchy, API (TestClient), CLI, examples
docs/                     # this documentation
```

## Dev loop

```sh
uv sync
uv run pytest              # full suite (114 tests, ~1.5s)
node --test src/digisim/server/static/tests   # frontend unit tests (no deps, 55 tests)
uv run uvicorn digisim.server.app:app --reload --port 8765
```

Static frontend files are served with `Cache-Control: no-cache`, so the
browser revalidates them on every load — an edited `editor.js` or
`styles.css` appears on a **normal reload** (unchanged files come back as
cheap `304`s via the built-in ETag). No hard-reload dance. Set
`DIGISIM_CACHE_CONTROL="public, max-age=3600"` to opt into real caching when
hosting digisim somewhere permanent.

`node --check src/digisim/server/static/*.js` catches JS syntax errors
cheaply before loading the page.

## Frontend tests (`node --test`)

The `static/` logic is covered by a dependency-free suite using Node's built-in
test runner — no npm install, no build step:

```sh
node --test src/digisim/server/static/tests   # or: node --test "<...>/tests/*.test.js"
```

- `editor.js` and `waves.js` are ES-module–exported and free of top-level DOM
  access, so they import under Node directly; the pure bits (`autoLayout`, the
  autosave format) live in `layout.js` / `session.js` for the same reason.
- `tests/dom-stub.js` provides a tiny fake `window` / `document` / `localStorage`
  and a recording 2D context (`makeCanvas` / `makeContext`) so `Editor` and
  `WaveformView` can be constructed and driven without a browser.
- Coverage: pin definitions and widths, geometry, pin hit-testing / capture
  circles, wiring (`_addWire` direction, width mismatch, dedup), selection /
  marquee / align, undo/redo, `autoLayout` (incl. latch collapsing), `fitView`
  (zoom/inset/clamp maths), the localStorage formats (session, panel height,
  examples-bar collapse, waveform row height — including the junk they reject),
  and waveform lanes: row height clamping, fit-rows solving, the ask to grow the
  panel, dense-mode gutter, and pointer-to-lane mapping.
- **Gesture/rendering** (real mouse input, drawing) is still verified manually
  in the browser — open an example, exercise the feature, check the console is
  clean. The unit suite guards the logic; the browser is the source of truth for
  feel. A thin Playwright layer can cover gestures later if wanted.

## Testing conventions

- Engine features get pytest coverage in the matching `tests/test_*.py`;
  wire up circuits with the `sim_for(components, wires)` helper in
  `tests/test_buses.py`.
- Propagation delays are covered by `tests/test_delays.py`, which pins both
  halves of the contract: with `delays=False` a component's `delay` is ignored
  (the classic instant settle must not change), and with it on, per-gate lag,
  ring oscillation, superseded-pulse filtering, FF state and hazards behave as
  documented. `tests/test_api.py` covers the `/api/simulate` `delays` flag and
  `tests/test_cli.py` the `--delays` switch.
- Every bundled example has a behaviour test in `tests/test_examples.py` —
  new examples must come with one.
- API tests use `fastapi.testclient.TestClient` (needs `httpx2`, in the dev
  group).
- Frontend logic is tested with `node --test` (no deps) in
  `src/digisim/server/static/tests/` — see **Frontend tests** above. New pure
  editor/layout/session helpers should come with a case there.

## Adding a component

Walk-through: adding a hypothetical `NAND4` (4-input NAND).

1. **Engine** — define the class where it belongs (new file or `gates.py`):

   ```python
   class NAND4(Component):
       type = "nand4"
       input_pins = ("a", "b", "c", "d")
       output_pins = ("out",)

       def evaluate(self, time):
           return {"out": not all(self.inputs[p] for p in self.input_pins)}
   ```

   Edge-triggered devices subclass `FlipFlop` and implement `on_edge()`.
   Multi-bit parts override `pin_width()` and expose `bits` (see
   `buses.Mux`), and must be added to `BUS_TYPES` so `circuit._build_component`
   passes `bits` through; scalar-only parts go in `GATE_TYPES`/`FLIP_FLOP_TYPES`.

2. **Tests** — truth-table-level tests plus, if it takes JSON fields, a
   `from_json` round-trip test.

3. **Editor** (`editor.js`) — add pins to `PINS` (or the `busPinsFor`
   switch for bus parts), a size in `compSize`, and, if it should render as a
   symbol, entries in `GATE_SHAPES`/`GATE_BASE`/`ANSI_BOX_LABEL`/`FALLBACK_LABEL`.
   If placement needs extra defaults (like `bits: 4`), extend the lists in
   the place-component handler.

4. **UI** (`app.js`) — a palette button, and an inspector field if it has
   editable parameters (mirror the Bits/Period blocks).

5. **Docs** — the tables in [circuit-json.md](circuit-json.md); the README
   component list; an example JSON + its test if it enables something new.

## Frontend conventions worth keeping

Three mechanisms have caused real bugs; they are cheap to keep and cheap to
break.

- **The canvas backing store must match its CSS box.** `canvas.width/height`
  are device pixels (`CSS px x devicePixelRatio`) and the context is scaled by
  the same factor, so any drift between the two stretches the drawing while
  hit-testing keeps using honest CSS pixels — clicks then select the component
  *above* the one under the cursor. `Editor._syncSurface()` re-checks it at the
  start of every `render()`, so a stale surface cannot survive to the next
  frame; a `ResizeObserver` on the canvas covers size changes that never fire a
  window `resize`. Assert it in any probe: `canvas.height === box.height x dpr`.
- **Overlay insets are measured, not hardcoded.** The examples bar, align bar
  and inspector float over the canvas and declare their edge with
  `data-overlay="top|bottom|left|right"`; `Editor._overlayInsets()` asks the DOM
  how much of each edge they have actually claimed. Fit uses what is left. Hard
  numbers go stale the moment a bar wraps (the examples bar does, as the library
  grows), and content fitted underneath becomes unclickable.
- **Preference parsing stays pure.** Anything read from `localStorage` is parsed
  by a `session.js` function that returns `null` for unusable input, so the UI
  falls back to the shipped default instead of trusting the store. Keep those
  helpers DOM-free and give each key its own version field.

### Verifying what the canvas shows

Screenshots lie and synthetic clicks can be circular — computing a click point
with `toScreen` and asserting the hit test agrees proves nothing, because both
sides use the same transform. When it matters, read the pixels and check the
invariant, and remember two probes that have already produced false verdicts
here:

- index `ImageData` with **integers** — a loop starting at `x = 20 * dpr` makes
  every lookup `undefined` and reports a blank canvas;
- don't derive row height from the canvas height: `max(120, …)` means a short
  waveform is padded, so the division lies about where the lanes are.

## Design rules worth keeping

- **`evaluate()` must stay pure** w.r.t. simulation state (read only
  `self.inputs`/`self.time`); state changes belong in `on_edge()`/`set()`.
- Anything observable is a `signal_snapshot()` entry keyed `comp.pin`;
  don't invent parallel value channels.
- Validation happens at **load time** (`Circuit.__init__` / `from_json`),
  so the simulator can assume a clean graph; raise `CircuitError` with an
  actionable message — it surfaces verbatim in the red UI banner.
- Subcircuit flattening must stay lossless for the editor: the server
  always round-trips `Circuit.source`, and the editor posts whole payloads.
- Keep the frontend framework-free: ES modules, canvas, `fetch`.

## Git conventions

Small, self-contained commits with a subject + explanatory body (see
`git log`). Work on `main`; `git push` when green (`uv run pytest` first).
