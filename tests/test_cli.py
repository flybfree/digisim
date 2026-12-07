from pathlib import Path

from digisim.cli import main

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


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