import pytest

from digisim.buses import BusAND, BusNOT, BusOR, BusXOR, Adder, Merge, Mux, Split
from digisim.circuit import Circuit, CircuitError, Wire
from digisim.core import Constant, Input, Output
from digisim.sim import Simulation


def sim_for(components, wires):
    circuit = Circuit(components, wires)
    return circuit, Simulation(circuit)


def test_merge_split_roundtrip():
    comps = [Input(f"i{i}") for i in range(4)]
    comps.append(Merge("m", bits=4))
    comps.append(Split("s", bits=4))
    comps += [Output(f"o{i}") for i in range(4)]
    wires = [Wire("m", "out", "s", "in")]
    for i in range(4):
        wires.append(Wire(f"i{i}", "out", "m", f"b{i}"))
        wires.append(Wire("s", f"b{i}", f"o{i}", "in"))
    circuit, sim = sim_for(comps, wires)
    circuit.set_input("i0", True)
    circuit.set_input("i2", True)
    sim.settle()
    snapshot = circuit.signal_snapshot()
    assert snapshot["m.out"] == 0b0101
    assert [snapshot[f"o{i}.out"] for i in range(4)] == [True, False, True, False]


def test_bus_and_or_xor_not():
    cases = {
        BusAND: 0b1100 & 0b1010,
        BusOR: 0b1100 | 0b1010,
        BusXOR: 0b1100 ^ 0b1010,
    }
    for gate, expected in cases.items():
        a = Constant("a", value=0b1100, width=4)
        b = Constant("b", value=0b1010, width=4)
        out = Output("o", width=4)
        circuit, sim = sim_for(
            [a, b, gate("g", bits=4), out],
            [
                Wire("a", "out", "g", "a"),
                Wire("b", "out", "g", "b"),
                Wire("g", "out", "o", "in"),
            ],
        )
        sim.settle()
        assert circuit.signal_snapshot()["o.out"] == expected, gate.__name__

    a = Constant("a", value=0b0011, width=4)
    out = Output("o", width=4)
    circuit, sim = sim_for(
        [a, BusNOT("g", bits=4), out],
        [Wire("a", "out", "g", "a"), Wire("g", "out", "o", "in")],
    )
    sim.settle()
    assert circuit.signal_snapshot()["o.out"] == 0b1100


def test_adder():
    a = Constant("a", value=6, width=4)
    b = Constant("b", value=9, width=4)
    cin = Input("cin")
    sum_o = Output("sum", width=4)
    cout_o = Output("cout")
    circuit, sim = sim_for(
        [a, b, cin, Adder("add", bits=4), sum_o, cout_o],
        [
            Wire("a", "out", "add", "a"),
            Wire("b", "out", "add", "b"),
            Wire("cin", "out", "add", "cin"),
            Wire("add", "sum", "sum", "in"),
            Wire("add", "cout", "cout", "in"),
        ],
    )
    sim.settle()
    snapshot = circuit.signal_snapshot()
    assert snapshot["sum.out"] == 15
    assert snapshot["cout.out"] is False
    circuit.set_input("cin", 1)
    sim.settle()
    snapshot = circuit.signal_snapshot()
    assert snapshot["sum.out"] == 0  # 16 truncated to 4 bits
    assert snapshot["cout.out"] is True


def test_mux_selects_operand():
    a = Constant("a", value=6, width=4)
    b = Constant("b", value=9, width=4)
    sel = Input("sel")
    out = Output("o", width=4)
    circuit, sim = sim_for(
        [a, b, sel, Mux("m", bits=4), out],
        [
            Wire("a", "out", "m", "a"),
            Wire("b", "out", "m", "b"),
            Wire("sel", "out", "m", "sel"),
            Wire("m", "out", "o", "in"),
        ],
    )
    sim.settle()
    assert circuit.signal_snapshot()["o.out"] == 6
    circuit.set_input("sel", 1)
    sim.settle()
    assert circuit.signal_snapshot()["o.out"] == 9


def test_width_mismatch_rejected():
    with pytest.raises(CircuitError, match="width mismatch"):
        Circuit(
            [Constant("a", value=1, width=4), Output("o")],
            [Wire("a", "out", "o", "in")],
        )


def test_bus_component_json_round_trip():
    circuit = Circuit.from_json(
        {
            "components": [
                {"id": "a", "type": "constant", "value": 6, "width": 4},
                {"id": "add", "type": "adder", "bits": 4},
                {"id": "o", "type": "output", "width": 4},
            ],
            "wires": [
                {"from": ["a", "out"], "to": ["add", "a"]},
                {"from": ["add", "sum"], "to": ["o", "in"]},
            ],
        }
    )
    data = circuit.to_json()
    constant = next(c for c in data["components"] if c["id"] == "a")
    assert constant["value"] == 6 and constant["width"] == 4
    adder = next(c for c in data["components"] if c["id"] == "add")
    assert adder["bits"] == 4
    again = Circuit.from_json(data)
    assert again.component("a").value == 6


def test_legacy_bool_value_still_loads():
    circuit = Circuit.from_json(
        {"components": [{"id": "a", "type": "input", "value": True}]}
    )
    assert circuit.component("a").value == 1
    assert circuit.component("a").width == 1

def test_dmux_routes_by_select():
    from digisim.buses import DMux

    d = Constant("d", value=9, width=4)
    sel = Input("sel")
    oa = Output("oa", width=4)
    ob = Output("ob", width=4)
    circuit, sim = sim_for(
        [d, sel, DMux("dm", bits=4), oa, ob],
        [
            Wire("d", "out", "dm", "in"),
            Wire("sel", "out", "dm", "sel"),
            Wire("dm", "a", "oa", "in"),
            Wire("dm", "b", "ob", "in"),
        ],
    )
    sim.settle()
    snap = circuit.signal_snapshot()
    assert snap["oa.out"] == 9 and snap["ob.out"] == 0
    circuit.set_input("sel", 1)
    sim.settle()
    snap = circuit.signal_snapshot()
    assert snap["oa.out"] == 0 and snap["ob.out"] == 9


def test_single_bit_dmux():
    from digisim.buses import DMux

    d = Constant("d", value=1, width=1)
    sel = Input("sel")
    oa = Output("oa")
    ob = Output("ob")
    circuit, sim = sim_for(
        [d, sel, DMux("dm", bits=1), oa, ob],
        [
            Wire("d", "out", "dm", "in"),
            Wire("sel", "out", "dm", "sel"),
            Wire("dm", "a", "oa", "in"),
            Wire("dm", "b", "ob", "in"),
        ],
    )
    sim.settle()
    snap = circuit.signal_snapshot()
    assert snap["oa.out"] is True and snap["ob.out"] is False
    circuit.set_input("sel", 1)
    sim.settle()
    snap = circuit.signal_snapshot()
    assert snap["oa.out"] is False and snap["ob.out"] is True
