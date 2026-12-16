"""FastAPI server: serves the static UI and the simulation API.

Run from a checkout with::

    uv run uvicorn digisim.server.app:app

or as a standalone program (this is what the packaged executable runs)::

    digisim serve

Bundled files are located through :mod:`digisim.paths`, never by path maths
against ``__file__``, so the same code serves a dev checkout and a frozen
one-file binary.
"""

from __future__ import annotations

import json
import os
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from digisim import __version__
from digisim.circuit import Circuit
from digisim.cli import build_truth_table
from digisim.core import CircuitError, OscillationError, _bits_to_int
from digisim.paths import examples_dir, is_frozen, static_dir
from digisim.sim import Simulation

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
# Set by ``digisim.serve`` to a callable that stops its server. It stays None
# under a bare ``uvicorn``, whose lifetime belongs to whoever typed the command.
app.state.quit = None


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
        # Displays have no output pins, so their state is reported here rather
        # than in ``signals``.
        "displays": [
            {
                "id": c.id,
                "label": c.label,
                "type": c.type,
                "segments": c.segments,
            }
            for c in circuit.display_components
        ]
        + [
            {"id": c.id, "label": c.label, "type": c.type, "leds": c.leds, "value": c.value}
            for c in circuit.led_components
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
    directory = examples_dir()
    if directory is None:
        return []
    return [{"name": p.stem} for p in sorted(directory.glob("*.json"))]


@app.get("/api/examples/{name}")
def get_example(name: str) -> dict:
    directory = examples_dir()
    if "/" in name or ".." in name or directory is None:
        raise HTTPException(404, "unknown example")
    path = directory / f"{name}.json"
    if not path.is_file():
        raise HTTPException(404, "unknown example")
    return json.loads(path.read_text())


def _may_quit(request: Request) -> bool:
    """Only the launcher's server can be quit, and only from its own machine."""
    local = request.client is not None and request.client.host in ("127.0.0.1", "::1")
    return local and app.state.quit is not None


@app.post("/api/quit")
def quit_server(request: Request, x_digisim: str | None = Header(default=None)) -> dict:
    # The custom header stops other web pages from posting here: a browser
    # preflights it cross-origin, and this server grants no CORS.
    if x_digisim != "quit" or not _may_quit(request):
        raise HTTPException(403, "this server cannot be quit from here")
    app.state.quit()
    return {"quitting": True}


@app.get("/api/info")
def info(request: Request) -> dict:
    """What this server is actually serving, for diagnosing a packaged build.

    When a downloaded binary shows an empty page the interesting question is
    which files it found — usually a data file the bundler left out — and that
    is not answerable from outside. The launcher prints the same paths at
    startup; this makes them checkable without a terminal.
    """
    directory = examples_dir()
    static = static_dir()
    return {
        "version": __version__,
        "frozen": is_frozen(),
        "can_quit": _may_quit(request),
        "static_dir": str(static),
        "static_ok": (static / "index.html").is_file(),
        "examples_dir": str(directory) if directory else None,
        "examples": len(list(directory.glob("*.json"))) if directory else 0,
    }


app.mount("/", RevalidatingStaticFiles(directory=static_dir(), html=True), name="static")