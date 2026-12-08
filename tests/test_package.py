"""Tests for the standalone build: path resolution, the launcher, and the
contract between ``digisim.spec`` and ``digisim.paths``.

PyInstaller is not run here — a build takes ~20s and only works on the platform
it runs on. What these tests cover is the part that breaks a frozen build
*silently*: where bundled files are found. ``scripts/smoke.py`` covers the
artifact itself, and CI runs it on both platforms.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

import pytest

from digisim import paths
from digisim import serve as serve_module
from digisim import __version__

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(autouse=True)
def _clean_examples_env(monkeypatch):
    """Keep a developer's own DIGISIM_EXAMPLES from steering these tests."""
    monkeypatch.delenv(paths.EXAMPLES_ENV, raising=False)


# --------------------------------------------------------------------------- #
# paths.py — the frozen/dev split
# --------------------------------------------------------------------------- #


def test_static_dir_in_a_checkout():
    assert (paths.static_dir() / "index.html").is_file()


def test_examples_dir_finds_the_repo_examples():
    assert paths.examples_dir() == ROOT / "examples"
    assert len(list(paths.examples_dir().glob("*.json"))) == 13


def test_not_frozen_during_tests():
    assert paths.is_frozen() is False


def test_frozen_paths_resolve_inside_the_bundle(tmp_path, monkeypatch):
    """With ``sys._MEIPASS`` set, nothing may escape the unpack directory.

    This is the simulation of a ``--onefile`` run: if these assertions ever
    resolve through to the source tree, a packaged build would be serving the
    developer's checkout and nobody would notice until a user did.
    """
    bundle = tmp_path / "_MEI000001"
    (bundle / "digisim" / "server" / "static").mkdir(parents=True)
    (bundle / "digisim" / "server" / "static" / "index.html").write_text("<html>bundle</html>")
    (bundle / "examples").mkdir(parents=True)
    (bundle / "examples" / "bundled_only.json").write_text('{"components": [], "wires": []}')

    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "_MEIPASS", str(bundle), raising=False)

    assert paths.is_frozen() is True
    assert paths.bundle_root() == bundle
    assert paths.static_dir() == bundle / "digisim" / "server" / "static"
    assert paths.examples_dir() == bundle / "examples"


def test_frozen_without_meipass_falls_back_to_the_executable(tmp_path, monkeypatch):
    """``--onedir`` has no ``_MEIPASS``; the bundle sits next to the binary."""
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.delattr(sys, "_MEIPASS", raising=False)
    monkeypatch.setattr(sys, "executable", str(tmp_path / "digisim"))

    assert paths.bundle_root() == tmp_path
    assert paths.static_dir() == tmp_path / "digisim" / "server" / "static"


def test_env_override_wins(tmp_path, monkeypatch):
    library = tmp_path / "my-circuits"
    library.mkdir()
    (library / "mine.json").write_text('{"components": [], "wires": []}')
    monkeypatch.setenv(paths.EXAMPLES_ENV, str(library))

    assert paths.examples_dir() == library


def test_env_override_must_hold_a_circuit(tmp_path, monkeypatch):
    """An override pointing at an empty directory means *no* examples.

    Silently falling back to the bundled set would be the confusing answer: the
    user asked for their own library and should see nothing rather than the
    wrong thirteen.
    """
    empty = tmp_path / "not-a-library"
    empty.mkdir()
    (empty / "notes.txt").write_text("not a circuit")
    monkeypatch.setenv(paths.EXAMPLES_ENV, str(empty))

    assert paths.examples_dir() is None


def test_bundled_examples_beat_a_checkout(tmp_path, monkeypatch):
    """Frozen: the bundle is consulted first and wins, so a stale tree is ignored."""
    bundle = tmp_path / "bundle"
    (bundle / "examples").mkdir(parents=True)
    (bundle / "examples" / "bundled.json").write_text("{}")
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "_MEIPASS", str(bundle), raising=False)

    candidates = paths.examples_candidates()
    assert candidates[0] == bundle / "examples"
    assert paths.examples_dir() == bundle / "examples"


# --------------------------------------------------------------------------- #
# the digisim.spec <-> digisim.paths contract
# --------------------------------------------------------------------------- #


