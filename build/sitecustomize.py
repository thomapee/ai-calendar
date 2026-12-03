"""Runs at the start of every run of the bundled Python.

The embeddable build's ._pth file makes CPython ignore the script's folder, so a script could
not import a sibling module. This puts it back on sys.path the way a normal python does: the
script's folder, or the current folder (as "") for -c, -m and an interactive session.

In the AI's container (AI_CALENDAR_TRASH and AI_CALENDAR_ROOTS set), a file or folder in the
工作資料夾 that a script deletes goes to the Recycle Bin, and a file it is about to overwrite is
first kept for 還原檔案. AI日曆 does both on request, through the folder the PowerShell prelude
uses: `<id>.req` asks for the Recycle Bin, `<id>.keep` for a copy, and `<id>.res` answers.
"""

import os
import sys

_script = sys.argv[0] if sys.argv else ""
if _script and _script not in ("-c", "-m") and os.path.isfile(_script):
    sys.path.insert(0, os.path.dirname(os.path.abspath(_script)))
else:
    sys.path.insert(0, "")
del _script


def _install():
    channel = os.environ.get("AI_CALENDAR_TRASH")
    roots = [r for r in os.environ.get("AI_CALENDAR_ROOTS", "").split(";") if r]
    if not channel or not roots:
        return

    import builtins
    import io
    import shutil
    import time
    import uuid

    real_open = io.open
    real_remove = os.remove
    real_unlink = os.unlink
    real_rmdir = os.rmdir
    real_replace = os.replace
    real_rename = os.rename
    real_rmtree = shutil.rmtree
    bases = [os.path.normcase(os.path.abspath(r)).rstrip("\\/") for r in roots]

    def inside(path):
        """The full path when `path` is in the 工作資料夾, else None (an fd, another folder)."""
        try:
            name = os.fsdecode(os.fspath(path))
        except TypeError:
            return None
        full = os.path.abspath(name)
        key = os.path.normcase(full)
        for base in bases:
            if key == base or key.startswith(base + os.sep):
                return full
        return None

    def ask(kind, full):
        """Sends one request and returns AI日曆's answer: 0 done, 5 refused, else failed."""
        request = os.path.join(channel, uuid.uuid4().hex)
        with real_open(request + kind + ".tmp", "w", encoding="utf-8") as f:
            f.write(full)
        real_replace(request + kind + ".tmp", request + kind)
        answer = request + ".res"
        deadline = time.monotonic() + 60
        while not os.path.exists(answer):
            if time.monotonic() > deadline:
                return -1
            time.sleep(0.05)
        with real_open(answer, encoding="utf-8") as f:
            text = f.read().strip()
        return int(text) if text.lstrip("-").isdigit() else -1

    def recycle(full):
        code = ask(".req", full)
        if code == 5:
            raise PermissionError(13, "AI日曆 不讓刪除這個項目", full)
        if code != 0:
            raise OSError(5, "送到資源回收筒失敗", full)

    def keep(path):
        full = inside(path)
        if full is not None and os.path.isfile(full):
            # Without a copy the write still happens; 還原檔案 only cannot put it back.
            ask(".keep", full)

    def deleting(real, allow_dir):
        def delete(path, *args, dir_fd=None, **kwargs):
            full = None if dir_fd is not None else inside(path)
            if full is None or not os.path.lexists(full):
                return real(path, *args, dir_fd=dir_fd, **kwargs)
            if os.path.isdir(full) and (not allow_dir or os.listdir(full)):
                return real(path, *args, dir_fd=dir_fd, **kwargs)
            recycle(full)

        return delete

    os.remove = deleting(real_remove, False)
    os.unlink = deleting(real_unlink, False)
    os.rmdir = deleting(real_rmdir, True)

    def rmtree(path, ignore_errors=False, *args, dir_fd=None, **kwargs):
        full = None if dir_fd is not None else inside(path)
        if full is None or not os.path.isdir(full):
            return real_rmtree(path, ignore_errors, *args, dir_fd=dir_fd, **kwargs)
        try:
            recycle(full)
        except OSError:
            if not ignore_errors:
                raise

    rmtree.avoids_symlink_attacks = real_rmtree.avoids_symlink_attacks
    shutil.rmtree = rmtree

    def open_(file, mode="r", *args, **kwargs):
        if isinstance(file, (str, bytes, os.PathLike)) and any(c in mode for c in "wa+"):
            keep(file)
        return real_open(file, mode, *args, **kwargs)

    builtins.open = open_
    io.open = open_

    def onto(real):
        def move(src, dst, *args, **kwargs):
            if kwargs.get("dst_dir_fd") is None:
                keep(dst)
            return real(src, dst, *args, **kwargs)

        return move

    os.replace = onto(real_replace)
    os.rename = onto(real_rename)


_install()
del _install
