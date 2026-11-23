import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppHeader } from "./AppHeader";

function setup(canUndo: boolean, canRedo: boolean) {
  const onUndo = vi.fn();
  const onRedo = vi.fn();
  render(
    <AppHeader
      page="week"
      onPage={vi.fn()}
      canUndo={canUndo}
      canRedo={canRedo}
      onUndo={onUndo}
      onRedo={onRedo}
      onSettings={vi.fn()}
      aiOpen={false}
      onToggleAi={vi.fn()}
    />,
  );
  return { onUndo, onRedo };
}

test("復原 and 重做 are icon buttons with a label and a shortcut tooltip", async () => {
  const { onUndo, onRedo } = setup(true, true);
  const undo = screen.getByRole("button", { name: "復原" });
  const redo = screen.getByRole("button", { name: "重做" });
  expect(undo).toHaveAttribute("title", "復原（Ctrl+Z）");
  expect(redo).toHaveAttribute("title", "重做（Ctrl+Y）");
  expect(undo).not.toHaveTextContent(/\S/);
  expect(undo.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  await userEvent.click(undo);
  await userEvent.click(redo);
  expect(onUndo).toHaveBeenCalledTimes(1);
  expect(onRedo).toHaveBeenCalledTimes(1);
});

test("they are disabled when there is nothing to undo or redo", () => {
  setup(false, false);
  expect(screen.getByRole("button", { name: "復原" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "重做" })).toBeDisabled();
});
