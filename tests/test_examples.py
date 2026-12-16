import json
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


# Opcode -> operation, as wired by the 4-bit select. s3 picks the unit: 0 is
# the logic/arithmetic mux tree (chosen by s2 s1 s0), 1 is the barrel shifter
# (direction from s2, amount 0..3 from s1 s0).
def alu_apply(op, a, b):
    if op <= 7:
        return {0: a & b, 1: a | b, 2: a ^ b, 3: (~a) & 0xF, 4: a, 5: b,
                6: a + b, 7: a - b}[op] & 0xF  # 7 is A + ~B + 1
    if op <= 11:
        return (a << (op - 8)) & 0xF  # logical left, zero fill
    return a >> (op - 12)  # logical right, zero fill


def signed(value):
    """A 4-bit pattern read as two's complement."""
    return value - 16 if value >= 8 else value


def test_alu_4bit_every_operation():
    """All sixteen opcodes over every A/B pair, including the flags."""
    circuit = Circuit.from_file(EXAMPLES / "alu_4bit.json")
    sim = Simulation(circuit)
    for op in range(16):
        for a in range(16):
            for b in range(16):
                circuit.set_input("a", a)
                circuit.set_input("b", b)
                circuit.set_input("sel", op)
                sim.settle()
                snap = circuit.signal_snapshot()
                want = alu_apply(op, a, b)
                assert snap["result.out"] == want, f"op {op}: {a:#x} op {b:#x}"
                assert snap["zero.out"] is (want == 0)
                # Carry belongs to the adder, A<B to the subtractor and Ovf to
                # both. Each is qualified by the selected opcode *and* by the
                # selected unit, so they read 0 elsewhere instead of leaking a
                # stale flag: opcode 14 shares its low three bits with 6, which
                # is exactly why the unit bit has to be part of the decode.
                assert snap["cout.out"] is (op == 6 and a + b > 0xF)
                assert snap["lt.out"] is (op == 7 and a < b)
                if op == 6:
                    exact = signed(a) + signed(b)
                elif op == 7:
                    exact = signed(a) - signed(b)
                else:
                    exact = None
                if exact is None:
                    assert snap["ovf.out"] is False
                else:
                    assert snap["ovf.out"] is (exact < -8 or exact > 7)


def test_comparator_4bit_example():
    """A > B / A < B / A = B over every input pair, mutually exclusive."""
    circuit = Circuit.from_file(EXAMPLES / "comparator_4bit.json")
    sim = Simulation(circuit)
    for a in range(16):
        for b in range(16):
            circuit.set_input("a", a)
            circuit.set_input("b", b)
            sim.settle()
            snap = circuit.signal_snapshot()
            flags = (snap["agt.out"], snap["alt.out"], snap["aeq.out"])
            assert flags == (a > b, a < b, a == b), f"A={a} B={b}: {flags}"
            # The MSB-priority cascade must assert exactly one flag.
            assert sum(flags) == 1


def test_alu_4bit_subtract_and_carry_cases():
    circuit = Circuit.from_file(EXAMPLES / "alu_4bit.json")
    sim = Simulation(circuit)
    # 9 - 0xA borrows: result wraps to 0xF and A<B raises.
    circuit.set_input("a", 9)
    circuit.set_input("b", 10)
    circuit.set_input("sel", 7)
    sim.settle()
    snap = circuit.signal_snapshot()
    assert snap["result.out"] == 0xF
    assert snap["lt.out"] is True
    assert snap["zero.out"] is False
    # 0xF + 0xF: wraps to 0xE with a carry, and the zero flag is not fooled by
    # the discarded carry.
    circuit.set_input("a", 15)
    circuit.set_input("b", 15)
    circuit.set_input("sel", 6)
    sim.settle()
    snap = circuit.signal_snapshot()
    assert snap["result.out"] == 0xE
    assert snap["cout.out"] is True
    assert snap["lt.out"] is False
    # 8 - 8: zero flag from the subtract path.
    circuit.set_input("a", 8)
    circuit.set_input("b", 8)
    circuit.set_input("sel", 7)
    sim.settle()
    snap = circuit.signal_snapshot()
    assert snap["result.out"] == 0
    assert snap["zero.out"] is True
    assert snap["lt.out"] is False


