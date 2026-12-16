"""End-to-end check of a built executable — run locally and in CI.

    uv run python scripts/smoke.py dist/digisim

Starts the binary the way a user would and asks the questions that actually
matter for a frozen build: does the page come back, did the *ES module graph*
come back with it, are the examples bundled, and does the simulator still
simulate. That last one is not rhetorical — the usual way to "verify" a packaged
app is to check that it started and served something, which a binary missing
``examples/`` or its JavaScript passes perfectly well.

The port is chosen here and passed in, rather than read from the binary's
stdout, because the Windows build is windowed: it has no console to print to.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from digisim import __version__  # noqa: E402
from digisim.serve import free_port  # noqa: E402

#: Static assets fetched by the browser, not by Python. Each one is in the bundle
#: only because digisim.spec says so, so each is worth a request.
ASSETS = (
    "index.html",
    "styles.css",
    "app.js",
    "editor.js",
    "waves.js",
    "session.js",
    "layout.js",
    "hierarchy.js",
    "bits.js",
    "segments.js",
)
#: The examples the Examples menu is useless without.
EXPECTED_EXAMPLES = ("half_adder", "alu_4bit", "ripple_counter", "ripple_adder_4bit")
STARTUP_TIMEOUT = 90.0  # a --onefile binary unpacks itself on first launch


class SmokeError(RuntimeError):
    pass


def _get(url: str, timeout: float = 15.0) -> tuple[int, bytes]:
    with urllib.request.urlopen(url, timeout=timeout) as response:
        return response.status, response.read()


def _post_json(url: str, payload: object, timeout: float = 30.0) -> tuple[int, dict]:
    request = urllib.request.Request(
        url,
        data=json.dumps(payload).encode(),
        headers={"content-type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.status, json.loads(response.read())


def _wait_until_serving(url: str, process: subprocess.Popen, deadline: float) -> dict:
    """Poll ``/api/info`` until it answers, or fail with the process's output."""
    last: object = "no response yet"
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise SmokeError(f"the executable exited with {process.returncode} before serving")
        try:
            status, body = _get(f"{url}api/info", timeout=5.0)
            if status == 200:
                return json.loads(body)
            last = f"HTTP {status}"
        except (urllib.error.URLError, OSError, TimeoutError) as exc:
            last = repr(exc)
        time.sleep(0.5)
    raise SmokeError(f"never started serving ({last})")


