"""digisim: a digital logic simulator."""

from digisim.core import (
    CircuitError,
    Component,
    Constant,
    Input,
    OscillationError,
    Output,
    SimulationError,
    Wire,
)
from digisim.core import Clock
from digisim.circuit import Circuit
from digisim.sim import Simulation
from digisim.waveforms import WaveformRecorder

#: Single source of truth for the version: ``pyproject.toml`` reads this via
#: ``[tool.hatch.version]``, and the standalone executable prints it in its
#: banner. Reading it from ``importlib.metadata`` instead would work in a venv
#: and fail in a PyInstaller bundle, which typically ships no ``dist-info``.
__version__ = "0.1.5"

__all__ = [
    "Circuit",
    "CircuitError",
    "Clock",
    "Component",
    "Constant",
    "Input",
    "OscillationError",
    "Output",
    "Simulation",
    "SimulationError",
    "WaveformRecorder",
    "Wire",
    "__version__",
]
