# digisim

A web-based digital logic simulator: draw circuits on a canvas, simulate them
live (combinational + sequential), and inspect waveforms.

- **Engine:** pure-Python event-driven simulator (`src/digisim`)
- **Server:** FastAPI (`src/digisim/server`)
- **Frontend:** vanilla JS + canvas, no build step

![4-bit adder: bus wires, waveform lanes, truth table](docs/screenshot.png)

## Quick start

```sh
uv sync
uv run pytest
uv run python -m digisim run examples/half_adder.json --truth-table
uv run python -m digisim serve      # web UI, opens your browser
```

## Download (no Python required)

Each [release](https://github.com/flybfree/digisim/releases) carries one
executable per platform with the engine, the web UI and the thirteen examples
inside. Nothing to install, no interpreter needed:

| Platform | File |
| --- | --- |
| Linux x86-64 | `digisim-<version>-linux-x86_64` |
| Windows x86-64 | `digisim-<version>-windows-x86_64.exe` |

Double-click it, or start it in a terminal to see its address:

```sh
./digisim-0.1.7-linux-x86_64
# digisim 0.1.7 — http://127.0.0.1:8737/
#   examples: /tmp/_MEI00017b36eSWAaf/examples   (its own bundled copy)
#   press Ctrl+C, or Quit in the app, to stop
```

It serves on port 8737 (another if that is busy) and opens your browser. Flags worth knowing:
`--no-browser`, `--port`, `--host`, `--print-url` (for scripts),
`--examples DIR` to serve your own circuit library instead of the bundled one.
When a download misbehaves, `GET /api/info` reports which files that copy
actually found. Building the binaries is covered in
[docs/development.md](docs/development.md#building-standalone-executables).

### Verify what you downloaded

Each release carries `CHECKSUMS.txt` with the SHA-256 of every binary, computed
by CI over the bytes being published. Put it in the same directory as the
downloads and check:

```sh
sha256sum -c CHECKSUMS.txt                        # Linux
```

```powershell
Get-FileHash .\digisim-0.1.7-windows-x86_64.exe   # Windows: compare the hash
```

### First run

**Windows.** digisim is not code-signed, so SmartScreen says *"Windows protected
your PC"* the first time. Click **More info** → **Run anyway**. The prompt is
about download reputation, not malware: a certificate costs roughly $120–300 a
year (or $9.99/month through Azure Artifact Signing, which individuals can get
only in the US and Canada) and would not remove this prompt, because SmartScreen
trusts install history rather than the certificate. For a hobby project that
money buys very little, so the binaries are unsigned and the checksum above is
how you confirm you got the real file.

**Linux.** `chmod +x` the file if your browser did not keep the executable bit,
then run it.

## Documentation

| Doc | Contents |
| --- | --- |
| [docs/index.md](docs/index.md) | Overview and table of contents |
| [docs/getting-started.md](docs/getting-started.md) | Install, first simulation, dev server |
| [docs/user-guide.md](docs/user-guide.md) | Web UI walkthrough: editor, wiring, subcircuits, waveforms |
| [docs/circuit-json.md](docs/circuit-json.md) | File format: every component type, buses, subcircuits, validation |
| [docs/api.md](docs/api.md) | REST endpoints, CLI flags, Python API |
| [docs/architecture.md](docs/architecture.md) | Engine internals: settling, clocking, flattening |
| [docs/development.md](docs/development.md) | Repo layout, tests, adding a component |

## Web UI

```sh
uv run python -m digisim serve
```

That serves on port 8737 (another if busy) and opens your browser. For a headless
box where opening a browser would be a lie, use uvicorn directly:

```sh
uv run uvicorn digisim.server.app:app --port 8000
```

### Controls

| Action | How |
| --- | --- |
| Place a component | Click a palette button, then click the canvas |
| Wire pins | **Click a pin** — it lights up and all connectable pins glow; click one to connect (or just drag pin-to-pin) |
| Move / select | **Click a component** — it glows to show it's selected; drag it (or any selected part) to move |
| Multi-select | Drag on empty canvas (marquee); Shift+click adds/removes; drag one selected part moves the whole group |
| Pan / zoom canvas | Space+drag or middle-drag / mouse wheel |
| Align / distribute | Align bar appears top-left with 2+ components selected; distribute needs 3 |
| Delete | Select, then press `Delete` (or the inspector's Delete) |
| Undo / redo | `Ctrl+Z` / `Ctrl+Shift+Z` (or `Ctrl+Y`), or the toolbar buttons |
| Cancel | Right-click or `Esc` (dismisses a pending wire first, then placement/selection) |
| Simulate | **Run** (N steps), **Step** (1 step), **Reset** |
| Fit in view | **Fit** button or `Shift+F` — reframe after growing the bottom panel |
| Gate symbols | **Shapes** button toggles ANSI/IEEE Std 91 styles: distinctive shapes (D-AND, crescent OR, bubbled NOT…) ↔ ANSI boxes (`&`, `≥1`, `=1`) |
| Propagation delays | **Delays** button turns on per-component **Delay** (in steps) — ripple, hazards and ring oscillators become visible; off by default |
| Inspect | Click a component: label, value, width/bits, clock period, delay; **Truth table** |
| Drive inputs | I/O Status panel: checkbox for a 1-bit input; for a bus, **click the individual bit buttons** (MSB left) or type the number — the two stay in sync, and bits show the value the engine holds after masking to the width |
| Save / load | **Export** / **Import** a `.json` file; **Copy JSON** puts the circuit on the clipboard and **Paste JSON** loads one back (or via a paste box) — share without a file. Work also **autosaves** to the browser |
| Waveforms | Bottom panel: toggle signals, wheel-zoom, drag-pan; bus lanes show hex values. Drag the strip above it, or **Alt+W**, to grow the panel; **Alt+B** hides it to give the canvas the room |
| See every trace | **Fit rows** in the waveform header squeezes all traces into the panel, growing it if needed; **Ctrl+wheel** zooms rows, and **hovering** names the trace when rows are too short to carry labels |
| Examples bar | Click **▸ Examples** (or **Alt+E**) to collapse it to a pill and hand the canvas back; the choice is remembered |

Bundled examples:

- **Half adder** — XOR sum with an AND carry.
- **SR latch** — cross-coupled NOR latch with active-low set and reset.
- **2-bit ripple counter** — toggle flip-flops cascaded edge to edge.
- **4-bit register** — D flip-flops loaded in parallel on a clock.
- **4-bit adder** — bus adder with carry in and carry out.
- **Full adder** — two half-adder subcircuits and a carry OR.
- **4-bit ripple adder** — hierarchy end to end: four full-adder slices, each
  defined once and built from half-adder definitions, with `Split`/`Merge`
  carrying 4-bit buses in and out.
- **DMUX router** — one 4-bit input steered to one of two outputs.
- **4-bit ALU** — sixteen operations selected by a 4-bit `Sel` (logic,
  add/subtract and barrel shifts), with zero, carry, less-than and signed
  overflow flags.
- **4-bit comparator** — `A > B`, `A < B`, `A = B` from an MSB-priority
  bit cascade, exactly one flag asserted.
- **Barrel shifter** — shifts a 4-bit value left or right by 0–3 in a single
  step, built from a mux cascade.
- **Universal shift register** — clocked hold / shift right / shift left /
  parallel load, selected by two mode bits.
- **7-segment decoder** — BCD digit to seven segment outputs, drawn as a
  decoder plus an AND array and an OR plane, driving a seven-segment display; codes above 9 blank the display.

### Saved circuits as building blocks

Opening an example, **Import** or **Paste JSON** while the canvas has work on it
asks whether to **Add as block** or **Replace**. A block appears in the **Sub**
palette; its Input and Output components become its pins, and so do its clocks
(wire a Clock to them). Constants, switches, LEDs and displays stay inside the
block. Replacing is undoable.

## API

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/circuit` | GET / POST | get / load+validate a circuit JSON |
| `/api/simulate` | POST | `{steps, inputs?, delays?}` → outputs, signals, waveforms |
| `/api/reset` | POST | back to power-on state |
| `/api/truth-table` | POST | enumerate inputs for combinational circuits |
| `/api/examples` | GET | bundled example circuits |
| `/api/examples/{name}` | GET | one example's circuit JSON |

## Circuit JSON

```jsonc
{
  "name": "Half Adder",
  "components": [
    { "id": "a", "type": "input", "label": "A", "x": 0, "y": 0 },
    { "id": "xor1", "type": "xor", "x": 5, "y": 0 },
    { "id": "sum", "type": "output", "label": "Sum", "x": 10, "y": 0 }
  ],
  "wires": [
    { "from": ["a", "out"], "to": ["xor1", "a"] }
  ]
}
```

Component types: `input`, `switch_8`, `led_8`, `output`, `seven_seg` (needs a decoder), `seven_seg_hex` (decodes automatically), `constant`, `clock`, `and`, `or`, `not`,
`xor`, `xnor`, `nand`, `nor`, `buff`, `d_ff`, `t_ff`, `jk_ff`, `sr_ff`, plus
bus types `merge`, `split`, `and_n`, `or_n`, `xor_n`, `not_n`, `adder`, `mux`,
`dmux` and hierarchy type `sub` (with a `def` field, see below).
Flip-flops sample on a rising edge of their `C` pin; edges cascade within a
step, so ripple (asynchronous) counters work. Combinational loops raise an
oscillation error instead of hanging — unless something in the loop has a
`delay`, which turns it into an oscillator (see below).

### Buses

Multi-bit nets are carried on wires as a single value. `input`, `constant` and
`output` take a `width`; bus gates, `adder`, `mux`, `dmux`, `merge` and
`split` take a `bits` parameter. Wires between pins of different widths are
rejected:

```jsonc
{
  "name": "4-bit Adder",
  "components": [
    { "id": "a", "type": "constant", "label": "A", "value": 6, "width": 4 },
    { "id": "add", "type": "adder", "bits": 4 },
    { "id": "sum", "type": "output", "label": "Sum", "width": 4 },
    { "id": "cout", "type": "output", "label": "Cout" }
  ],
  "wires": [
    { "from": ["a", "out"], "to": ["add", "a"] },
    { "from": ["add", "sum"], "to": ["sum", "in"] },
    { "from": ["add", "cout"], "to": ["cout", "in"] }
  ]
}
```

In the editor, bus pins are drawn as squares and bus wires are thick blue; the
inspector exposes **Width**/**Bits**. A bus `input` gets a row of clickable bit
buttons in the I/O Status panel — one per bit, MSB left, alongside the numeric
field — so `1001` is four clicks rather than a typed `9`. In waveforms, bus
lanes plot the value with hex labels. Truth tables enumerate 1-bit inputs and
hold bus inputs at their current value; bus outputs render as `15 (0xf)`.

### Subcircuits (hierarchy)

A circuit JSON may define reusable blocks under `"subcircuits"`. A definition
is an ordinary circuit whose boundary is formed by `input`/`output`
components — their ids become the instance's pin names. Instances use type
`"sub"` with a `"def"` field:

```jsonc
{
  "components": [
    { "id": "a", "type": "input", "label": "A" },
    { "id": "ha1", "type": "sub", "def": "half_adder", "label": "HA1" },
    { "id": "S", "type": "output", "label": "S" }
  ],
  "wires": [
    { "from": ["a", "out"], "to": ["ha1", "a"] },
    { "from": ["ha1", "sum"], "to": ["S", "in"] }
  ],
  "subcircuits": {
    "half_adder": { "components": [ /* ... */ ], "wires": [ /* ... */ ] }
  }
}
```

The server **flattens** instances before simulating (`src/digisim/hierarchy.py`):
internal components get instance-prefixed ids (`ha1/x1`), driven input ports
are wired straight to the external driver, and output ports stay observable
as `ha1/sum` in the I/O Status panel, signal overlays, waveforms and truth
tables. Definitions may nest; cycles are rejected with a clear error.

In the editor: **New sub** creates a definition and drops you into it; its name
then appears in the dashed **Sub** palette to place instances. A port's name is
its component id, so the inspector's **Port** field is what names an instance's
pins — renaming one rewrites the wires inside the definition and every instance
wire elsewhere, as one undo step. Pins are ordered by the ports' position, so
dragging a port up or down reorders them on every instance. **Encapsulate**
does the mechanical half: select components, name the block, and the wires
crossing its edge become ports named after the net that crosses. **Rename** and
**Duplicate** are on the definition bar. Double-click an instance (or use the
inspector's **Edit subcircuit**) to edit the definition — every instance updates.
`Done` validates and applies; **Delete subcircuit** removes the definition and
all instances. The [4-bit Ripple Adder example](examples/ripple_adder_4bit.json)
is built this way: one half-adder definition, one full-adder definition built
from two of them, and four of those slices with the carry rippling between them.

### Undo / redo

Every structural edit is recorded: placement, wiring, deletion, moves and
inspector changes. `Ctrl+Z` / `Ctrl+Shift+Z` (also `Ctrl+Y`) or the toolbar
buttons undo and redo, inside subcircuit editing too.

### Gate symbols

Scalar gates render as **ANSI/IEEE Std 91** symbols. The **Shapes** button in
the toolbar toggles the two standard styles:

- **Distinctive shapes** — D-shaped AND, crescent OR, double-backed XOR,
  amplifier triangles, and complement bubbles on NOT/NAND/NOR/XNOR.
- **ANSI boxes** — rectangles with qualification labels: `&`, `≥1`, `=1`, `1`,
  plus a bubble for negated outputs.

Flip-flops show a small edge-trigger triangle at their `C` pin. The choice is
remembered in `localStorage`; bus gates, adders, muxes and subcircuits keep
box forms in both modes.

### Propagation delays

Any component may carry `"delay": N` — a non-negative count of **steps** it
takes for its outputs to show a change. Delays are inert until asked for:
`Simulation(circuit, delays=True)`, `"delays": true` on `/api/simulate`, the
**Delays** button in the UI, or `--delays` on the CLI. With them off the engine
takes its original run-to-fixed-point path and the field is ignored.

```jsonc
{ "id": "inv", "type": "not", "delay": 2 }
```

A zero-delay feedback loop is still an error, but a delayed one is a working
**ring oscillator**; a chain of `delay: 1` gates lags one step per gate; a
ripple counter's bits stagger instead of bunching into one step; and static
hazards appear as glitch pulses in the waveform. A change that reverses itself
before its delay elapses never publishes, so pulses narrower than the delay are
filtered out — as they are by real gates.

The **truth table** always settles instantly: it reports what the circuit
settles to, not when it gets there.

## Roadmap

- [x] Milestone 1: engine, CLI, examples, tests
- [x] Milestone 2: FastAPI server + minimal UI
- [x] Milestone 3: canvas schematic editor
- [x] Milestone 4: waveform viewer, truth table, import/export
- [x] Buses: multi-bit nets, merge/split, bus gates, adder, mux
- [x] Hierarchy: subcircuits with instance flattening
- [x] Undo/redo
- [x] Autosave (localStorage), clipboard Copy/Paste JSON, dev cache-busting
- [x] Frontend unit tests (`node --test`, no deps)
- [x] Opt-in propagation delays — hazards, ripple timing, ring oscillators
- [x] Twelve bundled examples, each with a behaviour test in `tests/test_examples.py`
- [x] Resizable bottom panel, collapsible examples bar, dense waveform rows
      (fit-all-traces, row zoom, hover readout)
- [x] Standalone executables for Linux and Windows (`digisim serve`, bundled
      examples and UI, CI builds both platforms)

Deferred: Verilog import.
Full working backlog: [TODO.md](TODO.md).