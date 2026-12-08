"""Command-line interface: ``python -m digisim run <circuit.json>``."""

from __future__ import annotations

import argparse
import sys

from digisim.circuit import Circuit
from digisim.core import CircuitError, _bits_to_int
from digisim.sim import Simulation

MAX_TRUTH_TABLE_INPUTS = 6


def _table_value(value):
    """Normalize a pin value for the truth table: int for buses, bool otherwise."""
    return _bits_to_int(value) if isinstance(value, tuple) else bool(value)


def build_truth_table(circuit: Circuit) -> dict:
    """Enumerate all combinations of the 1-bit inputs of a combinational
    circuit. Bus inputs keep their current values during enumeration.

    Returns ``{"inputs": [...], "outputs": [...], "rows": [[...]]}``.
    Restores input values afterwards so probing does not disturb the
    circuit's externally set state.
    """
    inputs = sorted(circuit.input_components, key=lambda c: c.id)
    outputs = sorted(circuit.output_components, key=lambda c: c.id)
    if not outputs:
        raise CircuitError("circuit has no output components")
    one_bit = [c for c in inputs if c.width == 1]
    if len(one_bit) > MAX_TRUTH_TABLE_INPUTS:
        raise CircuitError(
            f"too many inputs for a truth table "
            f"({len(one_bit)} > {MAX_TRUTH_TABLE_INPUTS})"
        )
    saved = {c.id: c.value for c in inputs}
    sim = Simulation(circuit)
    try:
        rows = []
        for value in range(2 ** len(one_bit)):
            bits = [
                (value >> (len(one_bit) - 1 - k)) & 1 for k in range(len(one_bit))
            ]
            for comp, bit in zip(one_bit, bits):
                comp.set(bool(bit))
            sim.settle()
            rows.append([_table_value(o.outputs["out"]) for o in outputs])
    finally:
        for c in inputs:
            c.set(saved[c.id])
        sim.settle()
    return {
        "inputs": [
            {"id": c.id, "label": c.label, "width": c.width} for c in one_bit
        ],
        "all_inputs": [
            {"id": c.id, "label": c.label, "width": c.width} for c in inputs
        ],
        "outputs": [
            {
                "id": c.id,
                "label": c.label,
                "width": c.width,
            }
            for c in outputs
        ],
        "rows": rows,
    }


def _format_value(value) -> str:
    if isinstance(value, tuple):
        number = _bits_to_int(value)
        return f"{number} (0x{number:X})"
    return "1" if value else "0"


def _format_table(circuit: Circuit) -> str:
    table = build_truth_table(circuit)
    header_in = " ".join(i["label"] for i in table["inputs"])
    header_out = " ".join(o["label"] for o in table["outputs"])
    lines = [f"{header_in} | {header_out}"]
    n_in = len(table["inputs"])
    for index, row in enumerate(table["rows"]):
        bits = [(index >> (n_in - 1 - k)) & 1 for k in range(n_in)]
        row_in = " ".join("1" if b else "0" for b in bits)
        row_out = " ".join(
            "1" if v is True else "0" if v is False else str(v) for v in row
        )
        lines.append(f"{row_in}  | {row_out}")
    if any(i["width"] != 1 for i in table["all_inputs"]):
        lines.append("(bus inputs held at current value)")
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
    run.add_argument(
        "--delays",
        action="store_true",
        help="honour each component's \"delay\" (in steps) instead of settling instantly",
    )
    run.add_argument("--truth-table", action="store_true", help="print a truth table instead of stepping")
    run.add_argument("--wave", action="store_true", help="print a text waveform after stepping")

    # `serve` owns its flags in digisim.serve, so the executable and this CLI
    # present exactly the same ones. Imported lazily: `digisim run` has no
    # business pulling in the web server's import graph.
    from digisim.serve import add_arguments, serve

    add_arguments(sub.add_parser("serve", help="run the web UI on this machine and open it"))

    args = parser.parse_args(argv)
    if args.command == "serve":
        return serve(args)
    try:
        circuit = Circuit.from_file(args.circuit)
    except (OSError, ValueError, CircuitError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    if args.truth_table:
        print(_format_table(circuit))
        return 0

    sim = Simulation(circuit, delays=args.delays)
    sim.run(args.steps)
    outputs = sorted(circuit.output_components, key=lambda c: c.id)
    if outputs:
        for out in outputs:
            print(f"{out.label} = {_format_value(out.outputs['out'])}")
    else:
        print("circuit has no output components")
    if args.wave:
        print()
        print(_format_waveform(sim))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())