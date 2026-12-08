"""Opt-in propagation delays.

``Simulation(circuit, delays=True)`` makes a component's output changes appear
``comp.delay`` steps late instead of instantly. With the flag off — the
default everywhere, including the truth table and the API — a component's
``delay`` is ignored and settling is the classic run-to-fixed-point loop, so
these tests pin down both the inert off path and the new on path.
"""

import json
from pathlib import Path

import pytest

from digisim.circuit import Circuit
from digisim.cli import build_truth_table
from digisim.core import CircuitError, OscillationError
from digisim.sim import Simulation

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


def build(components, wires, name="t"):
    return Circuit.from_json({"name": name, "components": components, "wires": wires})


def trace(sim, key):
    """Recorded values of one ``comp.pin`` signal, oldest sample first."""
    return [snapshot.get(key) for _, snapshot in sim.recorder.samples]


def first_high(values):
    """Index of the first truthy sample, or None if the signal never rises."""
    return next((k for k, v in enumerate(values) if v), None)


def buffer_chain(delays):
    """input(1) -> buff -> ... -> output, with one delay per buffer."""
    comps = [{"id": "i", "type": "input", "value": 1}]
    wires = []
    for k, delay in enumerate(delays):
        comps.append({"id": f"g{k}", "type": "buff", "delay": delay})
        source = "i" if k == 0 else f"g{k - 1}"
        wires.append({"from": [source, "out"], "to": [f"g{k}", "a"]})
    wires.append({"from": [f"g{len(delays) - 1}", "out"], "to": ["o", "in"]})
    comps.append({"id": "o", "type": "output"})
    return build(comps, wires)


def ring(delay):
    """A NOT feeding back to its own input: oscillates only if delayed."""
    return build(
        [{"id": "n", "type": "not", "delay": delay}],
        [{"from": ["n", "out"], "to": ["n", "a"]}],
    )


def dff(q_delay):
    comps = [
        {"id": "clk", "type": "clock", "period": 4},
        {"id": "d", "type": "input", "value": 1},
        {"id": "f", "type": "d_ff", "delay": q_delay},
        {"id": "o", "type": "output"},
    ]
    wires = [
        {"from": ["clk", "out"], "to": ["f", "C"]},
        {"from": ["d", "out"], "to": ["f", "D"]},
        {"from": ["f", "Q"], "to": ["o", "in"]},
    ]
    return build(comps, wires)


def dff_q_rise(delay, delays):
    """Step at which Q first goes high for a D flip-flop with that delay."""
    sim = Simulation(dff(delay), delays=delays)
    sim.run(12)
    return first_high(trace(sim, "f.Q"))


def hazard():
    """``Y = A·B + Ā·C`` with B = C = 1: the textbook static-1 hazard.

    Y must hold 1 across an A transition, but if the making path is slower
    than the breaking path the OR briefly sees two zeros. The delays are
    tuned so the slow path is A·B (3 steps) and the fast one is Ā·C (1 step).
    """
    comps = [
        {"id": "a", "type": "input", "value": 0},
        {"id": "b", "type": "constant", "value": 1},
        {"id": "c", "type": "constant", "value": 1},
        {"id": "inv", "type": "not", "delay": 0},
        {"id": "make", "type": "and", "delay": 3},
        {"id": "brk", "type": "and", "delay": 1},
        {"id": "o1", "type": "or", "delay": 1},
        {"id": "out", "type": "output"},
    ]
    wires = [
        {"from": ["a", "out"], "to": ["inv", "a"]},
        {"from": ["a", "out"], "to": ["make", "a"]},
        {"from": ["b", "out"], "to": ["make", "b"]},
        {"from": ["inv", "out"], "to": ["brk", "a"]},
        {"from": ["c", "out"], "to": ["brk", "b"]},
        {"from": ["make", "out"], "to": ["o1", "a"]},
        {"from": ["brk", "out"], "to": ["o1", "b"]},
        {"from": ["o1", "out"], "to": ["out", "in"]},
    ]
    return build(comps, wires)


def ripple(stages, delay, period):
    """Asynchronous up counter: each stage clocks off the previous Q."""
    comps = [
        {"id": "clk", "type": "clock", "period": period},
        {"id": "hi", "type": "constant", "value": 1},
    ]
    wires = [{"from": ["clk", "out"], "to": ["f0", "C"]}]
    for k in range(stages):
        comps.append({"id": f"f{k}", "type": "t_ff", "delay": delay})
        wires.append({"from": ["hi", "out"], "to": [f"f{k}", "T"]})
        if k:
            wires.append({"from": [f"f{k - 1}", "Q"], "to": [f"f{k}", "C"]})
    return build(comps, wires)


# -- the delay field itself ---------------------------------------------------


def test_delay_defaults_to_zero_and_is_omitted_from_json():
    circuit = build([{"id": "g", "type": "and"}], [])
    assert circuit.component("g").delay == 0
    assert "delay" not in circuit.component("g").to_json()


