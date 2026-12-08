"""Executable entry point: what PyInstaller freezes as the program's ``__main__``.

Deliberately three lines. Every behaviour a user gets from the binary — picking a
free port, printing the banner, opening a browser — lives in
:mod:`digisim.serve`, so the same code path is exercised by ``python -m digisim
serve`` and by the unit tests instead of only by a finished binary.
"""

from digisim.serve import main

if __name__ == "__main__":
    raise SystemExit(main())
