import { lockNavigation, type NavigableContents } from "./navigation";

function fakeContents() {
  const handlers: Record<string, (e: { preventDefault: () => void }) => void> =
    {};
  let openHandler: (() => { action: string }) | null = null;
  const contents: NavigableContents = {
    on: (event, fn) => {
      handlers[event] = fn;
    },
    setWindowOpenHandler: (fn) => {
      openHandler = fn;
    },
  };
  return { contents, handlers, open: () => openHandler?.() };
}

test("the window never navigates away and never opens new windows", () => {
  const { contents, handlers, open } = fakeContents();
  lockNavigation(contents);
  const preventDefault = vi.fn();
  handlers["will-navigate"]!({ preventDefault });
  expect(preventDefault).toHaveBeenCalled();
  expect(open()).toEqual({ action: "deny" });
});
