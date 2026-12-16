"""Where digisim finds the files it ships with — in a checkout or a frozen binary.

Path maths written against a checkout break silently when the code is packaged.
A PyInstaller ``--onefile`` binary has no source tree: the interpreter, the
package and every data file are unpacked into a temporary directory named by
``sys._MEIPASS``, and ``__file__`` points inside that. So
``Path(__file__).resolve().parents[3] / "examples"`` — which is exactly how a dev
checkout finds its examples — resolves to a directory that does not exist, and
the classic frozen-build failure follows: the binary starts, serves an empty
page, and looks healthy while doing it.

Every bundled path therefore asks this module, which knows both worlds.

The other half of the contract lives in ``packaging/digisim.spec``, which decides
*where in the bundle* those files are placed. The two must agree, and
``tests/test_package.py`` checks the spec against this module so a rename on one
side fails the suite instead of shipping a broken download.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

#: Set this to point digisim at your own examples directory instead of the
#: bundled one. Read on every request, so it can be changed at runtime.
EXAMPLES_ENV = "DIGISIM_EXAMPLES"

#: How far to walk up from the package looking for a checkout's ``examples/``.
_MAX_WALK_UP = 4


def is_frozen() -> bool:
    """True when running from a PyInstaller bundle rather than source."""
    return bool(getattr(sys, "frozen", False))


def bundle_root() -> Path:
    """Directory the bundler unpacked data files into.

    ``--onefile`` extracts to ``sys._MEIPASS`` for the life of the process;
    ``--onedir`` puts them next to the executable. Outside a bundle this is just
    the ``digisim`` package directory, so callers get a sane answer either way.
    """
    if not is_frozen():
        return Path(__file__).resolve().parent
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        return Path(meipass)
    return Path(sys.executable).resolve().parent


def static_dir() -> Path:
    """The web UI: ``index.html``, ``styles.css`` and the ES modules.

    Inside a bundle the files sit at ``<bundle>/digisim/server/static`` because
    that is the target ``packaging/digisim.spec`` copies them to.
    """
    if is_frozen():
        return bundle_root() / "digisim" / "server" / "static"
    return Path(__file__).resolve().parent / "server" / "static"


def examples_candidates() -> list[Path]:
    """Directories that might hold the example circuits, best guess first.

    Order matters: an explicit override wins, then the bundled copy (so a
    downloaded binary never reaches outside itself), then a dev checkout's
    ``examples/`` next to the repository, then an in-package copy for wheels
    that choose to ship them.
    """
    override = os.environ.get(EXAMPLES_ENV)
    if override:
        return [Path(override).expanduser()]

    package = Path(__file__).resolve().parent
    candidates: list[Path] = []
    if is_frozen():
        candidates.append(bundle_root() / "examples")
    for parent in list(package.parents)[:_MAX_WALK_UP]:
        candidates.append(parent / "examples")
    candidates.append(package / "examples")
    return candidates


def examples_dir() -> Path | None:
    """The examples directory, or ``None`` when there is genuinely none.

    A directory only counts if it holds at least one ``.json`` circuit: walking
    up the filesystem would otherwise be happy to adopt some unrelated
    ``~/examples`` and make the Examples menu show nonsense.

    ``None`` is a supported state, not an error — the UI simply has no examples.
    """
    for candidate in examples_candidates():
        try:
            if candidate.is_dir() and any(candidate.glob("*.json")):
                return candidate
        except OSError:
            continue  # unreadable directory: treat as absent, keep looking
    return None
