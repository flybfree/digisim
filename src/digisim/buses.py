"""Bus (multi-bit) components.

Bus pins carry tuples of booleans (MSB-first). Widths are declared by the
component (``bits`` / ``width``); the circuit validator rejects wires whose
endpoints disagree.
"""

from __future__ import annotations

from collections.abc import Callable

from digisim.core import CircuitError, Component, Value, _bits_to_int, _int_to_bits


def _check_bits(bits: int, name: str) -> int:
    if bits < 1:
        raise CircuitError(f"{name} bits must be >= 1, got {bits}")
    return bits


class Merge(Component):
    """Combines ``bits`` single-bit inputs ``b0`` (LSB) .. ``b{n-1}`` into
    one bus output."""

    type = "merge"

    def __init__(self, id: str, label: str | None = None, bits: int = 4) -> None:
        self.bits = _check_bits(bits, "merge")
        self.input_pins = tuple(f"b{i}" for i in range(self.bits - 1, -1, -1))
        self.output_pins = ("out",)
        super().__init__(id, label)

    def evaluate(self, time: int) -> dict[str, Value]:
        return {
            "out": tuple(bool(self.inputs[f"b{i}"]) for i in range(self.bits - 1, -1, -1))
        }

    def pin_width(self, kind: str, pin: str) -> int:
        return self.bits if (kind, pin) == ("out", "out") else 1

    def _extra_json(self) -> dict:
        return {"bits": self.bits}


class Split(Component):
    """Splits one bus input ``in`` into ``bits`` single-bit outputs."""

    type = "split"

    def __init__(self, id: str, label: str | None = None, bits: int = 4) -> None:
        self.bits = _check_bits(bits, "split")
        self.input_pins = ("in",)
        self.output_pins = tuple(f"b{i}" for i in range(self.bits - 1, -1, -1))
        super().__init__(id, label)

    def evaluate(self, time: int) -> dict[str, Value]:
        bits = self.inputs["in"]
        return {
            f"b{i}": bool(bits[self.bits - 1 - i]) for i in range(self.bits)
        }

    def pin_width(self, kind: str, pin: str) -> int:
        return self.bits if (kind, pin) == ("in", "in") else 1

    def _extra_json(self) -> dict:
        return {"bits": self.bits}


def _make_bus_gate(
    type_name: str, operand_count: int, fn: Callable[..., int]
) -> type[Component]:
    input_pins = ("a", "b")[:operand_count]

    class BusGate(Component):
        type = type_name

        def __init__(self, id: str, label: str | None = None, bits: int = 4) -> None:
            self.bits = _check_bits(bits, type_name)
            self.input_pins = input_pins
            self.output_pins = ("out",)
            super().__init__(id, label)

        def evaluate(self, time: int) -> dict[str, Value]:
            a = _bits_to_int(self.inputs["a"])
            if len(input_pins) == 1:
                return {"out": _int_to_bits(fn(a), self.bits)}
            b = _bits_to_int(self.inputs["b"])
            return {"out": _int_to_bits(fn(a, b), self.bits)}

        def pin_width(self, kind: str, pin: str) -> int:
            return self.bits

        def _extra_json(self) -> dict:
            return {"bits": self.bits}

    BusGate.__name__ = f"Bus{type_name.upper()}"
    return BusGate


BusNOT = _make_bus_gate("not_n", 1, lambda a: ~a)
BusAND = _make_bus_gate("and_n", 2, lambda a, b: a & b)
BusOR = _make_bus_gate("or_n", 2, lambda a, b: a | b)
BusXOR = _make_bus_gate("xor_n", 2, lambda a, b: a ^ b)


class Adder(Component):
    """N-bit adder: ``sum = a + b + cin`` with carry out."""

    type = "adder"
    input_pins = ("a", "b", "cin")
    output_pins = ("sum", "cout")

    def __init__(self, id: str, label: str | None = None, bits: int = 4) -> None:
        self.bits = _check_bits(bits, "adder")
        super().__init__(id, label)

    def evaluate(self, time: int) -> dict[str, Value]:
        total = (
            _bits_to_int(self.inputs["a"])
            + _bits_to_int(self.inputs["b"])
            + (1 if self.inputs["cin"] else 0)
        )
        return {
            "sum": _int_to_bits(total, self.bits),
            "cout": bool((total >> self.bits) & 1),
        }

    def pin_width(self, kind: str, pin: str) -> int:
        return self.bits if pin in {"a", "b", "sum"} else 1

    def _extra_json(self) -> dict:
        return {"bits": self.bits}


class Mux(Component):
    """2:1 multiplexer: ``out = sel ? b : a``."""

    type = "mux"
    input_pins = ("a", "b", "sel")
    output_pins = ("out",)

    def __init__(self, id: str, label: str | None = None, bits: int = 4) -> None:
        self.bits = _check_bits(bits, "mux")
        super().__init__(id, label)

    def evaluate(self, time: int) -> dict[str, Value]:
        return {"out": self.inputs["b"] if self.inputs["sel"] else self.inputs["a"]}

    def pin_width(self, kind: str, pin: str) -> int:
        return self.bits if pin in {"a", "b", "out"} else 1

    def _extra_json(self) -> dict:
        return {"bits": self.bits}


class DMux(Component):
    """1:2 demultiplexer: ``in`` goes to ``b`` when ``sel`` is high, else
    to ``a``; the other output reads 0."""

    type = "dmux"
    input_pins = ("in", "sel")
    output_pins = ("a", "b")

    def __init__(self, id: str, label: str | None = None, bits: int = 4) -> None:
        self.bits = _check_bits(bits, "dmux")
        super().__init__(id, label)

    def evaluate(self, time: int) -> dict[str, Value]:
        value = self.inputs["in"]
        zero = self._zero("out", "a")  # bool for 1-bit, else N zero bits
        if self.inputs["sel"]:
            return {"a": zero, "b": value}
        return {"a": value, "b": zero}

    def pin_width(self, kind: str, pin: str) -> int:
        return self.bits if pin in {"in", "a", "b"} else 1

    def _extra_json(self) -> dict:
        return {"bits": self.bits}


BUS_TYPES: dict[str, type[Component]] = {
    "merge": Merge,
    "split": Split,
    "not_n": BusNOT,
    "and_n": BusAND,
    "or_n": BusOR,
    "xor_n": BusXOR,
    "adder": Adder,
    "mux": Mux,
    "dmux": DMux,
}

BUS_TYPES_WITH_BITS = set(BUS_TYPES)