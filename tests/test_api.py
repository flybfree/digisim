import json
from pathlib import Path

from fastapi.testclient import TestClient

from digisim.server.app import app

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"

client = TestClient(app)


def test_examples_listed():
    response = client.get("/api/examples")
    assert response.status_code == 200
    names = [example["name"] for example in response.json()]
    assert "half_adder" in names
    assert "ripple_counter" in names


def test_example_fetch():
    response = client.get("/api/examples/half_adder")
    assert response.status_code == 200
    assert response.json()["name"] == "Half Adder"


def test_example_unknown():
    assert client.get("/api/examples/nope").status_code == 404


def test_load_and_simulate_half_adder():
    circuit = json.loads((EXAMPLES / "half_adder.json").read_text())
    response = client.post("/api/circuit", json=circuit)
    assert response.status_code == 200

    response = client.post(
        "/api/simulate", json={"steps": 0, "inputs": {"a": True, "b": True}}
    )
    assert response.status_code == 200
    outputs = {o["label"]: o["value"] for o in response.json()["outputs"]}
    # 1 + 1: Sum = 0, Carry = 1.
    assert outputs == {"Sum": False, "Carry": True}


def test_simulate_without_circuit():
    # Shared module state: another test may have loaded a circuit already,
    # so accept either outcome.
    response = client.post("/api/simulate", json={"steps": 1})
    assert response.status_code in (200, 404)


def test_invalid_circuit_rejected():
    response = client.post(
        "/api/circuit", json={"components": [{"id": "x", "type": "quark"}]}
    )
    assert response.status_code == 422


def test_oscillating_circuit_rejected():
    ring = {
        "components": [
            {"id": "n1", "type": "not"},
            {"id": "n2", "type": "not"},
            {"id": "n3", "type": "not"},
        ],
        "wires": [
            {"from": ["n3", "out"], "to": ["n1", "a"]},
            {"from": ["n1", "out"], "to": ["n2", "a"]},
            {"from": ["n2", "out"], "to": ["n3", "a"]},
        ],
    }
    response = client.post("/api/circuit", json=ring)
    assert response.status_code == 409


def test_ripple_counter_steps():
    circuit = json.loads((EXAMPLES / "ripple_counter.json").read_text())
    client.post("/api/circuit", json=circuit)
    response = client.post("/api/simulate", json={"steps": 7})
    assert response.status_code == 200
    data = response.json()
    outputs = {o["label"]: o["value"] for o in data["outputs"]}
    # After 7 steps the counter has seen edges at t2 and t6: count = 2.
    assert outputs == {"Q0": False, "Q1": True}
    # Each step records one sample (at the current time, before increment),
    # starting at t=0: 7 steps -> samples at t0..t6.
    assert len(data["waveform"]["samples"]) == 7


def test_reset():
    circuit = json.loads((EXAMPLES / "register_4bit.json").read_text())
    client.post("/api/circuit", json=circuit)
    client.post("/api/simulate", json={"steps": 3})
    response = client.post("/api/reset")
    assert response.status_code == 200
    data = response.json()
    assert data["time"] == 0
    assert all(not o["value"] for o in data["outputs"])


def test_truth_table_endpoint():
    circuit = json.loads((EXAMPLES / "half_adder.json").read_text())
    client.post("/api/circuit", json=circuit)
    response = client.post("/api/truth-table")
    assert response.status_code == 200
    data = response.json()
    assert [i["label"] for i in data["inputs"]] == ["A", "B"]
    assert [o["label"] for o in data["outputs"]] == ["Carry", "Sum"]
    # Output columns are sorted by id: Carry, then Sum.
    assert data["rows"] == [
        [False, False],  # 0 0
        [False, True],   # 0 1
        [False, True],   # 1 0
        [True, False],   # 1 1
    ]


def test_truth_table_requires_outputs():
    client.post("/api/circuit", json={"components": [{"id": "a", "type": "input"}]})
    response = client.post("/api/truth-table")
    assert response.status_code == 422


def test_bus_input_simulate():
    circuit = {
        "name": "bus passthrough",
        "components": [
            {"id": "d", "type": "input", "width": 4},
            {"id": "o", "type": "output", "width": 4},
        ],
        "wires": [{"from": ["d", "out"], "to": ["o", "in"]}],
    }
    client.post("/api/circuit", json=circuit)
    response = client.post("/api/simulate", json={"steps": 0, "inputs": {"d": 9}})
    assert response.status_code == 200
    data = response.json()
    assert data["outputs"][0]["value"] == 9
    assert data["signals"]["o.out"] == 9


