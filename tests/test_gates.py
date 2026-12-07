import pytest

from digisim.gates import GATE_TYPES

TWO_INPUT = {
    "and": [(0, 0, 0), (0, 1, 0), (1, 0, 0), (1, 1, 1)],
    "or": [(0, 0, 0), (0, 1, 1), (1, 0, 1), (1, 1, 1)],
    "nand": [(0, 0, 1), (0, 1, 1), (1, 0, 1), (1, 1, 0)],
    "nor": [(0, 0, 1), (0, 1, 0), (1, 0, 0), (1, 1, 0)],
    "xor": [(0, 0, 0), (0, 1, 1), (1, 0, 1), (1, 1, 0)],
    "xnor": [(0, 0, 1), (0, 1, 0), (1, 0, 0), (1, 1, 1)],
}


@pytest.mark.parametrize("gate_type", sorted(TWO_INPUT))
def test_two_input_gate(gate_type):
    comp = GATE_TYPES[gate_type]("g")
    for a, b, expected in TWO_INPUT[gate_type]:
        comp.inputs = {"a": bool(a), "b": bool(b)}
        assert comp.evaluate(0) == {"out": bool(expected)}


@pytest.mark.parametrize(
    "gate_type,fn",
    [("not", lambda a: not a), ("buff", lambda a: a)],
)
def test_one_input_gate(gate_type, fn):
    comp = GATE_TYPES[gate_type]("g")
    for a in (False, True):
        comp.inputs = {"a": bool(a)}
        assert comp.evaluate(0) == {"out": bool(fn(a))}