def test_delay_round_trips_through_json():
    circuit = build([{"id": "g", "type": "and", "delay": 3}], [])
    assert circuit.component("g").delay == 3
    assert circuit.component("g").to_json()["delay"] == 3


@pytest.mark.parametrize("bad", [-1, 1.5, "2", True, [1]])
def test_invalid_delays_are_rejected(bad):
    with pytest.raises(CircuitError):
        build([{"id": "g", "type": "and", "delay": bad}], [])


def test_delay_survives_subcircuit_flattening():
    circuit = Circuit.from_json(
        {
            "name": "h",
            "subcircuits": {
                "buf": {
                    "components": [
                        {"id": "p", "type": "input"},
                        {"id": "g", "type": "buff", "delay": 2},
                        {"id": "r", "type": "output"},
                    ],
                    "wires": [
                        {"from": ["p", "out"], "to": ["g", "a"]},
                        {"from": ["g", "out"], "to": ["r", "in"]},
                    ],
                }
            },
            "components": [
                {"id": "i", "type": "input", "value": 1},
                {"id": "u", "type": "sub", "def": "buf"},
                {"id": "o", "type": "output"},
            ],
            "wires": [
                {"from": ["i", "out"], "to": ["u", "p"]},
                {"from": ["u", "r"], "to": ["o", "in"]},
            ],
        }
    )
    assert circuit.component("u/g").delay == 2
    sim = Simulation(circuit, delays=True)
    sim.run(4)
    assert trace(sim, "o.out")[:2] == [False, False]  # still in flight
    assert trace(sim, "o.out")[-1] is True


# -- off mode is the classic instant settle ----------------------------------


def test_delays_off_ignore_the_delay_field_entirely():
    circuit = buffer_chain([5, 5, 5])
    sim = Simulation(circuit, delays=False)
    # The power-on settle alone must reach the fixed point.
    assert circuit.component("o").inputs["in"] is True
    assert sim.delays is False


def test_delays_off_settles_a_chain_that_would_stay_pending_when_on():
    on = Simulation(buffer_chain([2, 2]), delays=True)
    assert on.circuit.component("o").inputs["in"] is False  # not yet propagated
    off = Simulation(buffer_chain([2, 2]), delays=False)
    assert off.circuit.component("o").inputs["in"] is True


def test_results_match_instant_settle_once_delays_have_elapsed():
    """Delays shift when a value appears, never what it settles to."""
    payload = json.loads((EXAMPLES / "adder_4bit.json").read_text())
    instant = Simulation(Circuit.from_json(payload), delays=False)
    delayed = Simulation(Circuit.from_json(payload), delays=True)
    for sim in (instant, delayed):
        sim.circuit.component("a").set(5)
        sim.circuit.component("b").set(3)
        sim.circuit.set_input("cin", 1)
        for comp in sim.circuit.components:
            comp.delay = 2
    instant.settle()
    delayed.run(20)  # plenty for every 2-step delay to drain
    # 5 + 3 + 1 = 9, no carry out.
    assert instant.circuit.component("sum").outputs["out"] == (
        True,
        False,
        False,
        True,
    )
    for pin in ("sum", "cout"):
        assert delayed.circuit.component(pin).outputs["out"] == (
            instant.circuit.component(pin).outputs["out"]
        )


# -- on mode: lag, oscillation, and pulse shaping ----------------------------


def test_output_lags_by_exactly_the_sum_of_the_delays():
    sim = Simulation(buffer_chain([1, 1, 1]), delays=True)
    sim.run(5)
    assert trace(sim, "o.out") == [False, False, False, True, True]


def test_each_component_contributes_its_own_delay():
    sim = Simulation(buffer_chain([2, 1]), delays=True)
    sim.run(5)
    assert first_high(trace(sim, "g0.out")) == 2
    assert first_high(trace(sim, "g1.out")) == 3
    assert first_high(trace(sim, "o.out")) == 3


def test_a_zero_delay_combinational_loop_still_raises_with_delays_on():
    with pytest.raises(OscillationError):
        Simulation(ring(delay=0), delays=True)


def test_feedback_through_a_delay_becomes_a_ring_oscillator():
    sim = Simulation(ring(delay=1), delays=True)
    sim.run(6)
    assert trace(sim, "n.out") == [False, True, False, True, False, True]


def test_a_pulse_narrower_than_the_delay_never_propagates():
    """A change that reverses before its delay elapses is cancelled."""
    circuit = buffer_chain([3])
    circuit.set_input("i", 0)
    sim = Simulation(circuit, delays=True)
    sim.settle()
    circuit.set_input("i", 1)
    sim.step()  # the buffer now wants 1, three steps from view
    assert len(sim._pending) == 1
    circuit.set_input("i", 0)  # ...and changes its mind before it is due
    sim.run(6)
    assert not any(trace(sim, "o.out")), "a stale pulse was published"


