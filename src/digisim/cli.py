"""Command-line interface: ``python -m digisim run <circuit.json>``."""

from __future__ import annotations

import argparse
import sys

from digisim.circuit import Circuit
from digisim.core import CircuitError
from digisim.sim import Simulation

MAX_TRUTH_TABLE_INPUTS = 6


def _format_table(circuit: Circuit) -> str:
    inputs = sorted(circuit.input_components, key=lambda c: c.id)
    outputs = sorted(circuit.output_components, key=lambda c: c.id)
    if not outputs:
        return "circuit has no output components"
    if len(inputs) > MAX_TRUTH_TABLE_INPUTS:
        return (
            f"too many inputs for a truth table "
            f"({len(inputs)} > {MAX_TRUTH_TABLE_INPUTS})"
        )
    header_in = " ".join(i.label for i in inputs)
    header_out = " ".join(o.label for o in outputs)
    lines = [f"{header_in} | {header_out}"]
    sim = Simulation(circuit)
    for value in range(2 ** len(inputs)):
        bits = [
            (value >> (len(inputs) - 1 - k)) & 1 for k in range(len(inputs))
        ]
        for comp, bit in zip(inputs, bits):
            comp.set(bool(bit))
        sim.settle()
        row_in = " ".join("1" if b else "0" for b in bits)
        row_out = " ".join("1" if o.outputs["out"] else "0" for o in outputs)
        lines.append(f"{row_in}  | {row_out}")
    return "\n".join(lines)


def _format_waveform(sim: Simulation, limit: int = 64) -> str:
    signals = sim.recorder.signals()
    if not signals:
        return "no signals recorded"
    samples = sim.recorder.samples[:limit]
    width = max(len(s) for s in signals) + 1
    lines = ["time | " + " ".join(s.ljust(width) for s in signals)]
    for time, snapshot in samples:
        row = " ".join(
            ("1" if snapshot.get(s) else "0").ljust(width) for s in signals
        )
        lines.append(f"{time:>4} | {row}")
    remaining = len(sim.recorder.samples) - limit
    if remaining > 0:
        lines.append(f"... ({remaining} more samples)")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="digisim", description="Digital logic simulator")
    sub = parser.add_subparsers(dest="command", required=True)

    run = sub.add_parser("run", help="simulate a circuit JSON file")
    run.add_argument("circuit", help="path to a circuit JSON file")
    run.add_argument("--steps", type=int, default=16, help="number of steps to simulate")
    run.add_argument("--truth-table", action="store_true", help="print a truth table instead of stepping")
    run.add_argument("--wave", action="store_true", help="print a text waveform after stepping")

    args = parser.parse_args(argv)
    try:
        circuit = Circuit.from_file(args.circuit)
    except (OSError, ValueError, CircuitError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    if args.truth_table:
        print(_format_table(circuit))
        return 0

    sim = Simulation(circuit)
    sim.run(args.steps)
    outputs = sorted(circuit.output_components, key=lambda c: c.id)
    if outputs:
        for out in outputs:
            print(f"{out.label} = {'1' if out.outputs['out'] else '0'}")
    else:
        print("circuit has no output components")
    if args.wave:
        print()
        print(_format_waveform(sim))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())