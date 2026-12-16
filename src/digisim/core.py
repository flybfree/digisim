"""Core simulation model: values, pins, components, and errors.

The engine is a synchronous, event-driven simulator. Signals are Python
booleans for 1-bit pins and tuples of booleans (MSB-first) for bus pins.
Components expose named input and output pins; wires connect an output pin
to an input pin of the same width. ``sim.py`` drives evaluation.
"""

from __future__ import annotations

from dataclasses import dataclass

Value = bool | tuple[bool, ...]


class SimulationError(Exception):
    """Base class for simulator errors."""


class CircuitError(SimulationError):
    """Raised when a circuit definition is malformed or invalid."""


class OscillationError(SimulationError):
    """Raised when combinational logic fails to settle to a stable state."""


def _int_to_bits(value: int, width: int) -> tuple[bool, ...]:
    """Integer -> MSB-first bool tuple, masked to ``width`` bits."""
    if width < 1:
        raise CircuitError(f"width must be >= 1, got {width}")
    mask = (1 << width) - 1
    value = int(value) & mask
    return tuple(bool((value >> (width - 1 - i)) & 1) for i in range(width))


def _bits(value: int, width: int) -> Value:
    """Integer -> pin value: plain bool for 1-bit, MSB-first tuple otherwise."""
    bits = _int_to_bits(value, width)
    return bits[0] if width == 1 else bits


def _bits_to_int(bits) -> int:
    """MSB-first bool tuple (or plain bool) -> integer."""
    if isinstance(bits, bool):
        return int(bits)
    value = 0
    for bit in bits:
        value = (value << 1) | (1 if bit else 0)
    return value


class Component:
    """Base class for all circuit components.

    Subclasses declare ``input_pins`` / ``output_pins`` and implement
    :meth:`evaluate`, which computes the output pin values from the current
    input values and simulation time. Bus pins override :meth:`pin_width`.
    """

    type: str = "component"
    input_pins: tuple[str, ...] = ()
    output_pins: tuple[str, ...] = ()
    # Propagation delay in simulation steps. Only consulted when the
    # simulation runs with ``delays=True``; 0 (the default) means "instant",
    # i.e. exactly the behaviour every circuit has always had.
    delay: int = 0

    def __init__(self, id: str, label: str | None = None) -> None:
        if not id:
            raise CircuitError("component id must be a non-empty string")
        self.id = id
        self.label = label if label is not None else id
        # Editor layout position in grid cells; the engine ignores these.
        self.x: float | None = None
        self.y: float | None = None
        self.inputs: dict[str, Value] = {
            pin: self._zero("in", pin) for pin in self.input_pins
        }
        self.outputs: dict[str, Value] = {
            pin: self._zero("out", pin) for pin in self.output_pins
        }

    def _zero(self, kind: str, pin: str) -> Value:
        width = self.pin_width(kind, pin)
        return False if width == 1 else tuple(False for _ in range(width))

    def pin_width(self, kind: str, pin: str) -> int:
        """Bit width of a pin; 1 for plain logic pins."""
        return 1

    def evaluate(self, time: int) -> dict[str, Value]:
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
        if self.delay:
            data["delay"] = self.delay
        data.update(self._extra_json())
        return data

    def _extra_json(self) -> dict:
        return {}


class Input(Component):
    """A primary input driven externally (by the UI or a test)."""

    type = "input"
    input_pins: tuple[str, ...] = ()
    output_pins = ("out",)

    def __init__(
        self, id: str, label: str | None = None, value: int = 0, width: int = 1
    ) -> None:
        self.width = width
        super().__init__(id, label)
        if width < 1:
            raise CircuitError(f"input width must be >= 1, got {width}")
        self._value = _bits(value, width)

    def set(self, value: int | bool) -> None:
        if value is True:
            value = 1
        elif value is False:
            value = 0
        self._value = _bits(int(value), self.width)

    @property
    def value(self) -> int:
        return _bits_to_int(self._value)

    @value.setter
    def value(self, new_value: int | bool) -> None:
        self.set(new_value)

    def evaluate(self, time: int) -> dict[str, Value]:
        return {"out": self._value}

    def reset(self) -> None:
        self._value = _bits(0, self.width)

    def pin_width(self, kind: str, pin: str) -> int:
        return self.width

    def _extra_json(self) -> dict:
        data: dict = {"value": self.value}
        if self.width != 1:
            data["width"] = self.width
        return data


