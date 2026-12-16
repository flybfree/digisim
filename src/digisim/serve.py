"""Standalone launcher — what the packaged executable runs.

``uv run uvicorn digisim.server.app:app`` is the right way to run digisim from a
checkout, but a downloaded binary has no interpreter to hand to uvicorn and no
terminal to type it into. This module is the other entry point: pick a
port, start the server in-process, open the user's browser, and print the URL so
it still works over SSH or on a headless box.

The parts are deliberately separable, because starting a server is the one thing
here that is awkward to test:

- :func:`free_port` / :func:`port_in_use` — socket maths, no server involved.
- :func:`wait_for_port` — polling until the listener is actually accepting,
  which is what makes "open the browser" safe (open too early and the browser
  shows a connection error instead of the app).
- :func:`open_browser` — the above plus the actual launch; returns whether it
  worked so the caller can fall back to telling the user the URL.
- :func:`serve` — the wiring, with an ``on_ready`` seam the smoke test uses to
  stop a server it started in-process.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import socket
import sys
import threading
import time
import traceback
import urllib.request
import webbrowser
from typing import Callable

from digisim import __version__
from digisim.paths import EXAMPLES_ENV, examples_dir, is_frozen

DEFAULT_HOST = "127.0.0.1"
#: The port to prefer, the same on every launch. The browser keys the autosaved
#: circuit by address, so a new port each time would look like lost work.
DEFAULT_PORT = 8737
#: How long to wait for the server to start listening before giving up on the
#: browser. Generous: a ``--onefile`` binary unpacks itself on first launch.
READY_TIMEOUT = 15.0


def _family(host: str) -> socket.AddressFamily:
    return socket.AF_INET6 if ":" in host else socket.AF_INET


def _listening_socket(host: str, port: int) -> socket.socket:
    """A bound, listening socket — the probe used to claim or test a port."""
    sock = socket.socket(_family(host), socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((host, port))
    sock.listen(1)
    return sock


def _emit(message: str, *, err: bool = False) -> None:
    """Print, tolerating the absent stdout of a windowed binary.

    A PyInstaller ``console=False`` build on Windows has no console, and
    ``sys.stdout`` can be ``None`` there — which would make printing the startup
    banner kill the server on launch. Nothing about digisim is worth a crash, and
    the browser is where the user is looking anyway.
    """
    stream = sys.stderr if err else sys.stdout
    if stream is None:
        return
    try:
        print(message, file=stream, flush=True)
    except (OSError, ValueError):  # console closed, pipe gone
        pass


def _ensure_streams() -> None:
    """Point missing stdout/stderr at the null device.

    :func:`_emit` covers our own printing, but not libraries: uvicorn's log
    setup calls ``sys.stdout.isatty()``, so in a windowed binary it dies with
    "Unable to configure formatter 'default'" before the server starts.
    """
    for name in ("stdout", "stderr"):
        if getattr(sys, name) is None:
            # Left open on purpose: it lives as long as the process does.
            setattr(sys, name, open(os.devnull, "w", encoding="utf-8"))


def free_port(host: str = DEFAULT_HOST) -> int:
    """Ask the OS for an unused port by binding to 0 and reading it back.

    There is a theoretical race between closing the probe socket and uvicorn
    binding the same port; it is not worth a lock, and if it ever happens the
    user just runs the binary again.
    """
    with _listening_socket(host, 0) as sock:
        return int(sock.getsockname()[1])


def port_in_use(host: str, port: int) -> bool:
    """True when something is already accepting on ``host``:``port``."""
    with contextlib.closing(socket.socket(_family(host), socket.SOCK_STREAM)) as probe:
        probe.settimeout(0.25)
        return probe.connect_ex((host, port)) == 0


def port_available(host: str, port: int) -> bool:
    """True when ``port`` is neither being served nor refused by the OS."""
    if port_in_use(host, port):
        return False
    try:
        with _listening_socket(host, port):
            return True
    except OSError:  # reserved by the system (Windows does this to ranges)
        return False


def running_version(url: str) -> str | None:
    """Version of the digisim launcher answering at ``url``, if one is."""
    # No proxy: this is our own machine, whatever HTTP_PROXY says.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(f"{url}api/info", timeout=2.0) as response:
            info = json.load(response)
        return info["version"] if info["can_quit"] else None
    except Exception:  # noqa: BLE001 - whatever holds the port is not digisim
        return None


def url_for(host: str, port: int) -> str:
    """The address to hand the user, bracketing IPv6 literals as required."""
    return f"http://{f'[{host}]' if ':' in host else host}:{port}/"


def wait_for_port(host: str, port: int, timeout: float = READY_TIMEOUT) -> bool:
    """Poll until the port accepts a connection, or ``timeout`` seconds pass."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if port_in_use(host, port):
            return True
        time.sleep(0.05)
    return False


def open_browser(
    url: str, host: str = DEFAULT_HOST, port: int = 0, timeout: float = READY_TIMEOUT
) -> bool:
    """Open ``url`` in the default browser once the server is listening.

    Returns whether the browser was handed the URL. Failing is normal — a
    headless machine has no browser — so callers downgrade to printing the URL
    rather than treating it as an error.
    """
    if not wait_for_port(host, port, timeout):
        return False
    try:
        return bool(webbrowser.open(url))
    except Exception:  # noqa: BLE001 - no browser, no DISPLAY, no xdg-open
        return False


