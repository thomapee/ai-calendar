from pathlib import Path

import pytest

from todo_cli.core import TaskNotFoundError, TodoList


def test_add_assigns_incrementing_ids() -> None:
    todos = TodoList()
    assert todos.add("a").id == 1
    assert todos.add("b").id == 2


def test_add_strips_and_rejects_blank_titles() -> None:
    todos = TodoList()
    assert todos.add("  buy milk ").title == "buy milk"
    with pytest.raises(ValueError):
        todos.add("   ")


def test_ids_are_not_reused_after_removing_the_last_task() -> None:
    todos = TodoList()
    todos.add("a")
    second = todos.add("b")
    todos.remove(second.id)
    assert todos.add("c").id == 3


def test_id_counter_survives_save_and_load(tmp_path: Path) -> None:
    path = tmp_path / "todo.json"
    todos = TodoList()
    todos.add("a")
    todos.remove(todos.add("b").id)
    todos.save(path)
    assert TodoList.load(path).add("c").id == 3


def test_complete_and_pending() -> None:
    todos = TodoList()
    a = todos.add("a")
    todos.add("b")
    todos.complete(a.id)
    assert [t.title for t in todos.pending()] == ["b"]


def test_unknown_id_raises() -> None:
    todos = TodoList()
    with pytest.raises(TaskNotFoundError):
        todos.complete(42)
    with pytest.raises(TaskNotFoundError):
        todos.remove(42)


def test_save_and_load_round_trip(tmp_path: Path) -> None:
    path = tmp_path / "todo.json"
    todos = TodoList()
    todos.add("write tests")
    todos.complete(todos.add("ship it").id)
    todos.save(path)

    loaded = TodoList.load(path)
    assert loaded == todos
    assert not path.with_suffix(".json.tmp").exists()


def test_load_missing_file_returns_empty_list(tmp_path: Path) -> None:
    assert TodoList.load(tmp_path / "nope.json").tasks == []
