import { act, renderHook } from "@testing-library/react";
import { fakeApi } from "../test-api";
import { testState } from "../test-state";
import { useAttachments } from "./use-attachments";

test("two adds before the next render keep the files of both", () => {
  window.api = fakeApi(testState());
  const { result } = renderHook(() => useAttachments(vi.fn()));
  act(() => {
    result.current.add([new File(["a"], "a.txt")]);
    result.current.add([new File(["b"], "b.txt")]);
  });
  expect(result.current.items.map((p) => p.name)).toEqual(["a.txt", "b.txt"]);
});
