import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentEvent, AgentView } from "../../../shared/agent";
import type { Api } from "../../../shared/api";
import { App } from "../App";
import { emptyAgentView, fakeApi } from "../test-api";
import { testState } from "../test-state";
import { AgentPanel } from "./index";

const ok = { ok: true as const, value: undefined };
const assignment = {
  id: "a1",
  courseId: "c1",
  title: "期中報告",
  due: null,
  description: "",
  status: "未完成" as const,
  folder: "作業\期中報告",
};
const idle = {
  data: testState().data,
  context: {},
  onClearContext: vi.fn(),
};

function setup(overrides: Partial<Api> = {}) {
  let emit: (e: AgentEvent) => void = () => {};
  window.api = fakeApi(testState(), {
    onAgent: (cb) => {
      emit = cb;
      return () => {};
    },
    ...overrides,
  });
  return { emit: (e: AgentEvent) => act(() => emit(e)) };
}

const view = (patch: Partial<AgentView>): AgentView => ({
  ...emptyAgentView,
  ...patch,
});

test("the AI panel is open on both pages, with no button to hide it", async () => {
  setup();
  render(<App />);
  expect(
    await screen.findByRole("complementary", { name: "AI" }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "AI" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "課程" }));
  expect(screen.getByRole("complementary", { name: "AI" })).toBeVisible();
});

test("the model and 思考程度 beside the chat save the choice and lock while the AI works", async () => {
  const updateAiSettings = vi.fn(() => Promise.resolve(ok));
  const { emit } = setup({ updateAiSettings });
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  const model = await screen.findByLabelText("模型");
  await waitFor(() => expect(model).toBeEnabled());
  expect(
    [...model.querySelectorAll("option")].map((o) => o.textContent),
  ).toEqual(["Hydrogen（便宜）", "Neon（聰明）", "Antigravity"]);
  await userEvent.selectOptions(model, "Neon（聰明）");
  expect(updateAiSettings).toHaveBeenLastCalledWith({ model: "gemini-4-neon" });
  const thinking = screen.getByLabelText("思考程度");
  expect(
    [...thinking.querySelectorAll("option")].map((o) => o.textContent),
  ).toEqual(["思考：低", "思考：中", "思考：高", "思考：極高"]);
  await userEvent.selectOptions(thinking, "思考：高");
  expect(updateAiSettings).toHaveBeenLastCalledWith({ thinking: "high" });
  emit({ type: "view", view: view({ running: true }) });
  expect(model).toBeDisabled();
  expect(thinking).toBeDisabled();
});

test("an empty conversation suggests what to hand over", async () => {
  setup();
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  expect(
    await screen.findByText("交給 AI 的事，例如：讀第1章教材整理重點"),
  ).toBeInTheDocument();
});

test("sending calls agentSend and shows a refusal under the composer", async () => {
  const agentSend = vi
    .fn()
    .mockResolvedValueOnce({ ok: false, error: "請先到 設定 → AI 貼上金鑰" });
  setup({ agentSend });
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  await userEvent.type(
    await screen.findByLabelText("給 AI 的訊息"),
    "嗨{Enter}",
  );
  expect(agentSend).toHaveBeenCalledWith("嗨", undefined, []);
  expect(await screen.findByRole("alert")).toHaveTextContent("請先到 設定");
});

test("停止 shows while running and calls agentStop", async () => {
  const agentStop = vi.fn(() => Promise.resolve(ok));
  setup({
    agentStop,
    agentView: () =>
      Promise.resolve({ ok: true, value: view({ running: true }) }),
  });
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  await userEvent.click(await screen.findByRole("button", { name: "停止" }));
  expect(agentStop).toHaveBeenCalled();
});

test("a hand-in the AI asks for shows a card; 確認繳交 and 取消 answer it", async () => {
  const agentAnswerSubmit = vi.fn(() => Promise.resolve(ok));
  const submitRequest = {
    id: "r1",
    course: "統計學",
    assignment: "期中報告",
    files: ["報告.docx"],
    comment: "請查收",
  };
  setup({
    agentAnswerSubmit,
    agentView: () =>
      Promise.resolve({
        ok: true,
        value: view({ running: true, submitRequest }),
      }),
  });
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  const card = await screen.findByRole("region", { name: "確認繳交" });
  expect(card).toHaveTextContent("統計學・期中報告");
  expect(card).toHaveTextContent("報告.docx");
  expect(card).toHaveTextContent("留言：請查收");
  await userEvent.click(screen.getByRole("button", { name: "確認繳交" }));
  expect(agentAnswerSubmit).toHaveBeenLastCalledWith("r1", true);
  await userEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(agentAnswerSubmit).toHaveBeenLastCalledWith("r1", false);
});

