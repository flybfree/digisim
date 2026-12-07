from pathlib import Path

import pytest

from digisim.circuit import Circuit
from digisim.core import CircuitError

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


def test_round_trip():
    circuit = Circuit.from_file(EXAMPLES / "half_adder.json")
    data = circuit.to_json()
    again = Circuit.from_json(data)
    assert again.to_json() == data


def test_unknown_component_type():
    with pytest.raises(CircuitError):
        Circuit.from_json({"components": [{"id": "x", "type": "quark"}]})


def test_wire_to_missing_component():
    with pytest.raises(CircuitError):
        Circuit.from_json(
            {
                "components": [{"id": "g", "type": "and"}],
                "wires": [{"from": ["nope", "out"], "to": ["g", "a"]}],
            }
        )


def test_wire_to_missing_pin():
    with pytest.raises(CircuitError):
        Circuit.from_json(
            {
                "components": [{"id": "g", "type": "and"}],
                "wires": [{"from": ["g", "nope"], "to": ["g", "a"]}],
            }
        )


def test_double_driven_input_pin():
    with pytest.raises(CircuitError):
        Circuit.from_json(
            {
                "components": [
                    {"id": "a", "type": "input"},
                    {"id": "b", "type": "input"},
                    {"id": "g", "type": "and"},
                ],
                "wires": [
                    {"from": ["a", "out"], "to": ["g", "a"]},
                    {"from": ["b", "out"], "to": ["g", "a"]},
                ],
            }
        )


def test_duplicate_component_ids():
    with pytest.raises(CircuitError):
        Circuit.from_json(
            {
                "components": [
                    {"id": "g", "type": "and"},
                    {"id": "g", "type": "or"},
                ]
            }
        )


def test_positions_round_trip():
    circuit = Circuit.from_json(
        {"components": [{"id": "g", "type": "and", "x": 3, "y": 4}]}
    )
    assert circuit.component("g").x == 3.0
    data = circuit.to_json()
    assert data["components"][0]["x"] == 3.0
    again = Circuit.from_json(data)
    assert again.component("g").x == 3.0
    assert again.component("g").y == 4.0