def check(target: Path, *, expect_frozen: bool) -> list[str]:
    """Run the checks; returns the list of things that passed.

    Raises :class:`SmokeError` on the first failure, which the caller turns into
    a non-zero exit code.

    The binary is started from an empty temporary directory rather than the repo.
    That matters: :func:`digisim.paths.examples_dir` deliberately falls back to a
    checkout's ``examples/``, so run from the source tree a binary that bundles
    *nothing* still reports the checkout's examples and passes every check below.
    """
    notes: list[str] = []
    port = free_port()
    url = f"http://127.0.0.1:{port}/"
    workspace = Path(tempfile.mkdtemp(prefix="digisim-smoke-"))
    try:
        process = subprocess.Popen(
            [str(target), "--no-browser", "--port", str(port)],
            cwd=str(workspace),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
    except OSError as exc:
        # The child runs from a scratch directory, so a relative target would
        # not resolve there; this is the honest error rather than a traceback.
        shutil.rmtree(workspace, ignore_errors=True)
        raise SmokeError(f"cannot start {target}: {exc}") from exc
    try:
        info = _wait_until_serving(url, process, time.monotonic() + STARTUP_TIMEOUT)
        notes.append(f"serving on {url} (digisim {info.get('version')})")

        if expect_frozen and not info.get("frozen"):
            raise SmokeError(f"{target} does not report itself as frozen — is this really the built binary?")
        if info.get("version") != __version__:
            raise SmokeError(f"binary reports version {info.get('version')!r}, source says {__version__!r}")
        if not info.get("static_ok"):
            raise SmokeError(f"static files missing from the bundle: {info.get('static_dir')}")
        if not info.get("examples_dir"):
            raise SmokeError("no examples directory reached — digisim.spec is not bundling examples/")
        if expect_frozen:
            # Nothing may come from the source tree, or the test is measuring
            # the checkout and not the artifact.
            for key in ("static_dir", "examples_dir"):
                reached = Path(str(info.get(key)))
                if reached.is_relative_to(ROOT):
                    raise SmokeError(f"{key} points at the source tree ({reached}), not the bundle")
            notes.append("served entirely from the bundle, nothing from the source tree")

        for asset in ASSETS:
            status, body = _get(f"{url}{asset}")
            if status != 200 or not body:
                raise SmokeError(f"GET /{asset} -> {status}, {len(body)} bytes")
        notes.append(f"all {len(ASSETS)} UI assets fetched (styles, modules)")

        page = _get(f"{url}")[1].decode()
        if "id=\"canvas\"" not in page:
            raise SmokeError("index.html came back but has no canvas — served the wrong file?")

        status, body = _get(f"{url}api/examples")
        listed = {example["name"] for example in json.loads(body)}
        missing = [name for name in EXPECTED_EXAMPLES if name not in listed]
        if missing:
            raise SmokeError(f"examples missing from the bundle: {', '.join(missing)}")
        if info.get("examples") != len(listed):
            raise SmokeError(f"/api/info counts {info.get('examples')} examples, /api/examples lists {len(listed)}")
        notes.append(f"{len(listed)} bundled examples listed, including {', '.join(EXPECTED_EXAMPLES)}")

        # Actually simulate, inside the binary: a bundle can serve a perfect UI
        # and fail the moment an import the analysis missed is needed.
        payload = json.loads(_get(f"{url}api/examples/half_adder")[1])
        _post_json(f"{url}api/circuit", payload)
        status, state = _post_json(f"{url}api/simulate", {"steps": 0, "inputs": {"a": 1, "b": 1}})
        values = {item["id"]: item["value"] for item in state["outputs"]}
        # 1-bit outputs serialise as JSON true/false, so compare as booleans
        # rather than assuming an int that would then need bool() anyway.
        if status != 200 or bool(values.get("sum")) is not False or bool(values.get("carry")) is not True:
            raise SmokeError(f"1+1 through the binary gave {values}, expected sum=0 carry=1")
        notes.append(f"1 + 1 = 0 carry 1 through the binary's engine ({len(state['signals'])} signals)")

        status, state = _post_json(f"{url}api/simulate", {"steps": 0, "inputs": {"a": 1, "b": 0}})
        values = {item["id"]: item["value"] for item in state["outputs"]}
        if bool(values.get("sum")) is not True or bool(values.get("carry")) is not False:
            raise SmokeError(f"1+0 through the binary gave {values}, expected sum=1 carry=0")
        notes.append("and 1 + 0 = 1 carry 0")
    finally:
        _stop(process)
        shutil.rmtree(workspace, ignore_errors=True)

    return notes


def _stop(process: subprocess.Popen) -> None:
    """Stop the executable and anything it started.

    A ``--onefile`` binary is two processes: a bootloader, which is what
    ``Popen`` holds, and the server it spawns. On Windows ``terminate()`` ends
    only the first and leaves the server running, so the whole tree is killed.
    Elsewhere the bootloader passes the signal on.
    """
    if process.poll() is not None:
        return
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(process.pid)], capture_output=True)
    else:
        process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:  # pragma: no cover - hung child
        process.kill()
        process.wait(timeout=5)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Smoke test a built digisim executable.")
    parser.add_argument("target", nargs="?", default=str(ROOT / "dist" / ("digisim.exe" if sys.platform == "win32" else "digisim")), help="path to the built executable")
    parser.add_argument(
        "--allow-unfrozen",
        action="store_true",
        help="do not require /api/info to report a frozen build (for checking `python -m digisim serve`)",
    )
    args = parser.parse_args(argv)

    target = Path(args.target).expanduser()
    if not target.is_file():
        print(f"smoke: no executable at {target} (build it with scripts/build.py)", file=sys.stderr)
        return 2
    # Absolute before it is handed to a child started in a scratch directory.
    target = target.resolve()

    try:
        for note in check(target, expect_frozen=not args.allow_unfrozen):
            print(f"  ok  {note}")
    except SmokeError as exc:
        print(f"SMOKE FAIL: {exc}", file=sys.stderr)
        return 1
    print(f"smoke: {target.name} passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
