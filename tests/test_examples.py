from pathlib import Path

from digisim.circuit import Circuit
from digisim.sim import Simulation

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


def test_half_adder_truth_table():
    circuit = Circuit.from_file(EXAMPLES / "half_adder.json")
    sim = Simulation(circuit)
    cases = [
        (False, False, False, False),
        (False, True, True, False),
        (True, False, True, False),
        (True, True, False, True),
    ]
    for a, b, expected_sum, expected_carry in cases:
        circuit.set_input("a", a)
        circuit.set_input("b", b)
        sim.settle()
        assert circuit.component("sum").outputs["out"] is expected_sum
        assert circuit.component("carry").outputs["out"] is expected_carry


def test_sr_latch_set_reset_hold():
    circuit = Circuit.from_file(EXAMPLES / "sr_latch.json")
    sim = Simulation(circuit)
    sim.settle()
    # Power-on state settles to a valid hold state (Q=1, Q_bar=0).
    assert circuit.component("q").outputs["out"] is True
    assert circuit.component("qb").outputs["out"] is False
    # Assert set (S_bar low): Q stays 1.
    circuit.set_input("s_bar", False)
    circuit.set_input("r_bar", True)
    sim.settle()
    assert circuit.component("q").outputs["out"] is True
    assert circuit.component("qb").outputs["out"] is False
    # Assert reset (R_bar low).
    circuit.set_input("s_bar", True)
    circuit.set_input("r_bar", False)
    sim.settle()
    assert circuit.component("q").outputs["out"] is False
    assert circuit.component("qb").outputs["out"] is True
    # Both inactive: hold.
    circuit.set_input("s_bar", True)
    sim.settle()
    assert circuit.component("q").outputs["out"] is False
    assert circuit.component("qb").outputs["out"] is True


def test_ripple_counter_counts():
    circuit = Circuit.from_file(EXAMPLES / "ripple_counter.json")
    sim = Simulation(circuit)
    sim.run(12)
    counts = []
    for _, snapshot in sim.recorder.samples:
        counts.append((snapshot["q1.out"], snapshot["q0.out"]))
    seen = []
    for count in counts:
        if not seen or seen[-1] != count:
            seen.append(count)
    assert seen == [
        (False, False),  # 0
        (False, True),   # 1
        (True, False),   # 2
        (True, True),    # 3
    ]


def test_register_4bit():
    circuit = Circuit.from_file(EXAMPLES / "register_4bit.json")
    sim = Simulation(circuit)
    # Load 0b1011 on the first rising edge.
    for pin, value in [("d0", True), ("d1", False), ("d2", True), ("d3", True)]:
        circuit.set_input(pin, value)
    sim.run(3)
    assert circuit.component("q0").outputs["out"] is True
    assert circuit.component("q1").outputs["out"] is False
    assert circuit.component("q2").outputs["out"] is True
    assert circuit.component("q3").outputs["out"] is True


def test_adder_example():
    circuit = Circuit.from_file(EXAMPLES / "adder_4bit.json")
    sim = Simulation(circuit)
    sim.settle()
    snapshot = circuit.signal_snapshot()
    assert snapshot["sum.out"] == 15  # 6 + 9 + 0
    assert snapshot["cout.out"] is False
    circuit.set_input("cin", 1)
    sim.settle()
    snapshot = circuit.signal_snapshot()
    assert snapshot["sum.out"] == 0  # 16 overflows 4 bits
    assert snapshot["cout.out"] is True

def test_full_adder_example():
    circuit = Circuit.from_file(EXAMPLES / "full_adder.json")
    sim = Simulation(circuit)
    circuit.set_input("a", 1)
    circuit.set_input("b", 1)
    circuit.set_input("cin", 0)
    sim.settle()
    snap = circuit.signal_snapshot()
    assert snap["S.out"] is False
    assert snap["Cout.out"] is True


def test_dmux_router_example():
    circuit = Circuit.from_file(EXAMPLES / "dmux_router.json")
    sim = Simulation(circuit)
    circuit.set_input("d", 6)
    sim.settle()
    snap = circuit.signal_snapshot()
    assert snap["oa.out"] == 6 and snap["ob.out"] == 0
    circuit.set_input("sel", 1)
    sim.settle()
    snap = circuit.signal_snapshot()
    assert snap["oa.out"] == 0 and snap["ob.out"] == 6