test("Antigravity's question shows as a card answered with its own options", async () => {
  const agentAnswerAgy = vi.fn(() => Promise.resolve(ok));
  const agyPermission = {
    id: "q1",
    title: "Get-ChildItem",
    options: [
      { id: "allow", name: "Allow" },
      { id: "deny", name: "Deny" },
    ],
  };
  setup({
    agentAnswerAgy,
    agentView: () =>
      Promise.resolve({
        ok: true,
        value: view({ running: true, agyPermission }),
      }),
  });
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  const card = await screen.findByRole("region", {
    name: "Antigravity 的詢問",
  });
  expect(card).toHaveTextContent("Get-ChildItem");
  await userEvent.click(screen.getByRole("button", { name: "Deny" }));
  expect(agentAnswerAgy).toHaveBeenLastCalledWith("q1", "deny");
});

test("on Antigravity its own model, 思考程度 and 權限 replace the app's, each a menu with what every choice does, and the pick is saved", async () => {
  const updateAiSettings = vi.fn(() => Promise.resolve(ok));
  const { emit } = setup({ updateAiSettings });
  const data = testState().data;
  data.settings.ai = { ...data.settings.ai, model: "antigravity", agy: {} };
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} data={data} />);
  await screen.findByLabelText("模型");
  // Until agy lists them, none shows.
  expect(screen.queryByRole("button", { name: "思考程度" })).toBeNull();
  expect(screen.queryByRole("button", { name: "權限" })).toBeNull();
  emit({
    type: "view",
    view: view({
      agyOptions: [
        {
          category: "model",
          value: "neon",
          options: [
            { value: "neon", name: "Gemini 4 Neon" },
            { value: "opus", name: "Claude Opus 5.5" },
          ],
        },
        {
          category: "thought_level",
          value: "high",
          options: [
            { value: "high", name: "High" },
            { value: "xhigh", name: "Extra" },
          ],
        },
        {
          category: "permission",
          value: "always-proceed",
          options: [
            {
              value: "request-review",
              name: "請求審核",
              description: "先問你。",
            },
            { value: "always-proceed", name: "Turbo", description: "不問。" },
          ],
        },
      ],
    }),
  });
  const model = screen.getByRole("button", { name: "Antigravity 模型" });
  expect(model).toHaveTextContent("Gemini 4 Neon");
  await userEvent.click(model);
  await userEvent.click(
    screen.getByRole("menuitemradio", { name: "Claude Opus 5.5" }),
  );
  expect(updateAiSettings).toHaveBeenLastCalledWith({ agy: { model: "opus" } });

  await userEvent.click(screen.getByRole("button", { name: "思考程度" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Extra" }));
  expect(updateAiSettings).toHaveBeenLastCalledWith({
    agy: { thought_level: "xhigh" },
  });

  const permission = screen.getByRole("button", { name: "權限" });
  expect(permission).toHaveTextContent("Turbo");
  await userEvent.click(permission);
  const menu = screen.getByRole("menu", { name: "權限" });
  // Each choice with what it does, the current one checked.
  expect(
    within(menu).getByRole("menuitemradio", { name: /Turbo/ }),
  ).toHaveAttribute("aria-checked", "true");
  expect(within(menu).getByText("先問你。")).toBeInTheDocument();
  await userEvent.click(
    within(menu).getByRole("menuitemradio", { name: /請求審核/ }),
  );
  expect(updateAiSettings).toHaveBeenLastCalledWith({
    agy: { permission: "request-review" },
  });
  expect(menu).not.toBeVisible();
});

test("a view event re-renders the panel", async () => {
  const { emit } = setup();
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  await screen.findByRole("button", { name: /新對話/ });
  emit({
    type: "view",
    view: view({
      title: "整理重點",
      items: [{ role: "user", id: "u1", text: "你好", attachments: [] }],
    }),
  });
  expect(screen.getByText("你好")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /整理重點/ })).toBeInTheDocument();
});

