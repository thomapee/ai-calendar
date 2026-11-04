from pathlib import Path

import pytest

from todo_cli.cli import main


def run(tmp_path: Path, *args: str) -> int:
    return main(["--file", str(tmp_path / "todo.json"), *args])


def test_full_lifecycle(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert run(tmp_path, "add", "write", "docs") == 0
    assert run(tmp_path, "add", "review") == 0
    assert run(tmp_path, "done", "1") == 0
    capsys.readouterr()

    assert run(tmp_path, "list") == 0
    assert capsys.readouterr().out == "[ ] #2 review\n"

    assert run(tmp_path, "list", "--all") == 0
    assert capsys.readouterr().out == "[x] #1 write docs\n[ ] #2 review\n"

    assert run(tmp_path, "rm", "2") == 0
    capsys.readouterr()
    assert run(tmp_path, "list") == 0
    assert capsys.readouterr().out == "nothing to do\n"


def test_unknown_id_exits_nonzero(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert run(tmp_path, "done", "7") == 1
    assert "no task with id 7" in capsys.readouterr().err


def test_blank_title_exits_nonzero(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert run(tmp_path, "add", " ") == 1
    assert "must not be empty" in capsys.readouterr().err
    assert not (tmp_path / "todo.json").exists()
