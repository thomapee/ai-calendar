import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { fakeApi } from "../test-api";
import { testState } from "../test-state";
import { Composer } from "./Composer";
import type { Pending } from "./use-attachments";

const shot: Pending = {
  id: 1,
  file: new File(["x"], "截圖.png", { type: "image/png" }),
  path: "",
  name: "截圖.png",
  isImage: true,
  preview: "blob:shot",
};
const pdf: Pending = {
  id: 2,
  file: new File(["x"], "題目.pdf"),
  path: "C:\\下載\\題目.pdf",
  name: "題目.pdf",
  isImage: false,
  preview: null,
};

function setup(running = false, attachments: Pending[] = []) {
  const onSend = vi.fn(() => Promise.resolve(true));
  const onStop = vi.fn();
  const onAttach = vi.fn();
  const onRemoveAttachment = vi.fn();
  render(
    <Composer
      running={running}
      onSend={onSend}
      onStop={onStop}
      attachments={attachments}
      onAttach={onAttach}
      onRemoveAttachment={onRemoveAttachment}
    />,
  );
  return {
    onSend,
    onStop,
    onAttach,
    onRemoveAttachment,
    box: screen.getByLabelText("給 AI 的訊息"),
  };
}

const noAttachments = {
  attachments: [] as Pending[],
  onAttach: vi.fn(),
  onRemoveAttachment: vi.fn(),
};

test("Enter sends, clears the box and keeps focus", async () => {
  const { onSend, box } = setup();
  await userEvent.type(box, "讀第1章{Enter}");
  expect(onSend).toHaveBeenCalledWith("讀第1章");
  expect(box).toHaveValue("");
  expect(box).toHaveFocus();
});

test("Shift+Enter adds a line instead of sending", async () => {
  const { onSend, box } = setup();
  await userEvent.type(box, "一{Shift>}{Enter}{/Shift}二");
  expect(onSend).not.toHaveBeenCalled();
  expect(box).toHaveValue("一\n二");
});

test("Enter while an input method is composing does not send", () => {
  const { onSend, box } = setup();
  fireEvent.change(box, { target: { value: "ㄋㄧ" } });
  fireEvent.keyDown(box, { key: "Enter", isComposing: true });
  fireEvent.keyDown(box, { key: "Enter", keyCode: 229 });
  expect(onSend).not.toHaveBeenCalled();
  expect(box).toHaveValue("ㄋㄧ");
});

test("a refused message stays in the box", async () => {
  const onSend = vi.fn(() => Promise.resolve(false));
  render(
    <Composer
      running={false}
      onSend={onSend}
      onStop={vi.fn()}
      {...noAttachments}
    />,
  );
  const box = screen.getByLabelText("給 AI 的訊息");
  await userEvent.type(box, "嗨{Enter}");
  expect(box).toHaveValue("嗨");
});

test("停止 is hidden while idle", () => {
  setup();
  expect(screen.queryByRole("button", { name: "停止" })).toBeNull();
});

test("停止 shows while running and stops", async () => {
  const { onStop } = setup(true);
  await userEvent.click(screen.getByRole("button", { name: "停止" }));
  expect(onStop).toHaveBeenCalled();
});

test("a second Enter while sending does not send again", async () => {
  let accept: (ok: boolean) => void = () => {};
  const onSend = vi.fn(
    () => new Promise<boolean>((resolve) => (accept = resolve)),
  );
  render(
    <Composer
      running={false}
      onSend={onSend}
      onStop={vi.fn()}
      {...noAttachments}
    />,
  );
  const box = screen.getByLabelText("給 AI 的訊息");
  await userEvent.type(box, "嗨{Enter}{Enter}");
  expect(onSend).toHaveBeenCalledTimes(1);
  await act(() => {
    accept(true);
    return Promise.resolve();
  });
  expect(box).toHaveValue("");
});

test("it can start with text, focused", () => {
  render(
    <Composer
      running={false}
      onSend={vi.fn()}
      onStop={vi.fn()}
      initialText="草稿"
      {...noAttachments}
    />,
  );
  const box = screen.getByLabelText("給 AI 的訊息");
  expect(box).toHaveValue("草稿");
  expect(box).toHaveFocus();
});

test("the paper clip picks files to attach", async () => {
  const { onAttach } = setup();
  expect(screen.getByRole("button", { name: "附加檔案" })).toBeInTheDocument();
  const files = [new File(["a"], "a.pdf"), new File(["b"], "b.png")];
  await userEvent.upload(screen.getByLabelText("選擇要附加的檔案"), files);
  expect(onAttach).toHaveBeenCalledWith(files);
});

test("pasting files attaches them, pasting text does not", () => {
  const { onAttach, box } = setup();
  const image = new File(["p"], "image.png", { type: "image/png" });
  const pasted = fireEvent.paste(box, {
    clipboardData: { files: [image], getData: () => "" },
  });
  expect(pasted).toBe(false);
  expect(onAttach).toHaveBeenCalledWith([image]);
  onAttach.mockClear();
  const typed = fireEvent.paste(box, {
    clipboardData: { files: [], getData: () => "文字" },
  });
  expect(typed).toBe(true);
  expect(onAttach).not.toHaveBeenCalled();
});

test("pasting from Office gives the text, not the picture of it", () => {
  window.api = fakeApi(testState(), { pathForFile: () => "" });
  const { onAttach, box } = setup();
  const picture = new File(["p"], "image.png", { type: "image/png" });
  const pasted = fireEvent.paste(box, {
    clipboardData: { files: [picture], getData: () => "表格裡的文字" },
  });
  // Not prevented: the box inserts the text itself.
  expect(pasted).toBe(true);
  expect(onAttach).not.toHaveBeenCalled();
});

test("copied files attach even though Explorer also puts their names on the clipboard", () => {
  window.api = fakeApi(testState(), { pathForFile: (f) => `C:/a/${f.name}` });
  const { onAttach, box } = setup();
  const doc = new File(["d"], "題目.pdf");
  const pasted = fireEvent.paste(box, {
    clipboardData: { files: [doc], getData: () => "題目.pdf" },
  });
  expect(pasted).toBe(false);
  expect(onAttach).toHaveBeenCalledWith([doc]);
});

test("each attachment is a chip with its name and a way to remove it", async () => {
  const { onRemoveAttachment } = setup(false, [shot, pdf]);
  expect(screen.getByText("截圖.png")).toBeInTheDocument();
  expect(screen.getByText("題目.pdf")).toBeInTheDocument();
  expect(document.querySelector("img[src='blob:shot']")).not.toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "移除 題目.pdf" }));
  expect(onRemoveAttachment).toHaveBeenCalledWith(2);
});

test("attachments alone can be sent", async () => {
  const { onSend } = setup(false, [pdf]);
  await userEvent.click(screen.getByRole("button", { name: "送出" }));
  expect(onSend).toHaveBeenCalledWith("");
});

test("without text or attachments nothing is sent", async () => {
  const { onSend, box } = setup();
  expect(screen.getByRole("button", { name: "送出" })).toBeDisabled();
  await userEvent.type(box, "{Enter}");
  expect(onSend).not.toHaveBeenCalled();
});