test("the menu lists conversations when opened and 新對話 calls agentNew", async () => {
  const agentNew = vi.fn(() => Promise.resolve(ok));
  const agentOpen = vi.fn(() => Promise.resolve(ok));
  const agentConversations = vi.fn(() =>
    Promise.resolve({
      ok: true as const,
      value: [{ id: "c1", title: "微積分作業", modified: "2026-11-22" }],
    }),
  );
  setup({ agentNew, agentOpen, agentConversations });
  const onClearContext = vi.fn();
  render(
    <AgentPanel
      onOpenSettings={vi.fn()}
      {...idle}
      onClearContext={onClearContext}
    />,
  );
  await userEvent.click(await screen.findByRole("button", { name: /新對話/ }));
  expect(agentConversations).toHaveBeenCalled();
  await userEvent.click(
    await screen.findByRole("menuitem", { name: "微積分作業" }),
  );
  expect(agentOpen).toHaveBeenCalledWith("c1");
  // Another conversation is about something else: the 作業 chip goes.
  expect(onClearContext).toHaveBeenCalled();

  await userEvent.click(screen.getByRole("button", { name: /新對話/ }));
  await userEvent.click(screen.getByRole("menuitem", { name: "新對話" }));
  expect(agentNew).toHaveBeenCalled();
});

test("the menu is disabled while the AI works", async () => {
  setup({
    agentView: () =>
      Promise.resolve({ ok: true, value: view({ running: true }) }),
  });
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  expect(await screen.findByRole("button", { name: /新對話/ })).toBeDisabled();
});

test("without a key the panel links to 設定", async () => {
  const onOpenSettings = vi.fn();
  setup({
    agentView: () =>
      Promise.resolve({ ok: true, value: view({ hasKey: false }) }),
  });
  render(<AgentPanel onOpenSettings={onOpenSettings} {...idle} />);
  expect(
    await screen.findByText("還沒有 Google Gemini 的 API 金鑰"),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "前往設定" }));
  expect(onOpenSettings).toHaveBeenCalled();
});

