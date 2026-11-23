import { lockNavigation, type NavigableContents } from "./navigation";

function fakeContents() {
  const handlers: Record<string, (e: { preventDefault: () => void }) => void> =
    {};
  let openHandler: ((d: { url: string }) => { action: string }) | null = null;
  const contents: NavigableContents = {
    on: (event, fn) => {
      handlers[event] = fn;
    },
    setWindowOpenHandler: (fn) => {
      openHandler = fn;
    },
  };
  return { contents, handlers, open: (url: string) => openHandler?.({ url }) };
}

test("the window never navigates away and never opens new windows", () => {
  const { contents, handlers, open } = fakeContents();
  lockNavigation(contents, vi.fn());
  const preventDefault = vi.fn();
  handlers["will-navigate"]!({ preventDefault });
  expect(preventDefault).toHaveBeenCalled();
  expect(open("https://example.com")).toEqual({ action: "deny" });
});

test("http and https links open in the browser", () => {
  const { contents, open } = fakeContents();
  const openExternal = vi.fn();
  lockNavigation(contents, openExternal);
  open("https://example.com/a?b=1");
  open("http://example.com");
  expect(openExternal).toHaveBeenCalledTimes(2);
  expect(openExternal).toHaveBeenCalledWith("https://example.com/a?b=1");
});

test.each([
  "javascript:alert(1)",
  "file:///C:/secret.txt",
  "app://index.html",
  "not a url",
  "",
])("%s opens nothing", (url) => {
  const { contents, open } = fakeContents();
  const openExternal = vi.fn();
  lockNavigation(contents, openExternal);
  expect(open(url)).toEqual({ action: "deny" });
  expect(openExternal).not.toHaveBeenCalled();
});

test("an external open that fails is logged, not thrown or left unhandled", async () => {
  const { contents, open } = fakeContents();
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const openExternal = vi.fn(() => Promise.reject(new Error("no browser")));
  lockNavigation(contents, openExternal);
  expect(open("https://example.com")).toEqual({ action: "deny" });
  await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1));
  error.mockRestore();
});
