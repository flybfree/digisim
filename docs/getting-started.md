# Getting started

## Requirements

- Python 3.12+ ([uv](https://docs.astral.sh/uv/) recommended)
- A modern browser

No build step: the frontend is plain ES modules + canvas, served statically.

## Install

```sh
git clone https://github.com/flybfree/digisim
cd digisim
uv sync          # creates .venv, installs fastapi + uvicorn + pytest (+ httpx2 for dev)
```

With plain pip instead:

```sh
python -m venv .venv && . .venv/bin/activate
pip install -e .
pip install httpx2   # only needed for the API tests (fastapi TestClient)
```

## Your first simulation (CLI)

```sh
uv run python -m digisim run examples/half_adder.json --truth-table
```

```
A B | Sum Carry
0 0  | 0 0
0 1  | 1 0
1 0  | 1 0
1 1  | 0 1
```

Step through a sequential example and print waveforms:

```sh
uv run python -m digisim run examples/ripple_counter.json --steps 12 --wave
```

See the [CLI reference](api.md#cli) for all flags.

## The web UI

```sh
uv run uvicorn digisim.server.app:app
```

Open **http://127.0.0.1:8000**. Then:

1. Click an example, e.g. `full_adder` — the schematic loads on the canvas.
2. Toggle inputs in the **Outputs** panel; wires and pins recolor live
   (green = high, blue = nonzero bus).
3. Press **Run** to advance the simulation and watch the waveform panel.
4. Click any component to open the inspector (label, value, width, …).
5. Place parts from the palette (Sources / Gates / Memory / Bus / Sub), drag
   pin-to-pin to wire.

The **Examples** bar along the bottom of the canvas holds the twelve bundled
circuits; it collapses to a pill with **Alt+E** when you want the space back, and
the bottom panel can be dragged taller (or **Alt+W**) when you want more
waveform.

Full walkthrough: [User guide](user-guide.md).

## Run the tests

```sh
uv run pytest                                    # 114 tests: engine, buses,
                                                 # hierarchy, API, CLI, examples
node --test src/digisim/server/static/tests       # 55 frontend tests, no deps
```

## Next steps

- Draw something: [User guide](user-guide.md)
- Author circuits by hand or programmatically: [Circuit JSON format](circuit-json.md)
- Drive it from code: [Python API](api.md#python-api)
