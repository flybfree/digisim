# REST & CLI reference

## Web server

```sh
uv run uvicorn digisim.server.app:app --port 8000
```

Serves the editor at `/` and a JSON API under `/api`. The server holds **one
shared circuit + simulation** in memory. Errors come back as
`{"detail": "message"}` — **422** for structural/validation problems,
**409** for oscillation, **404** when no circuit is loaded.

### `GET /api/circuit`

Returns the current circuit as JSON (see [circuit-json.md](circuit-json.md)).

### `POST /api/circuit`

Body: a circuit payload. Loads and validates it (fresh simulation state).
Returns the normalized circuit.

```sh
curl -s -X POST localhost:8000/api/circuit -H 'content-type: application/json' \
  -d @examples/half_adder.json
```

### `POST /api/simulate`

Body: `{"steps": <int ≥ 0>, "inputs": {"<input_id>": <int|bool>, …},
"delays": <bool>}` — all optional (defaults `steps: 1`, no input changes,
`delays: false`).

Sets the given primary inputs, then advances `steps` clock steps (records one
waveform sample per step) or, with `steps: 0`, just re-settles combinational
logic. With `delays: true` each component's `delay` (in steps) is honoured, so
outputs appear late; the default is the classic instant settle. Returns the full
state:

```json
{
  "circuit_name": "Half Adder",
  "time": 4,
  "delays": false,
  "inputs":   [ { "id": "a", "label": "A", "value": 1, "width": 1 }, … ],
  "outputs":  [ { "id": "sum", "label": "Sum", "value": 0, "width": 2 }, … ],
  "signals":  { "a.out": true, "x1.out": true, "ha1/sum": 0, … },
  "waveform": { "signals": ["cout.out", "sum.out"], "samples": [[0, {...}], …] }
}
```

`signals` maps every `comp.pin` (flattened names, `/` for subcircuit
internals) to its value: `bool` for 1-bit, `int` for buses.

`delays` echoes the mode the run actually used, so a client can be truthful
about whether propagation delay was modelled instead of assuming it from the
request.

### `POST /api/reset`

Back to time 0: clocks low, flip-flop states cleared, waveform history
cleared. Input values and the circuit itself are kept. Returns the new state.

### `POST /api/truth-table`

Enumerates all combinations of the circuit's 1-bit inputs (buses hold their
current value) after settling:

```json
{ "inputs": ["a", "b"], "outputs": ["carry", "sum"], "rows": [[false,false,false,false], …] }
```

Errors: **422** if there are no outputs or more than **6** 1-bit inputs
(`MAX_TRUTH_TABLE_INPUTS` in `digisim.cli`).

### `POST /api/quit`

Stops the server; this is the UI's **Quit** button. It needs the header
`X-Digisim: quit` and a request from the same machine, and only works when
started through `digisim serve` or the packaged binary. Otherwise `403`.
`GET /api/info` reports `can_quit`.

### `GET /api/info`

What this server is actually serving. Mostly for a packaged build, where the
question "did the download lose its JavaScript?" cannot be answered from the
outside:

```json
{
  "version": "0.1.4",
  "frozen": true,
  "can_quit": true,
  "static_dir": "/tmp/_MEI00017b36eSWAaf/digisim/server/static",
  "static_ok": true,
  "examples_dir": "/tmp/_MEI00017b36eSWAaf/examples",
  "examples": 13
}
```

`frozen` is true only inside a bundled executable; `static_ok` means
`index.html` was found. `scripts/smoke.py` asserts all of it, including that the
two directories are inside the bundle rather than back on a source tree.

### `GET /api/examples` · `GET /api/examples/{name}`

List bundled examples (`{"name", "path"}` each) or fetch one circuit payload
by file-stem name. Unknown name → 404.

## CLI

```sh
uv run python -m digisim run <circuit.json> [options]
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--steps N` | 16 | Clock steps to run |
| `--delays` | off | Honour each component's `delay` (in steps) instead of settling instantly |
| `--truth-table` | off | Print truth table instead of stepping |
| `--wave` | off | Print an ASCII waveform table after stepping |

