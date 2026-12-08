"""Build the standalone digisim executable.

    uv run python scripts/build.py            # one-file binary in dist/
    uv run python scripts/build.py --dir      # one-directory bundle
    uv run python scripts/build.py --smoke    # build, then run scripts/smoke.py on it

``--dir`` produces a folder instead of a single file: it starts faster (nothing
to unpack) and its contents are inspectable, which is what you want while
debugging a missing data file. The published artifact is the one-file build.

**PyInstaller cannot cross-compile.** A Windows ``.exe`` has to be built on
Windows, so this script is run per platform by ``.github/workflows/release.yml``
rather than producing both binaries here.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def artifact_path(*, onefile: bool) -> Path:
    """Where the build will land, for the current platform."""
    name = "digisim.exe" if sys.platform == "win32" else "digisim"
    return ROOT / "dist" / name if onefile else ROOT / "dist" / "digisim" / name


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dir", action="store_true", help="build a one-directory bundle instead")
    parser.add_argument("--smoke", action="store_true", help="run scripts/smoke.py on the result")
    parser.add_argument(
        "--keep", action="store_true", help="reuse the PyInstaller cache instead of cleaning"
    )
    args = parser.parse_args(argv)

    onefile = not args.dir
    # Read by digisim.spec; the environment is the only channel a build script
    # has to a spec file.
    os.environ["DIGISIM_BUILD_ONEFILE"] = "1" if onefile else "0"

    command = [
        sys.executable,
        "-m",
        "PyInstaller",
        str(ROOT / "digisim.spec"),
        "--noconfirm",
        "--distpath",
        str(ROOT / "dist"),
        "--workpath",
        str(ROOT / "build"),
    ]
    if not args.keep:
        command.append("--clean")

    started = time.monotonic()
    print(f"building {'one-file' if onefile else 'one-dir'} digisim for {sys.platform} …", flush=True)
    result = subprocess.run(command, cwd=ROOT)
    if result.returncode != 0:
        print("build failed", file=sys.stderr)
        return result.returncode

    artifact = artifact_path(onefile=onefile)
    if not artifact.exists():
        print(f"build reported success but {artifact} is missing", file=sys.stderr)
        return 1
    size = artifact.stat().st_size / 1e6
    print(f"\nbuilt {artifact.relative_to(ROOT)}  ({size:.1f} MB in {time.monotonic() - started:.0f}s)")
    print(f"  run it:   {artifact}")
    print(f"  check it: uv run python scripts/smoke.py {artifact}")

    if args.smoke:
        return subprocess.run([sys.executable, str(ROOT / "scripts" / "smoke.py"), str(artifact)]).returncode
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
