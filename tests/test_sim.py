import pytest

from digisim.circuit import Circuit, Wire
from digisim.core import Input, OscillationError
from digisim.gates import NOT
from digisim.sim import Simulation


def test_combinational_settles():
    src = Input("src", value=True)
    inv = NOT("inv")
    circuit = Circuit([src, inv], [Wire("src", "out", "inv", "a")])
    sim = Simulation(circuit)
    sim.settle()
    assert circuit.component("inv").outputs["out"] is False


def test_oscillation_detected():
    n1, n2, n3 = NOT("n1"), NOT("n2"), NOT("n3")
    wires = [
        Wire("n3", "out", "n1", "a"),
        Wire("n1", "out", "n2", "a"),
        Wire("n2", "out", "n3", "a"),
    ]
    circuit = Circuit([n1, n2, n3], wires)
    with pytest.raises(OscillationError):
        Simulation(circuit)


def test_reset_restores_power_on_state():
    n = NOT("n")
    circuit = Circuit([n], [])
    sim = Simulation(circuit)
    sim.settle()
    assert circuit.component("n").outputs["out"] is True
    sim.reset()
    sim.settle()
    assert circuit.component("n").outputs["out"] is True
    assert sim.time == 0