def test_barrel_shifter_example():
    """Every direction, shift amount and data pattern."""
    circuit = Circuit.from_file(EXAMPLES / "barrel_shifter.json")
    sim = Simulation(circuit)
    for direction in (0, 1):
        for shift in range(4):
            for data in range(16):
                circuit.set_input("d", data)
                circuit.set_input("s", shift)
                circuit.set_input("dir", direction)
                sim.settle()
                want = ((data << shift) & 0xF) if direction == 0 else data >> shift
                got = circuit.signal_snapshot()["q.out"]
                assert got == want, (
                    f"dir={direction} shift={shift} data={data:#x}: {got:#x} != {want:#x}"
                )


def test_shift_register_modes():
    """Hold / shift right / shift left / parallel load over one clock edge."""
    HOLD, SHIFT_RIGHT, SHIFT_LEFT, LOAD = 0, 1, 2, 3

    def model(mode, state, parallel, serial_right, serial_left):
        if mode == LOAD:
            return parallel
        if mode == SHIFT_RIGHT:
            return ((serial_right << 3) | (state >> 1)) & 0xF  # in at the MSB
        if mode == SHIFT_LEFT:
            return ((state << 1) | serial_left) & 0xF  # in at the LSB
        return state

    circuit = Circuit.from_file(EXAMPLES / "shift_register.json")
    sim = Simulation(circuit)
    for mode in range(4):
        for state in range(16):
            for parallel in (0b1100, 0b0011):
                for serial_right in (0, 1):
                    for serial_left in (0, 1):
                        circuit.set_input("srg", serial_right)
                        circuit.set_input("srl", serial_left)
                        # Reach `state` with a load, then take one clock edge.
                        circuit.set_input("p", state)
                        circuit.set_input("m", LOAD)
                        sim.run(2)
                        assert circuit.signal_snapshot()["q.out"] == state
                        circuit.set_input("p", parallel)
                        circuit.set_input("m", mode)
                        sim.run(2)
                        got = circuit.signal_snapshot()["q.out"]
                        want = model(mode, state, parallel, serial_right, serial_left)
                        assert got == want, (
                            f"mode={mode} state={state:04b} p={parallel:04b} "
                            f"srg={serial_right} srl={serial_left}: {got:04b} != {want:04b}"
                        )


def test_shift_register_holds_across_idle_clocks():
    circuit = Circuit.from_file(EXAMPLES / "shift_register.json")
    sim = Simulation(circuit)
    circuit.set_input("p", 0b1011)
    circuit.set_input("m", 3)  # load
    sim.run(2)
    assert circuit.signal_snapshot()["q.out"] == 0b1011
    circuit.set_input("m", 0)  # hold
    sim.run(10)
    assert circuit.signal_snapshot()["q.out"] == 0b1011


# Which segments light for each digit: a is the top bar, then clockwise b/c on
# the right, d/e/f on the bottom and left, g the middle bar.
SEGMENT_MAP = {
    "a": "02356789",
    "b": "01234789",
    "c": "013456789",
    "d": "0235689",
    "e": "0268",
    "f": "045689",
    "g": "2345689",
}


def test_seven_segment_example():
    """The ten BCD digit patterns, and a blank display for codes above 9."""
    circuit = Circuit.from_file(EXAMPLES / "seven_segment.json")
    sim = Simulation(circuit)
    for digit in range(16):
        circuit.set_input("d", digit)
        sim.settle()
        snap = circuit.signal_snapshot()
        lit = "".join(seg for seg in "abcdefg" if snap[f"o{seg}.out"])
        want = (
            "".join(seg for seg in "abcdefg" if str(digit) in SEGMENT_MAP[seg])
            if digit < 10
            else ""  # not a BCD code
        )
        assert lit == want, f"input {digit}: lit {lit!r}, want {want!r}"
        shown = circuit.component("disp").segments
        assert "".join(seg for seg in "abcdefg" if shown[seg]) == want


def test_alu_4bit_shift_operations():
    circuit = Circuit.from_file(EXAMPLES / "alu_4bit.json")
    sim = Simulation(circuit)

    def run(op, a, b=0):
        circuit.set_input("a", a)
        circuit.set_input("b", b)
        circuit.set_input("sel", op)
        sim.settle()
        return circuit.signal_snapshot()

    assert run(9, 0b1100)["result.out"] == 0b1000  # << 1, MSB dropped
    assert run(11, 0b0001)["result.out"] == 0b1000  # << 3
    assert run(13, 0b0011)["result.out"] == 0b0001  # >> 1, zero-filled
    assert run(15, 0b1000)["result.out"] == 0b0001  # >> 3

    # Opcode 14 (1110) overlaps the low three bits of the add opcode (0110):
    # the adder is still computing in the background, so the unit bit is what
    # keeps its carry out of Cout. Same story for A<B and Ovf.
    snap = run(14, 0b0001, 0b1111)
    assert snap["result.out"] == 0
    assert snap["zero.out"] is True
    assert snap["cout.out"] is False
    assert snap["lt.out"] is False
    assert snap["ovf.out"] is False


