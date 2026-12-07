# digisim documentation

A web-based digital logic simulator: draw circuits on a canvas, simulate them
live (combinational + sequential), and inspect waveforms. Pure-Python engine,
FastAPI server, vanilla-JS canvas frontend.

## Contents

| Doc | What's in it |
| --- | --- |
| [Getting started](getting-started.md) | Install, first simulation, dev server |
| [User guide](user-guide.md) | The web UI: editor, wiring, simulation, waveforms, subcircuits |
| [Circuit JSON format](circuit-json.md) | File format, every component type, buses, subcircuits |
| [REST & CLI reference](api.md) | HTTP endpoints, payloads, errors, command line, Python API |
| [Architecture](architecture.md) | Engine internals: settling, clocking, flattening, module map |
| [Development](development.md) | Repo layout, tests, adding a component |

![schematic editor](screenshot.png)

## At a glance

```sh
uv sync
uv run uvicorn digisim.server.app:app      # web UI at http://127.0.0.1:8000
uv run python -m digisim run examples/half_adder.json --truth-table
uv run pytest
```
