# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for the digisim standalone executable.

``uv run python scripts/build.py`` runs this for you; you rarely need to invoke
PyInstaller directly.

Two decisions here are load-bearing:

* **Where data files land.** The web UI and the example circuits are not Python,
  so nothing in the import graph lets PyInstaller discover them — they have to be
  named, and named at exactly the paths ``digisim/paths.py`` looks for. That
  agreement is the whole difference between a binary that works and one that
  starts cheerfully and serves an empty page, so ``tests/test_package.py`` reads
  this file and asserts the two sides match rather than trusting a comment.
* **uvicorn is collected whole.** uvicorn picks its loop, HTTP protocol and
  lifespan implementations *by string* at runtime and imports them with
  ``importlib``, so static analysis never sees them and a naive build dies on the
  first request with an ``ImportError`` naming nothing useful. ``collect_all``
  is what makes that class of failure impossible.

PyInstaller cannot cross-compile, so the Windows binary has to be built on
Windows. ``.github/workflows/release.yml`` runs this file on both platforms and
attaches the results to a release.
"""

import os
import sys
from pathlib import Path

from PyInstaller.utils.hooks import collect_all

# SPECPATH is provided by PyInstaller and is the directory holding this file.
ROOT = Path(SPECPATH).resolve()

#: ``(source, destination inside the bundle)``. Keep in step with
#: ``digisim/paths.py`` — ``tests/test_package.py`` enforces it.
DATA = [
    (ROOT / "src" / "digisim" / "server" / "static", "digisim/server/static"),
    (ROOT / "examples", "examples"),
]

for _source, _target in DATA:
    if not _source.is_dir():
        raise SystemExit(f"digisim.spec: data directory not found: {_source}")

datas = [(str(source), str(target)) for source, target in DATA]
binaries: list = []
hiddenimports: list = []

# Dynamically imported, so it must be declared. See the module docstring.
for _package in ("uvicorn",):
    _datas, _bins, _hidden = collect_all(_package)
    datas += _datas
    binaries += _bins
    hiddenimports += _hidden

# Not reachable from the app and pure weight.
EXCLUDES = ["pytest", "tkinter", "PyQt5", "PySide6", "matplotlib", "numpy", "setuptools"]

#: ``scripts/build.py --dir`` flips this to build a one-directory bundle, which
#: starts faster and can be inspected while debugging a packaging problem.
ONEFILE = os.environ.get("DIGISIM_BUILD_ONEFILE", "1") == "1"

#: A windowed binary has no console, so the URL and any error would be lost —
#: except on Windows, where the console window is exactly the thing people do not
#: want from a double-clicked app. ``digisim.serve`` compensates there by opening
#: the browser itself and popping a message box when it cannot.
CONSOLE = sys.platform != "win32"

a = Analysis(
    [str(ROOT / "scripts" / "entry.py")],
    pathex=[str(ROOT / "src")],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    runtime_hooks=[],
    excludes=EXCLUDES,
    noarchive=False,
)

pyz = PYZ(a.pure)

if ONEFILE:
    exe = EXE(
        pyz,
        a.scripts,
        a.binaries,
        a.datas,
        [],
        name="digisim",
        debug=False,
        strip=False,
        upx=False,
        console=CONSOLE,
        icon=None,
    )
else:
    exe = EXE(
        pyz,
        a.scripts,
        [],
        exclude_binaries=True,
        name="digisim",
        debug=False,
        strip=False,
        upx=False,
        console=CONSOLE,
        icon=None,
    )
    coll = COLLECT(exe, a.binaries, a.datas, strip=False, upx=False, name="digisim")
