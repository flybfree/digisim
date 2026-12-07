"""Core simulation model: values, pins, components, and errors.

The engine is a synchronous, event-driven simulator. Signals are Python
booleans (``False`` = 0, ``True`` = 1). Components expose named input and
output pins; wires connect an output pin to an input pin. ``sim.py`` drives
evaluation.
"""

from __future__ import annotations

from dataclasses import dataclass, field


class SimulationError(Exception):
    """Base class for simulator errors."""


class CircuitError(SimulationError):
    """Raised when a circuit definition is malformed or invalid."""


class OscillationError(SimulationError):
    """Raised when combinational logic fails to settle to a stable state."""


class Component:
    """Base class for all circuit components.

    Subclasses declare ``input_pins`` / ``output_pins`` and implement
    :meth:`evaluate`, which computes the output pin values from the current
    input values and simulation time.
    """

    type: str = "component"
    input_pins: tuple[str, ...] = ()
    output_pins: tuple[str, ...] = ()

    def __init__(self, id: str, label: str | None = None) -> None:
        if not id:
            raise CircuitError("component id must be a non-empty string")
        self.id = id
        self.label = label if label is not None else id
        self.inputs: dict[str, bool] = {pin: False for pin in self.input_pins}
        self.outputs: dict[str, bool] = {pin: False for pin in self.output_pins}
        # Editor layout position in grid cells; the engine ignores these.
        self.x: float | None = None
        self.y: float | None = None

    def evaluate(self, time: int) -> dict[str, bool]:
        """Return the new output map given current inputs and sim time."""
        raise NotImplementedError

    def reset(self) -> None:
        """Restore the component to its power-on state."""
        return None

    def to_json(self) -> dict:
        """Serialize the component to a JSON-compatible dict."""
        data: dict = {"id": self.id, "type": self.type}
        if self.label != self.id:
            data["label"] = self.label
        if self.x is not None:
            data["x"] = self.x
        if self.y is not None:
            data["y"] = self.y
        data.update(self._extra_json())
        return data

    def _extra_json(self) -> dict:
        return {}


class Input(Component):
    """A primary input driven externally (by the UI or a test)."""

    type = "input"
    input_pins: tuple[str, ...] = ()
    output_pins = ("out",)

    def __init__(self, id: str, label: str | None = None, value: bool = False) -> None:
        super().__init__(id, label)
        self.value = bool(value)

    def set(self, value: bool) -> None:
        self.value = bool(value)

    def evaluate(self, time: int) -> dict[str, bool]:
        return {"out": self.value}

    def reset(self) -> None:
        self.value = False

    def _extra_json(self) -> dict:
        return {"value": self.value}


class Constant(Component):
    """Tied to logic 0 or 1."""

    type = "constant"
    input_pins: tuple[str, ...] = ()
    output_pins = ("out",)

    def __init__(self, id: str, label: str | None = None, value: bool = False) -> None:
        super().__init__(id, label)
        self.value = bool(value)

    def evaluate(self, time: int) -> dict[str, bool]:
        return {"out": self.value}

    def _extra_json(self) -> dict:
        return {"value": self.value}


class Clock(Component):
    """A free-running square wave.

    Starts low and rises for ``period // 2`` steps, then falls for the same
    duration. ``period`` is the number of simulation steps per full cycle.
    """

    type = "clock"
    input_pins: tuple[str, ...] = ()
    output_pins = ("out",)

    def __init__(self, id: str, label: str | None = None, period: int = 2) -> None:
        super().__init__(id, label)
        if period < 2:
            raise CircuitError(f"clock period must be >= 2, got {period}")
        self.period = period

    def evaluate(self, time: int) -> dict[str, bool]:
        half = max(1, self.period // 2)
        return {"out": (time // half) % 2 == 1}

    def _extra_json(self) -> dict:
        return {"period": self.period}


class Output(Component):
    """An observation point; passes its input through to an output pin."""

    type = "output"
    input_pins = ("in",)
    output_pins = ("out",)

    def evaluate(self, time: int) -> dict[str, bool]:
        return {"out": self.inputs["in"]}


@dataclass
class Wire:
    """A connection from one component's output pin to another's input pin."""

    from_comp: str
    from_pin: str
    to_comp: str
    to_pin: str

    def to_json(self) -> dict:
        return {
            "from": [self.from_comp, self.from_pin],
            "to": [self.to_comp, self.to_pin],
        }

    @classmethod
    def from_json(cls, data: dict) -> Wire:
        try:
            fc, fp = data["from"]
            tc, tp = data["to"]
        except (KeyError, TypeError, ValueError):
            raise CircuitError(f"malformed wire: {data!r}") from None
        return cls(fc, fp, tc, tp)