class Constant(Component):
    """Tied to a constant value (optionally multi-bit)."""

    type = "constant"
    input_pins: tuple[str, ...] = ()
    output_pins = ("out",)

    def __init__(
        self, id: str, label: str | None = None, value: int = 0, width: int = 1
    ) -> None:
        self.width = width
        super().__init__(id, label)
        if width < 1:
            raise CircuitError(f"constant width must be >= 1, got {width}")
        self._value = _bits(value, width)

    def set(self, value: int | bool) -> None:
        if value is True:
            value = 1
        elif value is False:
            value = 0
        self._value = _bits(int(value), self.width)

    @property
    def value(self) -> int:
        return _bits_to_int(self._value)

    @value.setter
    def value(self, new_value: int | bool) -> None:
        self.set(new_value)

    def evaluate(self, time: int) -> dict[str, Value]:
        return {"out": self._value}

    def pin_width(self, kind: str, pin: str) -> int:
        return self.width

    def _extra_json(self) -> dict:
        data: dict = {"value": self.value}
        if self.width != 1:
            data["width"] = self.width
        return data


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

    def evaluate(self, time: int) -> dict[str, Value]:
        half = max(1, self.period // 2)
        return {"out": (time // half) % 2 == 1}

    def _extra_json(self) -> dict:
        return {"period": self.period}


class Output(Component):
    """An observation point; passes its input through to an output pin."""

    type = "output"
    input_pins = ("in",)
    output_pins = ("out",)

    def __init__(self, id: str, label: str | None = None, width: int = 1) -> None:
        if width < 1:
            raise CircuitError(f"output width must be >= 1, got {width}")
        self.width = width
        super().__init__(id, label)

    def evaluate(self, time: int) -> dict[str, Value]:
        return {"out": self.inputs["in"]}

    def pin_width(self, kind: str, pin: str) -> int:
        return self.width

    def _extra_json(self) -> dict:
        return {"width": self.width} if self.width != 1 else {}


class SevenSegment(Component):
    """A raw seven-segment LED display: one 1-bit input per LED, no outputs.

    It does no decoding, so showing a number takes a decoder circuit in front
    of it. Segments are active high and named ``a``..``g`` in the usual order
    (``a`` on top, then clockwise to ``f``, with ``g`` across the middle);
    ``dp`` is the decimal point. An unwired LED stays dark.
    """

    type = "seven_seg"
    input_pins: tuple[str, ...] = ("a", "b", "c", "d", "e", "f", "g", "dp")
    output_pins: tuple[str, ...] = ()

    @property
    def segments(self) -> dict[str, bool]:
        return {pin: bool(self.inputs[pin]) for pin in self.input_pins}

    def evaluate(self, time: int) -> dict[str, Value]:
        return {}


# Segments lit for each hex digit 0..F (b and d are drawn lower case).
# ``segments.js`` holds the same table for the canvas.
HEX_SEGMENTS = (
    "abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc",
    "abcdefg", "abcdfg", "abcefg", "cdefg", "adef", "bcdeg", "adefg", "aefg",
)


class HexDisplay(SevenSegment):
    """A seven-segment display with a built-in decoder.

    Takes a 4-bit number on ``in`` and shows it as a hex digit 0..F, plus the
    1-bit decimal point ``dp``.
    """

    type = "seven_seg_hex"
    input_pins = ("in", "dp")

    @property
    def segments(self) -> dict[str, bool]:
        lit = HEX_SEGMENTS[_bits_to_int(self.inputs["in"])]
        states = {name: name in lit for name in "abcdefg"}
        states["dp"] = bool(self.inputs["dp"])
        return states

    def pin_width(self, kind: str, pin: str) -> int:
        return 4 if pin == "in" else 1


# Pin names of the 8-bit banks, most significant first (top to bottom).
BANK_PINS = tuple(f"b{i}" for i in range(7, -1, -1))


class SwitchBank(Input):
    """Eight toggle switches, one 1-bit output each (``b7`` .. ``b0``).

    An :class:`Input` whose 8-bit ``value`` is fanned out to separate pins, so
    it is driven the same way: ``set()`` or the I/O Status panel.
    """

    type = "switch_8"
    output_pins = BANK_PINS

    def __init__(self, id: str, label: str | None = None, value: int = 0) -> None:
        super().__init__(id, label, value=value, width=8)

    def evaluate(self, time: int) -> dict[str, Value]:
        return dict(zip(self.output_pins, self._value))

    def pin_width(self, kind: str, pin: str) -> int:
        return 1

    def _extra_json(self) -> dict:
        return {"value": self.value}


class LedBank(Component):
    """Eight LEDs, one 1-bit input each (``b7`` .. ``b0``), no outputs."""

    type = "led_8"
    input_pins = BANK_PINS
    output_pins: tuple[str, ...] = ()

    @property
    def leds(self) -> dict[str, bool]:
        return {pin: bool(self.inputs[pin]) for pin in self.input_pins}

    @property
    def value(self) -> int:
        return _bits_to_int(tuple(self.leds.values()))

    def evaluate(self, time: int) -> dict[str, Value]:
        return {}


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