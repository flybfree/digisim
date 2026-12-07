# digisim

A web-based digital logic simulator: draw circuits on a canvas, simulate them
live (combinational + sequential), and inspect waveforms.

- **Engine:** pure-Python event-driven simulator (`src/digisim`)
- **Server:** FastAPI (`src/digisim/server`)
- **Frontend:** vanilla JS + canvas, no build step

![schematic editor with waveforms](docs/screenshot.jpg)

## Quick start

```sh
uv sync
uv run pytest
uv run python -m digisim run examples/half_adder.json --truth-table
```

## Web UI

```sh
uv run uvicorn digisim.server.app:app
```

Then open http://127.0.0.1:8000.

### Controls

| Action | How |
| --- | --- |
| Place a component | Click a palette button, then click the canvas |
| Wire pins | Drag from any pin to a pin on another component |
| Move / select | Drag a component; click to select |
| Delete | Select, then press `Delete` (or the inspector's Delete) |
| Pan / zoom canvas | Drag empty space / mouse wheel |
| Cancel placement | Right click or `Esc` |
| Simulate | **Run** (N steps), **Step** (1 step), **Reset** |
| Inspect | Click a component: label, value, clock period; **Truth table**, **Export**/**Import** JSON |
| Waveforms | Bottom panel: toggle signals, wheel-zoom, drag-pan |

Bundled examples: half adder, SR latch, 2-bit ripple counter, 4-bit register.

## API

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/circuit` | GET / POST | get / load+validate a circuit JSON |
| `/api/simulate` | POST | `{steps, inputs?}` → outputs, signals, waveforms |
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

Component types: `input`, `output`, `constant`, `clock`, `and`, `or`, `not`,
`xor`, `xnor`, `nand`, `nor`, `buff`, `d_ff`, `t_ff`, `jk_ff`, `sr_ff`.
Flip-flops sample on a rising edge of their `C` pin; edges cascade within a
step, so ripple (asynchronous) counters work. Combinational loops raise an
oscillation error instead of hanging.

## Roadmap

- [x] Milestone 1: engine, CLI, examples, tests
- [x] Milestone 2: FastAPI server + minimal UI
- [x] Milestone 3: canvas schematic editor
- [x] Milestone 4: waveform viewer, truth table, import/export

Deferred to v2: buses, sub-circuit hierarchy, propagation delays, Verilog
import, undo/redo, browser-side JS tests.