@pytest.fixture(scope="module")
def spec_text():
    return (ROOT / "digisim.spec").read_text()


def _frozen_target(relative: Path) -> str:
    """A forward-slash destination string as a spec would write it."""
    return relative.as_posix()


def test_spec_bundles_static_where_paths_looks(spec_text, monkeypatch):
    bundle = Path("/bundle")
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "_MEIPASS", str(bundle), raising=False)
    target = _frozen_target(paths.static_dir().relative_to(bundle))

    assert target == "digisim/server/static"
    assert f'"{target}"' in spec_text, (
        f"digisim.spec never copies data to {target!r}, so the frozen UI would 404"
    )


def test_spec_bundles_examples_where_paths_looks(spec_text, monkeypatch):
    bundle = Path("/bundle")
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "_MEIPASS", str(bundle), raising=False)
    monkeypatch.delenv(paths.EXAMPLES_ENV, raising=False)
    # candidates[0], not examples_dir(): the latter insists the directory exists
    # and would silently report the checkout's examples instead of the fictional
    # /bundle/examples we are describing here.
    target = _frozen_target(paths.examples_candidates()[0].relative_to(bundle))

    assert target == "examples"
    assert f'"{target}"' in spec_text


def test_spec_data_sources_exist(spec_text):
    """A renamed directory must fail here, not halfway through a user's download."""
    assert "src" in spec_text and "digisim" in spec_text
    assert (ROOT / "src" / "digisim" / "server" / "static" / "index.html").is_file()
    assert (ROOT / "examples").is_dir()


def test_spec_collects_uvicorn_whole(spec_text):
    """uvicorn imports its loop/protocol by string; without collect_all the
    frozen server fails on the first request with a useless ImportError."""
    assert "collect_all" in spec_text
    assert '"uvicorn"' in spec_text


def test_entry_point_is_the_shared_serve_main(spec_text):
    assert "scripts" in spec_text and "entry.py" in spec_text
    entry = (ROOT / "scripts" / "entry.py").read_text()
    assert "from digisim.serve import main" in entry


