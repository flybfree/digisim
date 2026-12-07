"""Hierarchy: subcircuit definitions, flattening, and simulation."""

import pytest

from digisim.circuit import Circuit
from digisim.core import CircuitError
from digisim.hierarchy import def_ports, flatten_json
from digisim.sim import Simulation

HALF_ADDER_DEF = {
    "components": [
        {"id": "a", "type": "input"},
        {"id": "b", "type": "input"},
        {"id": "x1", "type": "xor"},
        {"id": "n1", "type": "and"},
        {"id": "sum", "type": "output"},
        {"id": "cout", "type": "output"},
    ],
    "wires": [
        {"from": ["a", "out"], "to": ["x1", "a"]},
        {"from": ["b", "out"], "to": ["x1", "b"]},
        {"from": ["a", "out"], "to": ["n1", "a"]},
        {"from": ["b", "out"], "to": ["n1", "b"]},
        {"from": ["x1", "out"], "to": ["sum", "in"]},
        {"from": ["n1", "out"], "to": ["cout", "in"]},
    ],
}


def full_adder_data():
    import json
    from pathlib import Path

    path = Path(__file__).parent.parent / "examples" / "full_adder.json"
    return json.loads(path.read_text())


def test_def_ports():
    ins, outs = def_ports(HALF_ADDER_DEF)
    assert ins == ["a", "b"]
    assert outs == ["sum", "cout"]


def test_flatten_driven_ports_drop_inputs_keep_outputs():
    data = {
        "components": [
            {"id": "p", "type": "constant", "value": 1},
            {"id": "ha", "type": "sub", "def": "ha"},
        ],
        "wires": [
            {"from": ["p", "out"], "to": ["ha", "a"]},
            {"from": ["ha", "sum"], "to": ["q", "in"]},
        ],
        "subcircuits": {"ha": HALF_ADDER_DEF},
    }
    flat = flatten_json(data)
    ids = {c["id"] for c in flat["components"]}
    # Driven input 'a' is gone; undriven 'b' stays; both outputs stay.
    assert "ha/a" not in ids
    assert "ha/b" in ids
    assert "ha/sum" in ids and "ha/cout" in ids
    # The external driver was handed to the internal consumers.
    assert any(w["from"] == ["p", "out"] and w["to"] == ["ha/x1", "a"] for w in flat["wires"])
    # External loads read from the kept output component.
    assert any(w["from"] == ["ha/sum", "out"] and w["to"] == ["q", "in"] for w in flat["wires"])


def test_flatten_nested_defs_prefix_ids():
    data = {
        "components": [{"id": "outer", "type": "sub", "def": "outer"}],
        "wires": [],
        "subcircuits": {
            "outer": {
                "components": [
                    {"id": "i", "type": "input"},
                    {"id": "inner", "type": "sub", "def": "inner"},
                    {"id": "o", "type": "output"},
                ],
                "wires": [
                    {"from": ["i", "out"], "to": ["inner", "a"]},
                    {"from": ["inner", "sum"], "to": ["o", "in"]},
                ],
            },
            "inner": HALF_ADDER_DEF,
        },
    }
    flat = flatten_json(data)
    ids = {c["id"] for c in flat["components"]}
    assert "outer/i" in ids          # undriven outer input stays
    assert "outer/inner/b" in ids    # undriven inner input stays
    assert "outer/inner/sum" in ids  # outputs always kept


def test_flatten_unknown_def():
    with pytest.raises(CircuitError, match="subcircuit not found"):
        flatten_json(
            {
                "components": [{"id": "x", "type": "sub", "def": "nope"}],
                "wires": [],
            }
        )


def test_flatten_cycle_detected():
    with pytest.raises(CircuitError, match="subcircuit cycle"):
        flatten_json(
            {
                "components": [{"id": "x", "type": "sub", "def": "a"}],
                "wires": [],
                "subcircuits": {
                    "a": {"components": [{"id": "y", "type": "sub", "def": "b"}], "wires": []},
                    "b": {"components": [{"id": "z", "type": "sub", "def": "a"}], "wires": []},
                },
            }
        )


def test_flatten_bad_port_name():
    with pytest.raises(CircuitError, match="no input port"):
        flatten_json(
            {
                "components": [
                    {"id": "p", "type": "constant", "value": 1},
                    {"id": "ha", "type": "sub", "def": "ha"},
                ],
                "wires": [{"from": ["p", "out"], "to": ["ha", "zz"]}],
                "subcircuits": {"ha": HALF_ADDER_DEF},
            }
        )


def test_flatten_double_driver_rejected():
    with pytest.raises(CircuitError, match="more than one wire"):
        flatten_json(
            {
                "components": [
                    {"id": "p", "type": "constant", "value": 1},
                    {"id": "q", "type": "constant", "value": 0},
                    {"id": "ha", "type": "sub", "def": "ha"},
                ],
                "wires": [
                    {"from": ["p", "out"], "to": ["ha", "a"]},
                    {"from": ["q", "out"], "to": ["ha", "a"]},
                ],
                "subcircuits": {"ha": HALF_ADDER_DEF},
            }
        )


def test_full_adder_simulates():
    circuit = Circuit.from_json(full_adder_data())
    sim = Simulation(circuit)
    for a, b, cin, s, cout in [
        (0, 0, 0, 0, 0),
        (1, 0, 0, 1, 0),
        (1, 1, 0, 0, 1),
        (1, 1, 1, 1, 1),
        (0, 1, 1, 0, 1),
    ]:
        circuit.set_input("a", a)
        circuit.set_input("b", b)
        circuit.set_input("cin", cin)
        sim.settle()
        snap = circuit.signal_snapshot()
        assert snap["S.out"] == bool(s), (a, b, cin)
        assert snap["Cout.out"] == bool(cout), (a, b, cin)


def test_subcircuit_internals_visible_in_signals():
    circuit = Circuit.from_json(full_adder_data())
    Simulation(circuit)
    snap = circuit.signal_snapshot()
    # Kept boundary components of each instance are observable.
    assert "ha1/x1.out" in snap
    assert "ha2/sum.out" in snap


def test_hierarchical_circuit_round_trips_source():
    data = full_adder_data()
    circuit = Circuit.from_json(data)
    out = circuit.to_json()
    assert out == data  # subcircuits and instance components preserved verbatim
    # And it still rebuilds.
    again = Circuit.from_json(out)
    assert again.component("S").outputs["out"] is False


def test_flat_circuit_has_no_source():
    circuit = Circuit.from_json(
        {"components": [{"id": "a", "type": "input"}], "wires": []}
    )
    assert circuit.source is None