def test_alu_4bit_signed_overflow():
    circuit = Circuit.from_file(EXAMPLES / "alu_4bit.json")
    sim = Simulation(circuit)

    def run(op, a, b):
        circuit.set_input("a", a)
        circuit.set_input("b", b)
        circuit.set_input("sel", op)
        sim.settle()
        return circuit.signal_snapshot()

    ADD, SUB = 6, 7
    # 7 + 1 = 8 does not fit in a signed nibble, though the 4-bit sum is right.
    snap = run(ADD, 0x7, 0x1)
    assert snap["result.out"] == 0x8
    assert snap["ovf.out"] is True
    # -8 + -1 = -9, likewise.
    snap = run(ADD, 0x8, 0xF)
    assert snap["result.out"] == 0x7
    assert snap["ovf.out"] is True
    # No wraparound: the carry flag is a red herring here, it stays low.
    snap = run(ADD, 0x4, 0x3)
    assert snap["result.out"] == 0x7
    assert snap["ovf.out"] is False
    assert snap["cout.out"] is False
    # 7 - (-1) = 8 and -8 - 1 = -9 overflow on subtract too...
    assert run(SUB, 0x7, 0xF)["ovf.out"] is True
    assert run(SUB, 0x8, 0x1)["ovf.out"] is True
    # ...while an unsigned borrow is not the same thing as a signed overflow.
    snap = run(SUB, 0x0, 0x1)
    assert snap["result.out"] == 0xF
    assert snap["lt.out"] is True
    assert snap["ovf.out"] is False


def test_ripple_adder_4bit_adds_every_combination():
    """The hierarchy example: four full-adder slices, each built from half adders."""
    from digisim.hierarchy import def_ports

    path = EXAMPLES / "ripple_adder_4bit.json"
    data = json.loads(path.read_text())
    # Named ports, in the order the ports are laid out top to bottom.
    assert def_ports(data["subcircuits"]["half_adder"]) == (["A", "B"], ["SUM", "CARRY"])
    assert def_ports(data["subcircuits"]["full_adder"]) == (
        ["A", "B", "CIN"],
        ["SUM", "COUT"],
    )

    circuit = Circuit.from_file(path)
    sim = Simulation(circuit)
    for a in range(16):
        for b in range(16):
            for cin in (0, 1):
                circuit.set_input("a", a)
                circuit.set_input("b", b)
                circuit.set_input("cin", cin)
                sim.settle()
                snapshot = circuit.signal_snapshot()
                total = a + b + cin
                assert snapshot["s.out"] == total % 16, (a, b, cin)
                assert snapshot["cout.out"] is bool(total // 16), (a, b, cin)


def test_ripple_adder_slices_are_reused_not_copied():
    """One definition, four instances: the point of the whole feature."""
    path = EXAMPLES / "ripple_adder_4bit.json"
    data = json.loads(path.read_text())
    assert {c["def"] for c in data["components"] if c["type"] == "sub"} == {"full_adder"}
    # The full adder is itself built from the half adder definition.
    assert {c["def"] for c in data["subcircuits"]["full_adder"]["components"] if c["type"] == "sub"} == {
        "half_adder"
    }

    circuit = Circuit.from_file(path)
    sim = Simulation(circuit)
    circuit.set_input("a", 1)
    circuit.set_input("b", 1)
    circuit.set_input("cin", 1)
    sim.settle()
    snapshot = circuit.signal_snapshot()
    # Bit 0 computes 1+1+1: sum 1, carry 1. Instance-prefixed ids keep the
    # slices' internals visible in the waveform panel.
    assert snapshot["fa0/SUM.out"] is True
    assert snapshot["fa0/COUT.out"] is True
    # ...down to the gates two levels deep, inside a half adder inside a slice.
    assert snapshot["fa0/ha1/xg.out"] is False  # A xor B == 0
    assert snapshot["fa0/ha1/ag.out"] is True  # A and B == 1
    # The carry ripples: bit 1 sees bit 0's carry, not Cin. A *driven* input
    # port's component is dropped by flatten (the external driver is wired
    # straight to the consumers), so the evidence is what the slice computes:
    # 0 + 0 + carry-in 1 gives sum 1, which it could not do from Cin = 0.
    assert snapshot["fa1/SUM.out"] is True
    assert snapshot["fa1/COUT.out"] is False