def add_arguments(parser: argparse.ArgumentParser) -> None:
    """Add the serve options to ``parser``.

    Shared by :func:`parse_args` (the executable's own parser) and ``digisim
    serve``, so the two entry points cannot drift apart on a flag.
    """
    parser.add_argument("--host", default=DEFAULT_HOST, help="interface to bind (default 127.0.0.1)")
    parser.add_argument(
        "--port",
        type=int,
        default=None,
        help=f"port to serve on (default: {DEFAULT_PORT} if free; 0 for any free port)",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="serve without opening a browser (for headless use, SSH and CI)",
    )
    parser.add_argument(
        "--print-url",
        action="store_true",
        help="print only the URL, nothing else — for scripts and smoke tests",
    )
    parser.add_argument(
        "-v", "--verbose", action="store_true", help="show uvicorn's request logging"
    )
    parser.add_argument(
        "--examples",
        default=None,
        metavar="DIR",
        help=f"use circuits from DIR instead of the bundled examples (sets {EXAMPLES_ENV})",
    )
    # Here rather than in parse_args so `digisim serve --version` and the
    # executable's own `digisim --version` behave the same.
    parser.add_argument("--version", action="version", version=f"digisim {__version__}")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="digisim serve",
        description="Run the digisim web UI on this machine and open it.",
    )
    add_arguments(parser)
    return parser.parse_args(argv)


def banner(url: str, *, examples_hint: str) -> str:
    """The few lines a person reads before their browser opens."""
    return (
        f"digisim {__version__} — {url}\n"
        f"  examples: {examples_hint}\n"
        "  press Ctrl+C, or Quit in the app, to stop"
    )


def serve(
    args: argparse.Namespace | list[str] | None = None,
    *,
    on_ready: Callable[[object], None] | None = None,
) -> int:
    """Start the server. Blocks until interrupted; returns a process exit code.

    ``args`` is either an argv list (parsed here) or an already-parsed namespace
    handed over by ``digisim serve``, which parses with its own subparser.
    """
    if not isinstance(args, argparse.Namespace):
        args = parse_args(args)
    if args.examples:
        # Read per request, so this also works for code imported earlier.
        os.environ[EXAMPLES_ENV] = str(args.examples)

    host, port = args.host, args.port
    if port is None and host == DEFAULT_HOST:
        port = DEFAULT_PORT
        if not port_available(host, port):
            url = url_for(host, port)
            # Launched again while still running (the tab was closed without
            # Quit): go back to that copy, which has the autosaved circuit.
            # Not when flags ask for something that copy would not do.
            if not (args.no_browser or args.examples) and running_version(url) == __version__:
                _emit(url if args.print_url else f"digisim is already running — {url}")
                _open_when_ready(url, host, port)
                return 0
            _emit(
                f"digisim: port {port} is busy; using another, so the browser "
                "will not restore your autosaved circuit",
                err=True,
            )
            port = 0
    elif port and port_in_use(host, port):
        _emit(f"digisim: port {port} is already in use on {host}; try --port 0", err=True)
        return 2
    port = port or free_port(host)

    url = url_for(host, port)
    if args.print_url:
        _emit(url)
    else:
        found = examples_dir()
        _emit(
            banner(
                url,
                examples_hint=str(found) if found else "none found (the Examples menu stays empty)",
            )
        )

    if not args.no_browser:
        thread = threading.Thread(
            target=_open_when_ready, args=(url, host, port), daemon=True
        )
        thread.start()

    # Imported here rather than at module scope: it keeps `--help` and the unit
    # tests out of uvicorn's import graph, and in a frozen bundle it is the
    # dynamic-import machinery that needs to be present, not this module.
    import uvicorn

    from digisim.server.app import app

    _ensure_streams()
    config = uvicorn.Config(app, host=host, port=port, log_level="info" if args.verbose else "warning")
    server = uvicorn.Server(config)
    # What the UI's Quit button calls. The Windows binary has no window to
    # close, so without it the process outlives the browser tab unseen.
    app.state.quit = lambda: setattr(server, "should_exit", True)
    if on_ready is not None:
        on_ready(server)
    try:
        server.run()
    except KeyboardInterrupt:
        pass
    finally:
        app.state.quit = None
    return 0


def _open_when_ready(url: str, host: str, port: int) -> None:
    """Thread body: open the browser, and say something if we could not."""
    if open_browser(url, host, port):
        return
    if is_frozen():
        # A windowed binary has no console, so a failed launch would otherwise
        # be completely silent: the user double-clicks and nothing happens.
        _notify_no_browser(url)
    _emit(f"digisim: could not open a browser — open {url} yourself")


def _notify_no_browser(url: str) -> None:
    """Best-effort desktop popup, used only when there is no console to print to."""
    if sys.platform != "win32":
        return
    try:  # pragma: no cover - Windows only
        import ctypes

        ctypes.windll.user32.MessageBoxW(
            None,
            f"digisim is running but no browser could be opened.\n\n{url}",
            "digisim",
            0x40,
        )
    except Exception:  # noqa: BLE001 - a popup is not worth crashing over
        pass


def main(argv: list[str] | None = None) -> int:
    """Entry point for the executable and ``python -m digisim serve``."""
    try:
        return serve(argv)
    except KeyboardInterrupt:  # pragma: no cover - Ctrl+C in a terminal
        return 130
    except Exception as exc:  # noqa: BLE001 - last resort for a windowed binary
        _emit(f"digisim: {exc}", err=True)
        if sys.stderr is not None:
            traceback.print_exc()
        if is_frozen() and sys.platform == "win32":  # pragma: no cover - Windows only
            _notify_error(exc)
        return 1


def _notify_error(exc: BaseException) -> None:  # pragma: no cover - Windows only
    import ctypes

    with contextlib.suppress(Exception):
        ctypes.windll.user32.MessageBoxW(
            None, f"digisim could not start:\n\n{exc}", "digisim", 0x10
        )


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
