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