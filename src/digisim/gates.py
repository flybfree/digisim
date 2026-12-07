"""Combinational logic gates."""

from __future__ import annotations

from collections.abc import Callable

from digisim.core import Component


def _make_gate(
    type_name: str, input_pins: tuple[str, ...], fn: Callable[..., bool]
) -> type[Component]:
    class Gate(Component):
        type = type_name

        def evaluate(self, time: int) -> dict[str, bool]:
            args = [self.inputs[pin] for pin in input_pins]
            return {"out": bool(fn(*args))}

    Gate.__name__ = type_name.upper()
    Gate.__qualname__ = f"Gate.{type_name}"
    Gate.input_pins = input_pins
    Gate.output_pins = ("out",)
    return Gate


AND = _make_gate("and", ("a", "b"), lambda a, b: a and b)
OR = _make_gate("or", ("a", "b"), lambda a, b: a or b)
NOT = _make_gate("not", ("a",), lambda a: not a)
XOR = _make_gate("xor", ("a", "b"), lambda a, b: a != b)
XNOR = _make_gate("xnor", ("a", "b"), lambda a, b: a == b)
NAND = _make_gate("nand", ("a", "b"), lambda a, b: not (a and b))
NOR = _make_gate("nor", ("a", "b"), lambda a, b: not (a or b))
BUFF = _make_gate("buff", ("a",), lambda a: a)

GATE_TYPES: dict[str, type[Component]] = {
    "and": AND,
    "or": OR,
    "not": NOT,
    "xor": XOR,
    "xnor": XNOR,
    "nand": NAND,
    "nor": NOR,
    "buff": BUFF,
}