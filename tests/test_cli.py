import json
from pathlib import Path

from digisim.cli import build_truth_table, main
from digisim.circuit import Circuit

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


def test_build_truth_table_restores_inputs():
    circuit = Circuit.from_file(EXAMPLES / "half_adder.json")
    circuit.set_input("a", True)
    table = build_truth_table(circuit)
    assert len(table["rows"]) == 4
    # Probing must not leave input state behind.
    assert circuit.component("a").value == 1
    assert circuit.component("b").value == 0


def test_truth_table_skips_bus_inputs():
    circuit = Circuit.from_json(
        {
            "components": [
                {"id": "sel", "type": "input"},
                {"id": "d", "type": "input", "width": 4, "value": 9},
                {"id": "m", "type": "mux", "bits": 4},
                {"id": "zero", "type": "constant", "value": 0, "width": 4},
                {"id": "out", "type": "output", "width": 4},
            ],
            "wires": [
                {"from": ["zero", "out"], "to": ["m", "a"]},
                {"from": ["d", "out"], "to": ["m", "b"]},
                {"from": ["sel", "out"], "to": ["m", "sel"]},
                {"from": ["m", "out"], "to": ["out", "in"]},
            ],
        }
    )
    table = build_truth_table(circuit)
    # Only the 1-bit input is enumerated; the bus input stays at 9.
    assert [i["id"] for i in table["inputs"]] == ["sel"]
    assert [i["id"] for i in table["all_inputs"]] == ["d", "sel"]
    # Rows are output-value lists: 1-bit input 0 -> mux picks a=0, 1 -> b=9.
    assert table["rows"] == [[0], [9]]


def test_truth_table(capsys):
    code = main(["run", str(EXAMPLES / "half_adder.json"), "--truth-table"])
    out = capsys.readouterr().out
    assert code == 0
    assert "A B | Carry Sum" in out
    assert "0 0  | 0 0" in out
    assert "1 1  | 1 0" in out


def test_run_with_waveform(capsys):
    code = main(
        ["run", str(EXAMPLES / "ripple_counter.json"), "--steps", "12", "--wave"]
    )
    out = capsys.readouterr().out
    assert code == 0
    assert "Q0 = " in out
    assert "Q1 = " in out
    assert "time |" in out


def test_missing_file(capsys):
    code = main(["run", "does_not_exist.json"])
    assert code == 1
    assert "error:" in capsys.readouterr().err


def test_delays_flag_is_opt_in(capsys, tmp_path):
    chain = {
        "name": "chain",
        "components": [
            {"id": "i", "type": "input", "value": 1},
            {"id": "g", "type": "buff", "delay": 6},
            {"id": "o", "type": "output"},
        ],
        "wires": [
            {"from": ["i", "out"], "to": ["g", "a"]},
            {"from": ["g", "out"], "to": ["o", "in"]},
        ],
    }
    path = tmp_path / "chain.json"
    path.write_text(json.dumps(chain))

    main(["run", str(path), "--steps", "3"])
    assert "o = 1" in capsys.readouterr().out  # instant: delay ignored

    main(["run", str(path), "--steps", "3", "--delays", "--wave"])
    out = capsys.readouterr().out
    assert "o = 0" in out  # the change is still in flight
    assert "time |" in out

    main(["run", str(path), "--steps", "8", "--delays"])
    assert "o = 1" in capsys.readouterr().out  # ...until the delay elapses