def _load_smoke():
    """``scripts/smoke.py`` is a script, not an installed module."""
    import importlib.util

    path = ROOT / "scripts" / "smoke.py"
    spec = importlib.util.spec_from_file_location("digisim_smoke", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_smoke_fetches_every_ui_asset():
    """Every file the UI loads has to be on smoke.py's list.

    The spec copies the whole ``static`` directory, so a new module ships whether
    or not anyone remembers it — and a bundle that lost one would still pass
    smoke, because smoke only proves the files it thinks about. That is the
    exact question this repository asks of a bad download ("did it lose its
    JavaScript?"), so the list cannot be allowed to drift behind the directory:
    ``hierarchy.js`` shipped for a release unlisted, and the packaged editor
    would have died on a failed module import with a green build.
    """
    static = ROOT / "src" / "digisim" / "server" / "static"
    on_disk = sorted(p.name for p in static.iterdir() if p.suffix in {".js", ".css", ".html"})
    assert sorted(_load_smoke().ASSETS) == on_disk


@pytest.mark.skipif(sys.platform != "win32", reason="only Windows orphans the child")
def test_smoke_stop_takes_the_whole_process_tree():
    """A one-file binary's server is a child of the process smoke.py started."""
    # The grandchild inherits the pipe, so it only closes once both are gone.
    parent = (
        "import subprocess, sys, time\n"
        "subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])\n"
        "print('started', flush=True)\n"
        "time.sleep(30)\n"
    )
    process = subprocess.Popen([sys.executable, "-c", parent], stdout=subprocess.PIPE)
    assert process.stdout.readline().strip() == b"started"

    _load_smoke()._stop(process)

    process.communicate(timeout=10)


def test_smoke_requires_the_hierarchy_example():
    """The example that proves subcircuits survive the bundling."""
    assert "ripple_adder_4bit" in _load_smoke().EXPECTED_EXAMPLES


# --------------------------------------------------------------------------- #
# serve.py — the launcher
# --------------------------------------------------------------------------- #


def test_free_port_gives_a_port_that_can_be_bound():
    port = serve_module.free_port()
    assert 1 <= port <= 65535
    with serve_module._listening_socket("127.0.0.1", port):  # must not raise
        assert serve_module.port_in_use("127.0.0.1", port) is True


def test_port_in_use_tracks_the_listener():
    sock = serve_module._listening_socket("127.0.0.1", 0)
    port = sock.getsockname()[1]
    try:
        assert serve_module.port_in_use("127.0.0.1", port) is True
    finally:
        sock.close()
    deadline = time.monotonic() + 2.0
    while serve_module.port_in_use("127.0.0.1", port) and time.monotonic() < deadline:
        time.sleep(0.05)
    assert serve_module.port_in_use("127.0.0.1", port) is False


def test_url_for_brackets_ipv6_literals():
    assert serve_module.url_for("127.0.0.1", 8080) == "http://127.0.0.1:8080/"
    assert serve_module.url_for("::1", 8080) == "http://[::1]:8080/"


def test_wait_for_port_is_true_once_listening():
    sock = serve_module._listening_socket("127.0.0.1", 0)
    port = sock.getsockname()[1]
    try:
        assert serve_module.wait_for_port("127.0.0.1", port, timeout=2.0) is True
    finally:
        sock.close()


def test_wait_for_port_gives_up_on_a_closed_port():
    port = serve_module.free_port()
    started = time.monotonic()
    assert serve_module.wait_for_port("127.0.0.1", port, timeout=0.3) is False
    assert time.monotonic() - started < 3.0  # it must not hang


def test_open_browser_waits_for_the_listener_then_opens(monkeypatch):
    """Opening too early is the bug: the browser would show a connection error."""
    opened: list[str] = []
    monkeypatch.setattr(serve_module.webbrowser, "open", lambda url: opened.append(url) or True)

    port = serve_module.free_port()
    timeline: list[str] = []

    def listen_later():
        time.sleep(0.35)
        timeline.append("listening")
        sock = serve_module._listening_socket("127.0.0.1", port)
        try:
            time.sleep(0.6)
        finally:
            sock.close()

    thread = threading.Thread(target=listen_later)
    thread.start()
    try:
        assert serve_module.open_browser(f"http://127.0.0.1:{port}/", "127.0.0.1", port, timeout=5.0)
    finally:
        thread.join()

    assert opened == [f"http://127.0.0.1:{port}/"]
    assert timeline == ["listening"]  # the socket opened before the browser was called


def test_open_browser_reports_failure_without_a_browser(monkeypatch):
    monkeypatch.setattr(serve_module.webbrowser, "open", lambda url: (_ for _ in ()).throw(RuntimeError("no xdg-open")))
    port = serve_module.free_port()
    assert serve_module.open_browser("http://x/", "127.0.0.1", port, timeout=0.2) is False


def test_open_browser_gives_up_when_nothing_listens(monkeypatch):
    opened: list[str] = []
    monkeypatch.setattr(serve_module.webbrowser, "open", lambda url: opened.append(url) or True)
    port = serve_module.free_port()

    assert serve_module.open_browser("http://x/", "127.0.0.1", port, timeout=0.3) is False
    assert opened == []  # never even tried


def test_parse_args_defaults():
    args = serve_module.parse_args([])
    assert args.host == "127.0.0.1"
    assert args.port is None  # None means "the usual port, if it is free"
    assert args.no_browser is False
    assert args.examples is None


def test_serve_refuses_a_port_already_in_use(capsys):
    sock = serve_module._listening_socket("127.0.0.1", 0)
    port = sock.getsockname()[1]
    try:
        assert serve_module.serve(["--port", str(port), "--no-browser"]) == 2
    finally:
        sock.close()
    assert "already in use" in capsys.readouterr().err


def test_emit_survives_a_windowed_binary(monkeypatch):
    """A ``console=False`` build has ``sys.stdout is None``; printing must not kill it."""
    monkeypatch.setattr(serve_module.sys, "stdout", None)
    monkeypatch.setattr(serve_module.sys, "stderr", None)
    serve_module._emit("hello")  # must not raise
    serve_module._emit("bad", err=True)


def test_serve_starts_a_server_without_any_std_streams(monkeypatch):
    """uvicorn's log setup needs real streams; a double-clicked ``.exe`` has none."""
    monkeypatch.setattr(serve_module.sys, "stdout", None)
    monkeypatch.setattr(serve_module.sys, "stderr", None)

    info, _server = _serve_and_get(["--port", "0", "--no-browser"], "/api/info")

    assert info["version"] == __version__


def test_open_when_ready_is_silent_when_the_browser_opened(monkeypatch, capsys):
    monkeypatch.setattr(serve_module, "open_browser", lambda *a, **k: True)
    serve_module._open_when_ready("http://127.0.0.1:9/", "127.0.0.1", 9)
    assert capsys.readouterr().out == ""


def test_open_when_ready_hands_the_user_the_url_when_it_did_not(monkeypatch, capsys):
    """The fallback that keeps a headless or browser-less machine usable."""
    monkeypatch.setattr(serve_module, "open_browser", lambda *a, **k: False)
    monkeypatch.setattr(serve_module, "is_frozen", lambda: False)

    serve_module._open_when_ready("http://127.0.0.1:4471/", "127.0.0.1", 4471)

    out = capsys.readouterr().out
    assert "http://127.0.0.1:4471/" in out
    assert "could not open a browser" in out


def test_windowed_binary_says_so_in_a_box_not_a_console(monkeypatch):
    """No console means a printed warning is invisible, so use a message box."""
    boxes: list[str] = []
    monkeypatch.setattr(serve_module, "open_browser", lambda *a, **k: False)
    monkeypatch.setattr(serve_module, "is_frozen", lambda: True)
    monkeypatch.setattr(serve_module, "_notify_no_browser", lambda url: boxes.append(url))
    monkeypatch.setattr(serve_module.sys, "platform", "win32")

    serve_module._open_when_ready("http://127.0.0.1:4471/", "127.0.0.1", 4471)

    assert boxes == ["http://127.0.0.1:4471/"]


def test_notify_no_browser_declines_off_windows(monkeypatch):
    """On Linux/macOS there is a console to print to; a popup would be noise.

    ``ctypes`` is made unimportable, so the test only passes if the platform
    guard returns before the Windows API is touched.
    """
    monkeypatch.setattr(serve_module.sys, "platform", "linux")
    monkeypatch.setitem(sys.modules, "ctypes", None)

    serve_module._notify_no_browser("http://127.0.0.1:9/")  # no-op, must not raise


def test_banner_reports_where_examples_came_from():
    text = serve_module.banner("http://127.0.0.1:9/", examples_hint="/tmp/mei/examples")
    assert "digisim" in text and "http://127.0.0.1:9/" in text
    assert "/tmp/mei/examples" in text


def test_cli_serve_presents_the_same_flags_as_the_executable(capsys):
    """One definition of the options (serve.add_arguments) serves both entries."""
    from digisim.cli import main

    for entry in ("exec", "cli"):
        with pytest.raises(SystemExit) as exit_info:
            main(["serve", "--help"]) if entry == "cli" else serve_module.parse_args(["--help"])
        assert exit_info.value.code == 0
        text = capsys.readouterr().out
        for flag in ("--no-browser", "--port", "--print-url", "--examples", "--host"):
            assert flag in text, f"{entry} lost {flag}"


def _serve_and_get(argv: list[str], path: str, *, timeout: float = 20.0) -> tuple[dict, object]:
    """Start the launcher in a thread and return ``(json, server)`` for ``path``.

    ``on_ready`` is the seam that makes this possible without scraping stdout —
    the same object ``scripts/smoke.py`` uses to stop a server it started.
    """
    servers: list[object] = []
    thread = threading.Thread(
        target=lambda: serve_module.serve(argv, on_ready=servers.append), daemon=True
    )
    thread.start()
    deadline = time.monotonic() + timeout
    last: object = "server never started"
    try:
        while time.monotonic() < deadline:
            if servers:
                url = f"http://127.0.0.1:{servers[0].config.port}{path}"
                try:
                    with urllib.request.urlopen(url, timeout=2.0) as response:
                        if response.status == 200:
                            return json.loads(response.read()), servers[0]
                    last = f"HTTP {response.status}"
                except (OSError, urllib.error.URLError) as exc:
                    last = repr(exc)
            time.sleep(0.1)
    finally:
        if servers:
            servers[0].should_exit = True
        thread.join(timeout=15)
    raise AssertionError(f"{path} never answered ({last})")


def test_serve_actually_serves_and_stops_cleanly():
    info, server = _serve_and_get(["--port", "0", "--no-browser"], "/api/info")
    assert info["version"] == __version__
    assert info["static_ok"] is True
    assert info["frozen"] is False
    assert server.should_exit is True  # the thread's server was the one we stopped


def test_quit_request_stops_the_server():
    """The UI's Quit button is the only way to close a windowed binary."""
    servers: list[object] = []
    thread = threading.Thread(
        target=lambda: serve_module.serve(["--port", "0", "--no-browser"], on_ready=servers.append),
        daemon=True,
    )
    thread.start()
    try:
        deadline = time.monotonic() + 20
        while not servers and time.monotonic() < deadline:
            time.sleep(0.05)
        port = servers[0].config.port
        assert serve_module.wait_for_port("127.0.0.1", port)
        url = f"http://127.0.0.1:{port}/api/quit"

        # Without the header, as another web page would send it: refused.
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(urllib.request.Request(url, method="POST"), timeout=5)
        assert refused.value.code == 403

        request = urllib.request.Request(url, method="POST", headers={"X-Digisim": "quit"})
        with urllib.request.urlopen(request, timeout=5) as response:
            assert response.status == 200
        thread.join(timeout=15)
        assert not thread.is_alive()
    finally:
        if servers:
            servers[0].should_exit = True


def _run_launcher(argv, monkeypatch):
    """Run ``serve`` just far enough to see which port it settled on."""
    import uvicorn

    ports: list[int] = []
    monkeypatch.setattr(uvicorn.Server, "run", lambda self: ports.append(self.config.port))
    monkeypatch.setattr(serve_module, "_open_when_ready", lambda *args: None)
    assert serve_module.serve(argv) == 0
    return ports


def test_every_launch_uses_the_same_port(monkeypatch):
    """The browser keys the autosaved circuit by address, port included."""
    usual = serve_module.free_port()
    monkeypatch.setattr(serve_module, "DEFAULT_PORT", usual)
    assert _run_launcher([], monkeypatch) == [usual]
    assert _run_launcher([], monkeypatch) == [usual]


def test_a_busy_usual_port_falls_back_to_another(monkeypatch, capsys):
    with serve_module._listening_socket("127.0.0.1", 0) as holder:
        busy = holder.getsockname()[1]
        monkeypatch.setattr(serve_module, "DEFAULT_PORT", busy)
        monkeypatch.setattr(serve_module, "running_version", lambda url: None)
        [port] = _run_launcher([], monkeypatch)
    assert port != busy
    assert "will not restore" in capsys.readouterr().err


def test_launching_again_returns_to_the_running_copy(monkeypatch):
    with serve_module._listening_socket("127.0.0.1", 0) as holder:
        monkeypatch.setattr(serve_module, "DEFAULT_PORT", holder.getsockname()[1])
        monkeypatch.setattr(serve_module, "running_version", lambda url: __version__)
        assert _run_launcher([], monkeypatch) == []  # no second server
        # --no-browser asks for a server of its own.
        assert len(_run_launcher(["--no-browser"], monkeypatch)) == 1


def test_serve_examples_flag_overrides_the_bundled_circuits(tmp_path, monkeypatch):
    """``--examples DIR`` reaches the API, replacing the bundled thirteen.

    The mechanism is the environment, published by :func:`serve` and read per
    request; the autouse fixture restores whatever the developer had.
    """
    library = tmp_path / "library"
    library.mkdir()
    (library / "custom.json").write_text('{"components": [], "wires": []}')
    monkeypatch.delenv(paths.EXAMPLES_ENV, raising=False)

    examples, _ = _serve_and_get(
        ["--port", "0", "--no-browser", "--examples", str(library)], "/api/examples"
    )
    assert [item["name"] for item in examples] == ["custom"]
    assert os.environ[paths.EXAMPLES_ENV] == str(library)
