# digisim

A web-based digital logic simulator: draw circuits on a canvas, simulate them
live (combinational + sequential), and inspect waveforms.

- **Engine:** pure-Python event-driven simulator (`src/digisim`)
- **Server:** FastAPI (`src/digisim/server`)
- **Frontend:** vanilla JS + canvas

Work in progress — see the README for the roadmap.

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

Then open http://127.0.0.1:8000 — pick an example, toggle inputs, and
run/step the simulation. Waveforms appear below the output table.

## API

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/circuit` | GET / POST | get / load+validate a circuit JSON |
| `/api/simulate` | POST | `{steps, inputs?}` → outputs, signals, waveforms |
| `/api/reset` | POST | back to power-on state |
| `/api/examples` | GET | bundled example circuits |
| `/api/examples/{name}` | GET | one example's circuit JSON |

## Roadmap

- [x] Milestone 1: engine, CLI, examples, tests
- [x] Milestone 2: FastAPI server + minimal UI round-trip
- [ ] Milestone 3: schematic editor (canvas)
- [ ] Milestone 4: waveform viewer, polish, docs