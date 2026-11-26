import { act, renderHook, waitFor } from "@testing-library/react";
import type { AppState } from "../../shared/api";
import { fakeApi } from "./test-api";
import { testState } from "./test-state";
import { useAppState } from "./use-app-state";

test("a state pushed before the first read answers is not overwritten by it", async () => {
  const older = testState();
  const newer: AppState = { ...older, canUndo: true };
  let push: (s: AppState) => void = () => {};
  let answer: (s: AppState) => void = () => {};
  window.api = fakeApi(older, {
    getState: () => new Promise((resolve) => (answer = resolve)),
    onState: (cb) => {
      push = cb;
      return () => {};
    },
  });
  const { result } = renderHook(() => useAppState());
  act(() => push(newer));
  await act(() => Promise.resolve(answer(older)));
  await waitFor(() => expect(result.current.state).toBe(newer));
});