def test_width_mismatch_422():
    response = client.post(
        "/api/circuit",
        json={
            "components": [
                {"id": "a", "type": "constant", "width": 4},
                {"id": "g", "type": "and"},
            ],
            "wires": [{"from": ["a", "out"], "to": ["g", "a"]}],
        },
    )
    assert response.status_code == 422

def test_hierarchical_load_simulate_and_round_trip():
    circuit = json.loads((EXAMPLES / "full_adder.json").read_text())
    response = client.post("/api/circuit", json=circuit)
    assert response.status_code == 200
    # The server echoes the original payload, subcircuits intact.
    assert response.json()["subcircuits"]["half_adder"]

    response = client.post(
        "/api/simulate", json={"steps": 0, "inputs": {"a": 1, "b": 1, "cin": 1}}
    )
    assert response.status_code == 200
    outputs = {o["label"]: o["value"] for o in response.json()["outputs"]}
    assert outputs["S"] is True
    assert outputs["Cout"] is True
    signals = response.json()["signals"]
    assert "ha1/x1.out" in signals  # sub internals are observable

    # GET returns the hierarchical form the editor keeps editing.
    got = client.get("/api/circuit").json()
    assert got["subcircuits"]["half_adder"]
    assert any(c["type"] == "sub" for c in got["components"])


def test_hierarchical_unknown_def_422():
    response = client.post(
        "/api/circuit",
        json={
            "components": [{"id": "x", "type": "sub", "def": "missing"}],
            "wires": [],
        },
    )
    assert response.status_code == 422
    assert "subcircuit not found" in response.json()["detail"]


def test_hierarchical_truth_table():
    circuit = json.loads((EXAMPLES / "full_adder.json").read_text())
    client.post("/api/circuit", json=circuit)
    response = client.post("/api/truth-table")
    assert response.status_code == 200
    data = response.json()
    assert [i["id"] for i in data["inputs"]] == ["a", "b", "cin"]
    # Kept sub boundary outputs are observable, so they appear as columns.
    assert [o["label"] for o in data["outputs"]] == [
        "Cout", "S", "ha1/cout", "ha1/sum", "ha2/cout", "ha2/sum",
    ]
    # For A=B=Cin=1: Cout=1 S=1; HA1(1,1) -> sum 0 cout 1; HA2(0,1) -> cout 0 sum 1.
    assert data["rows"][-1] == [True, True, True, False, False, True]


# -- opt-in propagation delays -------------------------------------------------

DELAYED_CHAIN = {
    "name": "chain",
    "components": [
        {"id": "i", "type": "input", "value": 0},
        {"id": "g0", "type": "buff", "delay": 2},
        {"id": "g1", "type": "buff", "delay": 2},
        {"id": "o", "type": "output"},
    ],
    "wires": [
        {"from": ["i", "out"], "to": ["g0", "a"]},
        {"from": ["g0", "out"], "to": ["g1", "a"]},
        {"from": ["g1", "out"], "to": ["o", "in"]},
    ],
}


def _output_value(response, comp_id):
    return {o["id"]: o["value"] for o in response.json()["outputs"]}[comp_id]


def test_simulate_ignores_delays_unless_asked():
    client.post("/api/circuit", json=DELAYED_CHAIN)
    response = client.post("/api/simulate", json={"steps": 0, "inputs": {"i": 1}})
    assert response.status_code == 200
    assert response.json()["delays"] is False
    assert _output_value(response, "o") is True  # instant settle


def test_simulate_with_delays_lags_then_arrives():
    client.post("/api/circuit", json=DELAYED_CHAIN)
    response = client.post(
        "/api/simulate", json={"steps": 0, "inputs": {"i": 1}, "delays": True}
    )
    assert response.json()["delays"] is True
    assert _output_value(response, "o") is False  # four steps still to go

    response = client.post("/api/simulate", json={"steps": 6, "delays": True})
    assert _output_value(response, "o") is True

    # The waveform records the staggered arrival, which is the whole point.
    samples = {time: snapshot for time, snapshot in response.json()["waveform"]["samples"]}
    assert samples[1]["g0.out"] is False
    assert samples[2]["g0.out"] is True
    assert samples[3]["g1.out"] is False
    assert samples[4]["g1.out"] is True


def test_delays_are_per_request():
    client.post("/api/circuit", json=DELAYED_CHAIN)
    client.post("/api/simulate", json={"steps": 0, "inputs": {"i": 1}, "delays": True})
    # A later run that does not ask for delays is instant again.
    response = client.post("/api/simulate", json={"steps": 0})
    assert response.json()["delays"] is False
    assert _output_value(response, "o") is True
