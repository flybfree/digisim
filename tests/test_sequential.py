from digisim.circuit import Circuit, Wire
from digisim.core import Clock, Constant, Output
from digisim.sequential import DFF, JKFF, SRFF, TFF
from digisim.sim import Simulation


def make_sim(ff_type, data: dict[str, bool]) -> Simulation:
    """Clock (period 4) + flip-flop + constant data inputs + output probe."""
    ff = ff_type("ff")
    clk = Clock("clk", period=4)
    out = Output("q")
    wires = [
        Wire("clk", "out", ff.id, "C"),
        Wire(ff.id, "Q", "q", "in"),
    ]
    consts = []
    for pin, value in data.items():
        src = Constant(f"src_{pin}", value=value)
        consts.append(src)
        wires.append(Wire(src.id, "out", ff.id, pin))
    circuit = Circuit([clk, ff, out, *consts], wires)
    return Simulation(circuit)


def q_values(sim: Simulation) -> list[bool]:
    return [value for _, value in sim.recorder.series("ff.Q")]


def test_dff_captures_d_on_rising_edge():
    sim = make_sim(DFF, {"D": True})
    sim.run(5)
    # Period 4: clock is low at t0,t1, high at t2,t3, low at t4.
    assert q_values(sim) == [False, False, True, True, True]


def test_dff_follows_new_d_value():
    sim = make_sim(DFF, {"D": True})
    sim.run(3)
    assert q_values(sim)[-1] is True
    sim.circuit.component("src_D").value = False
    sim.run(5)  # next rising edge at t6
    assert q_values(sim)[-1] is False


def test_tff_toggles_when_t_high():
    sim = make_sim(TFF, {"T": True})
    sim.run(7)
    # Rising edges at t2 and t6.
    assert q_values(sim) == [
        False, False, True, True, True, True, False,
    ]


def test_tff_holds_when_t_low():
    sim = make_sim(TFF, {"T": False})
    sim.run(7)
    assert all(not v for v in q_values(sim))


def test_jk_toggles_on_jk_equal():
    sim = make_sim(JKFF, {"J": True, "K": True})
    sim.run(7)
    assert q_values(sim) == [
        False, False, True, True, True, True, False,
    ]


def test_jk_set_reset_hold():
    sim = make_sim(JKFF, {"J": True, "K": False})
    sim.run(3)
    assert q_values(sim)[-1] is True
    sim.circuit.component("src_J").value = False
    sim.circuit.component("src_K").value = True
    sim.run(5)
    assert q_values(sim)[-1] is False
    sim.circuit.component("src_K").value = False  # J=K=0: hold
    sim.run(5)
    assert q_values(sim)[-1] is False


def test_sr_set_and_reset():
    sim = make_sim(SRFF, {"S": True, "R": False})
    sim.run(3)
    assert q_values(sim)[-1] is True
    sim.circuit.component("src_S").value = False
    sim.circuit.component("src_R").value = True
    sim.run(5)
    assert q_values(sim)[-1] is False


def test_sr_invalid_combination_resets():
    sim = make_sim(SRFF, {"S": True, "R": True})
    sim.run(3)
    assert q_values(sim)[-1] is False


def test_reset_clears_state():
    sim = make_sim(DFF, {"D": True})
    sim.run(3)
    assert q_values(sim)[-1] is True
    sim.reset()
    assert sim.circuit.component("ff").state is False
    assert sim.time == 0
    assert sim.recorder.samples == []