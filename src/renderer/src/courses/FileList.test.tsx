import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentEvent } from "../../../shared/agent";
import type { Api } from "../../../shared/api";
import { emptyAgentView, fakeApi } from "../test-api";
import { testState } from "../test-state";
import { FileList } from "./FileList";

function setup(overrides: Partial<Api>) {
  const api = fakeApi(testState(), overrides);
  window.api = api;
  const onMessage = vi.fn();
  render(<FileList kind="教材" id="c1" title="教材" onMessage={onMessage} />);
  return { api, onMessage };
}

test("lists the folder's files", async () => {
  setup({
    listFiles: () =>
      Promise.resolve({
        ok: true,
        value: {
          folder: "C:\\f",
          missing: false,
          files: [
            { name: "第1章.pdf", isFolder: false, size: 2048, modified: "" },
          ],
        },
      }),
  });
  expect(await screen.findByText("第1章.pdf")).toBeInTheDocument();
});

test("a missing folder offers 重新指定 and 重新建立", async () => {
  const { api } = setup({
    listFiles: () =>
      Promise.resolve({
        ok: true,
        value: { folder: "C:\\f\\教材", missing: true, files: [] },
      }),
  });
  const ensure = vi.spyOn(api, "ensureFolder");
  const relink = vi.spyOn(api, "relinkFolder");
  expect(await screen.findByText("找不到課程資料夾")).toBeInTheDocument();
  // The course folder is what the student looks for, not its 教材 subfolder.
  expect(screen.getByText("C:\\f")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "重新指定" }));
  expect(relink).toHaveBeenCalledWith("課程", "c1");
  await userEvent.click(screen.getByRole("button", { name: "重新建立" }));
  expect(ensure).toHaveBeenCalledWith("課程", "c1");
});

test("dropping a file copies it in by its disk path", async () => {
  const { api } = setup({});
  const add = vi.spyOn(api, "addFiles");
  const zone = await screen.findByText("把檔案拖到這裡，或按「加入檔案」");
  const file = new File(["x"], "講義.pdf");
  fireEvent.drop(zone, { dataTransfer: { files: [file], types: ["Files"] } });
  expect(add).toHaveBeenCalledWith("教材", "c1", ["C:\\dropped\\講義.pdf"]);
});

test("a file goes to the Recycle Bin from its row", async () => {
  const { api } = setup({
    listFiles: () =>
      Promise.resolve({
        ok: true,
        value: {
          folder: "C:\\f",
          missing: false,
          files: [{ name: "a.pdf", isFolder: false, size: 1, modified: "" }],
        },
      }),
  });
  const trash = vi.spyOn(api, "trashFile");
  await screen.findByText("a.pdf");
  await userEvent.click(
    screen.getByRole("button", { name: "把 a.pdf 移到資源回收筒" }),
  );
  expect(trash).toHaveBeenCalledWith("教材", "c1", "a.pdf");
});

test("reloads when an AI run ends, since it may have written files", async () => {
  let emit: (e: AgentEvent) => void = () => {};
  const listFiles = vi.fn(() =>
    Promise.resolve({
      ok: true as const,
      value: { folder: "C:\f", missing: false, files: [] },
    }),
  );
  setup({
    listFiles,
    onAgent: (cb) => {
      emit = cb;
      return () => {};
    },
  });
  await vi.waitFor(() => expect(listFiles).toHaveBeenCalledTimes(1));
  act(() => emit({ type: "view", view: { ...emptyAgentView, running: true } }));
  act(() =>
    emit({ type: "view", view: { ...emptyAgentView, running: false } }),
  );
  await vi.waitFor(() => expect(listFiles).toHaveBeenCalledTimes(2));
});

const listing = (name: string) => ({
  ok: true as const,
  value: {
    folder: "C:\f",
    missing: false,
    files: [{ name, isFolder: false, size: 1, modified: "" }],
  },
});

test("a list opened while the AI runs reloads when the run ends", async () => {
  let emit: (e: AgentEvent) => void = () => {};
  const listFiles = vi.fn(() => Promise.resolve(listing("a.pdf")));
  setup({
    listFiles,
    agentView: () =>
      Promise.resolve({
        ok: true,
        value: { ...emptyAgentView, running: true },
      }),
    onAgent: (cb) => {
      emit = cb;
      return () => {};
    },
  });
  await vi.waitFor(() => expect(listFiles).toHaveBeenCalledTimes(1));
  await act(() => Promise.resolve());
  act(() =>
    emit({ type: "view", view: { ...emptyAgentView, running: false } }),
  );
  await vi.waitFor(() => expect(listFiles).toHaveBeenCalledTimes(2));
});

test("a reply that arrives after unmount is ignored", async () => {
  let reply: (r: ReturnType<typeof listing>) => void = () => {};
  const listFiles = vi
    .fn()
    .mockResolvedValueOnce(listing("a.pdf"))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          reply = resolve;
        }),
    );
  const api = fakeApi(testState(), { listFiles });
  window.api = api;
  const onMessage = vi.fn();
  const { unmount } = render(
    <FileList kind="教材" id="c1" title="教材" onMessage={onMessage} />,
  );
  await screen.findByText("a.pdf");
  fireEvent.focus(window);
  await vi.waitFor(() => expect(listFiles).toHaveBeenCalledTimes(2));
  unmount();
  const failed = {
    ok: false as const,
    error: "讀不到",
  };
  reply(failed as never);
  await Promise.resolve();
  expect(onMessage).not.toHaveBeenCalled();
});

test("an older reply does not overwrite a newer one", async () => {
  const replies: Array<(r: ReturnType<typeof listing>) => void> = [];
  const listFiles = vi.fn<Api["listFiles"]>(
    () =>
      new Promise((resolve) => {
        replies.push(resolve);
      }),
  );
  setup({ listFiles });
  await vi.waitFor(() => expect(replies).toHaveLength(1));
  fireEvent.focus(window);
  await vi.waitFor(() => expect(replies).toHaveLength(2));
  replies[1]!(listing("new.pdf"));
  expect(await screen.findByText("new.pdf")).toBeInTheDocument();
  replies[0]!(listing("old.pdf"));
  await act(() => Promise.resolve());
  expect(screen.queryByText("old.pdf")).toBeNull();
  expect(screen.getByText("new.pdf")).toBeInTheDocument();
});

test("a new onMessage on each render does not list the folder again", async () => {
  const listFiles = vi.fn(() => Promise.resolve(listing("a.pdf")));
  window.api = fakeApi(testState(), { listFiles });
  const { rerender } = render(
    <FileList kind="教材" id="c1" title="教材" onMessage={() => {}} />,
  );
  await screen.findByText("a.pdf");
  rerender(<FileList kind="教材" id="c1" title="教材" onMessage={() => {}} />);
  await act(() => Promise.resolve());
  expect(listFiles).toHaveBeenCalledTimes(1);
});
