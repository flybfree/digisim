"""FastAPI server: serves the static UI and the simulation API.

Run with::

    uv run uvicorn digisim.server.app:app
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from digisim.circuit import Circuit
from digisim.cli import build_truth_table
from digisim.core import CircuitError, OscillationError, _bits_to_int
from digisim.sim import Simulation

STATIC_DIR = Path(__file__).parent / "static"
EXAMPLES_DIR = Path(
    os.environ.get("DIGISIM_EXAMPLES", Path(__file__).resolve().parents[3] / "examples")
)
# Static assets always revalidate by default so edited JS/CSS reload without
# a hard refresh. Set DIGISIM_CACHE_CONTROL (e.g. "public, max-age=3600") to
# opt into real caching when serving digisim somewhere permanent.
CACHE_CONTROL = os.environ.get("DIGISIM_CACHE_CONTROL", "no-cache")


class RevalidatingStaticFiles(StaticFiles):
    """Static files that the browser must revalidate on every load.

    Browsers apply *heuristic* freshness to assets that carry no
    ``Cache-Control`` header, which is why an edited ``editor.js`` or
    ``styles.css`` kept getting served stale until a hard reload. Forcing
    ``no-cache`` makes the browser ask every time; Starlette's built-in
    ETag / Last-Modified turns unchanged files into cheap ``304``s and
    hands back fresh bytes the moment they change. The header is set on
    every file response — not just ``index.html`` — so it also covers the
    ES-module graph (``app.js`` imports ``editor.js``/``waves.js``), which
    a query string on the ``<script>`` tag alone would miss.
    """

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = CACHE_CONTROL
        return response


class State:
    """Holds the currently loaded circuit and its simulation."""

    def __init__(self) -> None:
        self.circuit: Circuit | None = None
        self.sim: Simulation | None = None


state = State()
app = FastAPI(title="digisim")


class SimulateRequest(BaseModel):
    steps: int = Field(default=1, ge=0)
    # Accepts ints and booleans (bool is an int subclass; Input.set normalizes).
    inputs: dict[str, int] | None = None
    # Model each component's ``delay`` (in steps) for this run. Off by default,
    # which is exactly the classic instant-settle behaviour.
    delays: bool = False


def _json_value(value):
    """JSON-safe pin value: int for buses, bool otherwise."""
    return _bits_to_int(value) if isinstance(value, tuple) else value


def _response(sim: Simulation) -> dict:
    circuit = sim.circuit
    return {
        "circuit_name": circuit.name,
        "time": sim.time,
        # Echo the mode the run actually used, so the UI can be truthful about
        # whether propagation delays were modelled.
        "delays": sim.delays,
        "inputs": [
            {"id": c.id, "label": c.label, "value": c.value, "width": c.width}
            for c in circuit.input_components
        ],
        "outputs": [
            {
                "id": c.id,
                "label": c.label,
                "value": _json_value(c.outputs["out"]),
                "width": c.width,
            }
            for c in circuit.output_components
        ],
        "signals": circuit.signal_snapshot(),
        "waveform": {
            "signals": sim.recorder.signals(),
            "samples": sim.recorder.samples,
        },
    }


@app.get("/api/circuit")
def get_circuit() -> dict:
    if state.circuit is None:
        raise HTTPException(404, "no circuit loaded")
    return state.circuit.to_json()


@app.post("/api/circuit")
def load_circuit(payload: dict) -> dict:
    try:
        circuit = Circuit.from_json(payload)
        sim = Simulation(circuit)
    except CircuitError as exc:
        raise HTTPException(422, str(exc)) from exc
    except OscillationError as exc:
        raise HTTPException(409, str(exc)) from exc
    state.circuit = circuit
    state.sim = sim
    return circuit.to_json()


@app.post("/api/simulate")
def simulate(req: SimulateRequest) -> dict:
    if state.sim is None:
        raise HTTPException(404, "no circuit loaded")
    for comp_id, value in (req.inputs or {}).items():
        try:
            state.circuit.set_input(comp_id, value)
        except CircuitError as exc:
            raise HTTPException(422, str(exc)) from exc
    # Delays are per-request: switching modes drops any in-flight publication
    # so the run starts from a clean, well-defined state.
    state.sim.set_delays(req.delays)
    try:
        if req.steps > 0:
            state.sim.run(req.steps)
        else:
            state.sim.settle()
    except OscillationError as exc:
        raise HTTPException(409, str(exc)) from exc
    return _response(state.sim)


@app.post("/api/reset")
def reset() -> dict:
    if state.sim is None:
        raise HTTPException(404, "no circuit loaded")
    state.sim.reset()
    return _response(state.sim)


@app.post("/api/truth-table")
def truth_table() -> dict:
    if state.circuit is None:
        raise HTTPException(404, "no circuit loaded")
    try:
        return build_truth_table(state.circuit)
    except CircuitError as exc:
        raise HTTPException(422, str(exc)) from exc
    except OscillationError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/examples")
def list_examples() -> list[dict]:
    if not EXAMPLES_DIR.is_dir():
        return []
    return [{"name": p.stem} for p in sorted(EXAMPLES_DIR.glob("*.json"))]


@app.get("/api/examples/{name}")
def get_example(name: str) -> dict:
    if "/" in name or ".." in name:
        raise HTTPException(404, "unknown example")
    path = EXAMPLES_DIR / f"{name}.json"
    if not path.is_file():
        raise HTTPException(404, "unknown example")
    return json.loads(path.read_text())


app.mount("/", RevalidatingStaticFiles(directory=STATIC_DIR, html=True), name="static")