Examples:

```sh
uv run python -m digisim run examples/half_adder.json --truth-table
uv run python -m digisim run examples/ripple_counter.json --steps 12 --wave
uv run python -m digisim run examples/ripple_counter.json --steps 20 --delays --wave
```

Input components start at their power-on value (0/low); the CLI has no input
override — set `constant` values in the JSON, or use the Python API below.

## Serving the web UI

```sh
digisim serve [options]          # or: python -m digisim serve
```

The entry point of the standalone executable, and the convenient one in a
checkout: it binds port 8737, serves the UI from it, opens your browser, and
prints the address.

| Flag | Default | Meaning |
| --- | --- | --- |
| `--host` | `127.0.0.1` | interface to bind |
| `--port N` | 8737 | exits `2` if a port you name is taken; `0` picks any free one. Left unset, a busy 8737 reopens the digisim already there, or falls back to a free port |
| `--no-browser` | off | do not open a browser (headless, SSH, CI) |
| `--print-url` | off | print only the URL, for scripts |
| `-v`, `--verbose` | off | uvicorn request logging |
| `--examples DIR` | bundled | serve circuits from `DIR` (sets `DIGISIM_EXAMPLES`) |

Opening the browser is best effort: if there is none, the server keeps running
and prints the URL to open by hand — and because a windowed Windows build has no
console to print to, it pops a message box instead of failing silently.

`DIGISIM_EXAMPLES` and `DIGISIM_CACHE_CONTROL` are the environment knobs the
server reads (examples directory; the `Cache-Control` sent with static files).

## Python API

```python
from digisim.core import Input, Output, Wire, Constant, Clock
from digisim.gates import AND, XOR
from digisim.sequential import DFF
from digisim.circuit import Circuit
from digisim.sim import Simulation, OscillationError

a, b = Input("a"), Input("b")
s, c = Output("sum"), Output("carry")
x1, a1 = XOR("x1"), AND("a1")

circuit = Circuit([a, b, x1, a1, s, c], [
    Wire("a", "out", "x1", "a"), Wire("b", "out", "x1", "b"),
    Wire("a", "out", "a1", "a"), Wire("b", "out", "a1", "b"),
    Wire("x1", "out", "sum", "in"), Wire("a1", "out", "carry", "in"),
])

circuit.set_input("a", 1)          # primary inputs by component id
sim = Simulation(circuit)
sim.settle()                        # combinational settling
print(circuit.signal_snapshot())    # {"a.out": True, ..., "sum.out": True}

sim.run(8)                          # 8 clock steps, waveform-recorded
sim.reset()                         # time 0, states cleared
```

Loading files and subcircuits:

```python
circuit = Circuit.from_file("examples/full_adder.json")  # or Circuit.from_json(dict)
```

Key objects:

| Name | Module | Notes |
| --- | --- | --- |
| `Circuit` | `digisim.circuit` | `from_json` / `from_file` flatten subcircuits; `to_json()` round-trips the original payload; `signal_snapshot()`; `set_input(id, value)` |
| `Simulation` | `digisim.sim` | `Simulation(circuit, delays=False)`, `run(n)`, `settle()`, `reset()`, `set_delays(bool)`, `time`, `recorder` |
| `OscillationError` | `digisim.sim` | Raised when settling exceeds `MAX_SETTLE_ITERS` (100 000) — usually a combinational loop or unsynchronized async feedback |
| `WaveformRecorder` | `digisim.waveforms` | `samples` → `[(time, {signal: value})]`, `signals()`, `series(name)` |
| `build_truth_table` | `digisim.cli` | The dict returned by `POST /api/truth-table` |
| `flatten_json` | `digisim.hierarchy` | Standalone subcircuit flattening (raises `CircuitError`) |

Custom components: subclass `digisim.core.Component`, set `type`,
`input_pins`, `output_pins`, implement `evaluate(time) -> {pin: value}`
(edge-triggered devices also implement `on_edge()` and read `self.inputs`
there), then register the class in the appropriate `TYPES`/`BUS_TYPES` map —
see [development.md](development.md).
