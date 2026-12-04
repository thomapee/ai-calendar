"""Runs at the start of every run of the bundled Python.

The embeddable build's ._pth file makes CPython ignore the script's folder, so a script could
not import a sibling module. This puts it back on sys.path the way a normal python does: the
script's folder, or the current folder (as "") for -c, -m and an interactive session.
"""

import os
import sys

_script = sys.argv[0] if sys.argv else ""
if _script and _script not in ("-c", "-m") and os.path.isfile(_script):
    sys.path.insert(0, os.path.dirname(os.path.abspath(_script)))
else:
    sys.path.insert(0, "")
del _script
