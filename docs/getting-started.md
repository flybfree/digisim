# Getting started

## Requirements

- Python 3.12+ ([uv](https://docs.astral.sh/uv/) recommended)
- A modern browser

No build step: the frontend is plain ES modules + canvas, served statically.

Neither is needed if you only want to *use* digisim: the
[releases](https://github.com/flybfree/digisim/releases) page carries a
single-file executable for Linux and Windows with everything inside.
[Building standalone executables](development.md#building-standalone-executables)
covers making your own.

The executables are **not code-signed** — digisim is a hobby project and a
certificate would not remove SmartScreen's first-run prompt anyway, since that
tracks download reputation rather than the certificate. Expect *"Windows
protected your PC"* and choose **More info → Run anyway**; `CHECKSUMS.txt`
alongside the downloads is how you verify you have the real binary. See
[First run](../README.md#first-run).

## Install

```sh
git clone https://github.com/flybfree/digisim
cd digisim
uv sync          # creates .venv; installs fastapi + uvicorn, plus pytest,
                 # httpx2 (TestClient) and pyinstaller for development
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
uv run python -m digisim serve
```

It prints the address it chose — port 8737 on 127.0.0.1 if free — and opens your
browser. Use `uv run uvicorn digisim.server.app:app --port 8000` when you want a
fixed address, or `digisim serve --no-browser` where there is no browser. Then:

1. Click an example, e.g. `full_adder` — the schematic loads on the canvas.
2. Toggle inputs in the **I/O Status** panel — a checkbox for a 1-bit input, a
   clickable button per bit (plus a number field) for a bus; wires and pins
   recolor live (green = high, blue = nonzero bus).
3. Press **Run** to advance the simulation and watch the waveform panel.
4. Click any component to open the inspector (label, value, width, …).
5. Place parts from the palette (Sources / Gates / Memory / Bus / Sub), drag
   pin-to-pin to wire.

The **Examples** bar along the bottom of the canvas holds the thirteen bundled
circuits; it collapses to a pill with **Alt+E** when you want the space back, and
the bottom panel can be dragged taller (or **Alt+W**) when you want more
waveform.

Full walkthrough: [User guide](user-guide.md).

## Run the tests

```sh
uv run pytest                                    # 146 tests: engine, buses,
                                                 # hierarchy, API, CLI, examples,
                                                 # packaging
node --test src/digisim/server/static/tests/*.test.js   # 55 frontend tests, no deps
```

## Next steps

- Draw something: [User guide](user-guide.md)
- Author circuits by hand or programmatically: [Circuit JSON format](circuit-json.md)
- Drive it from code: [Python API](api.md#python-api)
