import re
from pathlib import Path

import pytest

from digisim.core import HEX_SEGMENTS
from digisim.sim import Simulation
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

def test_seven_segment_display_follows_its_inputs():
    data = {
        "components": [
            {"id": "one", "type": "constant", "value": 1},
            {"id": "disp", "type": "seven_seg"},
        ],
        "wires": [{"from": ["one", "out"], "to": ["disp", "b"]}],
    }
    circuit = Circuit.from_json(data)
    Simulation(circuit).settle()
    display = circuit.component("disp")
    assert display.segments == {pin: pin == "b" for pin in display.input_pins}
    assert not any(key.startswith("disp.") for key in circuit.signal_snapshot())
    assert circuit.to_json()["components"][1]["type"] == "seven_seg"


@pytest.mark.parametrize("value", range(16))
def test_hex_display_decodes_its_bus_input(value):
    circuit = Circuit.from_json(
        {
            "components": [
                {"id": "n", "type": "constant", "width": 4, "value": value},
                {"id": "disp", "type": "seven_seg_hex"},
            ],
            "wires": [{"from": ["n", "out"], "to": ["disp", "in"]}],
        }
    )
    Simulation(circuit).settle()
    shown = circuit.component("disp").segments
    assert "".join(s for s in "abcdefg" if shown[s]) == HEX_SEGMENTS[value]
    assert shown["dp"] is False


def test_hex_tables_match_between_engine_and_canvas():
    source = Path(__file__).parents[1] / "src/digisim/server/static/segments.js"
    table = source.read_text(encoding="utf-8").split("HEX_SEGMENTS = [")[1]
    assert tuple(re.findall(r'"([a-g]+)"', table.split("]")[0])) == HEX_SEGMENTS


def test_switch_bank_drives_led_bank():
    data = {
        "components": [
            {"id": "sw", "type": "switch_8", "value": 0xA5},
            {"id": "led", "type": "led_8"},
        ],
        "wires": [
            {"from": ["sw", f"b{i}"], "to": ["led", f"b{i}"]} for i in range(8)
        ],
    }
    circuit = Circuit.from_json(data)
    sim = Simulation(circuit)
    sim.settle()
    assert circuit.component("led").value == 0xA5
    circuit.set_input("sw", 0x3C)
    sim.settle()
    assert circuit.component("led").value == 0x3C
    assert circuit.to_json()["components"][0]["value"] == 0x3C