test("前往設定 opens 設定 and 返回 comes back to the same page", async () => {
  setup({
    agentView: () =>
      Promise.resolve({ ok: true, value: view({ hasKey: false }) }),
  });
  render(<App />);
  await userEvent.click(await screen.findByRole("button", { name: "課程" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "前往設定" }),
  );
  expect(screen.getByRole("heading", { name: "設定" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "← 返回" }));
  expect(screen.getByRole("button", { name: "課程" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

describe("attachments", () => {
  const where = { pathForFile: (f: File) => `C:/dropped/${f.name}` };
  const dropped = (...files: File[]) => ({
    dataTransfer: { files, types: ["Files"] },
  });

  test("a file dropped on the panel becomes a chip, goes with the message and the chip clears", async () => {
    const agentSend = vi.fn(() => Promise.resolve(ok));
    setup({ agentSend, ...where });
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const panel = await screen.findByRole("complementary", { name: "AI" });
    fireEvent.drop(panel, dropped(new File(["x"], "題目.pdf")));
    expect(screen.getByText("題目.pdf")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("給 AI 的訊息"), "整理{Enter}");
    expect(agentSend).toHaveBeenCalledWith("整理", undefined, [
      "C:/dropped/題目.pdf",
    ]);
    await waitFor(() => expect(screen.queryByText("題目.pdf")).toBeNull());
  });

  test("an attachment goes with what the student is looking at, and can be sent alone", async () => {
    const agentSend = vi.fn(() => Promise.resolve(ok));
    setup({ agentSend, ...where });
    render(
      <AgentPanel
        onOpenSettings={vi.fn()}
        {...idle}
        data={
          testState({
            courses: [{ id: "c1", name: "微積分", folder: "微積分" }],
            assignments: [assignment],
          }).data
        }
        context={{ assignmentId: "a1" }}
      />,
    );
    const panel = await screen.findByRole("complementary", { name: "AI" });
    fireEvent.drop(panel, dropped(new File(["x"], "a.pdf")));
    await userEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(agentSend).toHaveBeenCalledWith("", { assignmentId: "a1" }, [
      "C:/dropped/a.pdf",
    ]);
  });

  test("pasted data without a path is saved first and the saved path is sent", async () => {
    const agentSend = vi.fn(() => Promise.resolve(ok));
    const agentSaveAttachment = vi.fn(() =>
      Promise.resolve({ ok: true as const, value: "C:/app/截圖-1.png" }),
    );
    setup({
      agentSend,
      agentSaveAttachment,
      pathForFile: () => "",
    });
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const box = await screen.findByLabelText("給 AI 的訊息");
    fireEvent.paste(box, {
      clipboardData: {
        getData: () => "",
        files: [new File(["pixels"], "image.png", { type: "image/png" })],
      },
    });
    await userEvent.type(box, "這是什麼{Enter}");
    await waitFor(() => expect(agentSend).toHaveBeenCalled());
    expect(agentSaveAttachment).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      "image.png",
    );
    expect(agentSend).toHaveBeenCalledWith("這是什麼", undefined, [
      "C:/app/截圖-1.png",
    ]);
  });

  test("a failed save keeps the message and its chips and says why", async () => {
    const agentSend = vi.fn(() => Promise.resolve(ok));
    setup({
      agentSend,
      pathForFile: () => "",
      agentSaveAttachment: () =>
        Promise.resolve({ ok: false as const, error: "存不下" }),
    });
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const box = await screen.findByLabelText("給 AI 的訊息");
    fireEvent.paste(box, {
      clipboardData: {
        files: [new File(["p"], "image.png")],
        getData: () => "",
      },
    });
    await userEvent.type(box, "嗨{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("存不下");
    expect(agentSend).not.toHaveBeenCalled();
    expect(screen.getByText("image.png")).toBeInTheDocument();
    expect(box).toHaveValue("嗨");
  });

  test("more than 10 files show a toast and only 10 are kept", async () => {
    setup();
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const panel = await screen.findByRole("complementary", { name: "AI" });
    const many = Array.from(
      { length: 11 },
      (_, i) => new File(["x"], `f${i}.pdf`),
    );
    fireEvent.drop(panel, dropped(...many));
    expect(screen.getByRole("status")).toHaveTextContent("最多附上 10 個檔案");
    expect(screen.getByText("f9.pdf")).toBeInTheDocument();
    expect(screen.queryByText("f10.pdf")).toBeNull();
  });

  test("the same file is attached once", async () => {
    setup();
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const panel = await screen.findByRole("complementary", { name: "AI" });
    fireEvent.drop(panel, dropped(new File(["x"], "a.pdf")));
    fireEvent.drop(panel, dropped(new File(["x"], "a.pdf")));
    expect(screen.getAllByText("a.pdf")).toHaveLength(1);
  });

  test("a chip can be removed before sending", async () => {
    setup();
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const panel = await screen.findByRole("complementary", { name: "AI" });
    fireEvent.drop(panel, dropped(new File(["x"], "a.pdf")));
    await userEvent.click(screen.getByRole("button", { name: "移除 a.pdf" }));
    expect(screen.queryByText("a.pdf")).toBeNull();
    expect(screen.getByRole("button", { name: "送出" })).toBeDisabled();
  });

  test("opening a chip in the chat asks main to open that message's file", async () => {
    const agentOpenAttachment = vi.fn(() => Promise.resolve(ok));
    setup({
      agentOpenAttachment,
      agentView: () =>
        Promise.resolve({
          ok: true as const,
          value: view({
            items: [
              {
                role: "user",
                id: "u1",
                text: "看",
                attachments: [
                  {
                    path: "C:/a/題目.pdf",
                    name: "題目.pdf",
                    isImage: false,
                    missing: false,
                  },
                ],
              },
            ],
          }),
        }),
    });
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    await userEvent.click(
      await screen.findByRole("button", { name: /題目.pdf/ }),
    );
    expect(agentOpenAttachment).toHaveBeenCalledWith("u1", "C:/a/題目.pdf");
  });

  test("dropping files is ignored while there is no key", async () => {
    setup({
      agentView: () =>
        Promise.resolve({ ok: true as const, value: view({ hasKey: false }) }),
    });
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const panel = await screen.findByRole("complementary", { name: "AI" });
    fireEvent.drop(panel, dropped(new File(["x"], "a.pdf")));
    expect(screen.queryByText("a.pdf")).toBeNull();
  });
});

test("without the Antigravity CLI the panel offers to install it, keeping the model picker", async () => {
  const install = vi.fn(() => Promise.resolve(ok));
  const { emit } = setup({ agentInstallAgy: install });
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  await screen.findByLabelText("模型");
  emit({ type: "view", view: view({ agyMissing: true }) });
  expect(screen.getByText("這台電腦還沒安裝 Antigravity")).toBeInTheDocument();
  // Nothing to send to until it is installed, but another model can be picked.
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByLabelText("模型")).toBeEnabled();
  await userEvent.click(
    screen.getByRole("button", { name: "安裝 Antigravity" }),
  );
  expect(install).toHaveBeenCalledTimes(1);
  emit({
    type: "view",
    view: view({ agyMissing: true, agyInstalling: true }),
  });
  expect(screen.getByRole("button", { name: "安裝中…" })).toBeDisabled();
});

test("when Antigravity is not signed in the panel offers 登入 Google, then the page's link and a field for its code", async () => {
  const signIn = vi.fn(() => Promise.resolve(ok));
  const finish = vi.fn<typeof window.api.agentFinishSignInAgy>(() =>
    Promise.resolve(ok),
  );
  const { emit } = setup({
    agentSignInAgy: signIn,
    agentFinishSignInAgy: finish,
  });
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  await screen.findByLabelText("模型");
  emit({ type: "view", view: view({ agySignedOut: true }) });
  expect(screen.getByText("Antigravity 還沒登入")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "登入 Google" }));
  expect(signIn).toHaveBeenCalledTimes(1);

  const url = "https://accounts.google.com/o/oauth2/auth?state=s";
  emit({ type: "view", view: view({ agySignedOut: true, agySignInUrl: url }) });
  expect(
    screen.getByRole("link", { name: "瀏覽器沒有打開？按這裡開登入頁" }),
  ).toHaveAttribute("href", url);
  const done = screen.getByRole("button", { name: "完成" });
  expect(done).toBeDisabled();
  await userEvent.type(screen.getByLabelText("登入代碼"), "4/0Abc");
  await userEvent.click(done);
  expect(finish).toHaveBeenCalledWith("4/0Abc");
});

test("on Antigravity 額度 shows the plan and what is left of each limit, and 切換 Google 帳號 signs in again, which 取消 gives up", async () => {
  const signIn = vi.fn(() => Promise.resolve(ok));
  const cancel = vi.fn(() => Promise.resolve(ok));
  const { emit } = setup({
    agentSignInAgy: signIn,
    agentCancelSignInAgy: cancel,
    agentAgyQuota: () =>
      Promise.resolve({
        ok: true as const,
        value: {
          plan: "Google AI Pro",
          groups: [
            {
              name: "Gemini Models",
              limits: [
                {
                  window: "weekly",
                  remaining: 0.554,
                  resetsAt: "2026-12-14T16:17:29Z",
                },
                { window: "5h", remaining: 0.1, resetsAt: null },
              ],
            },
          ],
        },
      }),
  });
  const data = testState().data;
  data.settings.ai = { ...data.settings.ai, model: "antigravity", agy: {} };
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} data={data} />);
  await screen.findByLabelText("模型");
  // Until agy, signed in, lists its options, there is none.
  expect(screen.queryByRole("button", { name: "額度" })).toBeNull();
  emit({
    type: "view",
    view: view({
      agyOptions: [
        {
          category: "model",
          value: "neon",
          options: [{ value: "neon", name: "Gemini 4 Neon" }],
        },
      ],
    }),
  });
  await userEvent.click(screen.getByRole("button", { name: "額度" }));
  const quota = screen.getByRole("dialog", { name: "Antigravity 額度" });
  expect(await within(quota).findByText("方案：Google AI Pro")).toBeVisible();
  expect(within(quota).getByText("Gemini 模型")).toBeInTheDocument();
  expect(within(quota).getByText("本週剩 55%")).toBeInTheDocument();
  expect(
    within(quota).getByRole("meter", { name: "Gemini 模型5 小時內剩下的額度" }),
  ).toHaveAttribute("aria-valuenow", "10");

  await userEvent.click(
    within(quota).getByRole("button", { name: "切換 Google 帳號" }),
  );
  expect(signIn).toHaveBeenCalledTimes(1);
  emit({
    type: "view",
    view: view({
      agyOptions: [],
      agySignInUrl: "https://accounts.google.com/o/oauth2/auth?state=s",
    }),
  });
  expect(screen.getByText("切換 Google 帳號")).toBeInTheDocument();
  expect(screen.queryByLabelText("給 AI 的訊息")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(cancel).toHaveBeenCalledTimes(1);
});
