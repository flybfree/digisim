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
| [Development](development.md) | Repo layout, tests, adding a component, building the standalone executables |

![schematic editor](screenshot.png)

## At a glance

```sh
uv sync
uv run python -m digisim serve             # web UI, opens your browser
uv run python -m digisim run examples/half_adder.json --truth-table
uv run pytest
```

Want no Python at all? The [releases](https://github.com/flybfree/digisim/releases)
page has a single-file executable for Linux and Windows; see
[Development](development.md#building-standalone-executables) for how they are made.