def test_reset_drops_publications_still_in_flight():
    circuit = buffer_chain([5])
    circuit.set_input("i", 0)
    sim = Simulation(circuit, delays=True)
    sim.settle()

    sim.run(3)  # advance the clock, nothing to propagate yet
    assert sim._pending == []
    circuit.set_input("i", 1)
    sim.settle()  # the buffer now wants to publish at t = 3 + 5 = 8
    assert len(sim._pending) == 1

    sim.reset()
    assert sim.time == 0
    assert circuit.component("o").outputs["out"] is False
    sim.run(9)
    # The discarded schedule would have fired at t=8; a fresh delay measured
    # from the reset fires at t=5.
    assert first_high(trace(sim, "o.out")) == 5


def test_turning_delays_off_mid_run_snaps_to_the_instant_state():
    circuit = buffer_chain([3, 3])
    sim = Simulation(circuit, delays=True)
    sim.set_delays(True)
    assert sim.delays is True
    sim.run(1)
    assert len(sim._pending) == 1

    sim.set_delays(False)
    assert sim._pending == [] and sim._scheduled == {}
    sim.settle()
    assert circuit.component("o").inputs["in"] is True


# -- sequential logic keeps working ------------------------------------------


@pytest.mark.parametrize("delay", [0, 1, 2])
def test_flip_flop_clock_to_q_delay_only_shifts_q(delay):
    base = dff_q_rise(0, delays=True)
    sim = Simulation(dff(delay), delays=True)
    sim.run(12)
    assert first_high(trace(sim, "f.Q")) == base + delay
    assert sim.circuit.component("f").state is True, "the FF must still latch"


def test_flip_flop_q_delay_is_inert_when_delays_are_off():
    assert dff_q_rise(5, delays=False) == dff_q_rise(0, delays=False)


def test_ripple_counter_staggers_its_bits_instead_of_bunching_them():
    # Without delays the engine resolves the whole ripple inside one step, so
    # all bits move together; with a one-step delay the ripple becomes visible.
    steps = 64  # eight clock edges at period 8: a full count cycle
    tight = Simulation(ripple(3, delay=0, period=8), delays=True)
    tight.run(steps)
    rises = [first_high(trace(tight, f"f{k}.Q")) for k in range(3)]
    assert rises[0] == rises[1] == rises[2], "instant ripple bunches the bits"

    rippled = Simulation(ripple(3, delay=1, period=8), delays=True)
    rippled.run(steps)
    staggered = [first_high(trace(rippled, f"f{k}.Q")) for k in range(3)]
    assert staggered == [rises[0] + 1, rises[0] + 2, rises[0] + 3]
    # ...and it still counts: every one of the eight states is visited.
    visited = {
        tuple(snap.get(f"f{k}.Q") for k in range(3))
        for _, snap in rippled.recorder.samples
    }
    assert len(visited) == 8


# -- hazards are the point ---------------------------------------------------


def test_static_hazard_is_invisible_without_delays():
    circuit = hazard()
    sim = Simulation(circuit, delays=False)
    sim.run(2)
    circuit.set_input("a", 1)
    sim.run(8)
    assert all(trace(sim, "o1.out")), "instant settle must not glitch"


def test_static_hazard_appears_once_delays_are_modelled():
    circuit = hazard()
    sim = Simulation(circuit, delays=True)
    sim.run(8)  # let the settled A=0 state fully propagate
    circuit.set_input("a", 1)
    sim.run(8)
    after = trace(sim, "o1.out")[8:]
    assert False in after, "expected a glitch while the two paths race"
    assert after[-1] is True, "the hazard must settle back to the correct 1"


# -- the truth table is always an instant settle -----------------------------


def test_truth_table_ignores_delays():
    """A truth table asks for stable values, so it never uses the timed path."""
    comps = [
        {"id": "a", "type": "input"},
        {"id": "b", "type": "input"},
        {"id": "inv", "type": "not", "delay": 9},
        {"id": "and1", "type": "and", "delay": 9},
        {"id": "or1", "type": "or", "delay": 9},
        {"id": "out", "type": "output"},
    ]
    wires = [
        {"from": ["a", "out"], "to": ["inv", "a"]},
        {"from": ["a", "out"], "to": ["and1", "a"]},
        {"from": ["b", "out"], "to": ["and1", "b"]},
        {"from": ["inv", "out"], "to": ["or1", "a"]},
        {"from": ["and1", "out"], "to": ["or1", "b"]},
        {"from": ["or1", "out"], "to": ["out", "in"]},
    ]
    table = build_truth_table(build(comps, wires))
    # Y = ~A + A·B for (A,B) in 00,01,10,11
    assert table["rows"] == [[True], [True], [False], [True]]
