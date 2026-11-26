import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AiOptions } from "../../../shared/agent";
import type { Api } from "../../../shared/api";
import type { AiSettings as AiSettingsData } from "../../../shared/types";
import { fakeApi, testAiOptions } from "../test-api";
import { testState } from "../test-state";
import { AiSettings } from "./AiSettings";

const settings: AiSettingsData = testState().data.settings.ai;

function setup(
  options: AiOptions = testAiOptions,
  overrides: Partial<Api> = {},
  ai: AiSettingsData = settings,
) {
  const api = fakeApi(testState(), {
    getAiOptions: () => Promise.resolve({ ok: true, value: options }),
    ...overrides,
  });
  window.api = api;
  render(<AiSettings settings={ai} />);
}

test("saving a key sends it, then shows 已設定 without the key on screen", async () => {
  let hasKey = false;
  const setApiKey = vi.fn(() => {
    hasKey = true;
    return Promise.resolve({ ok: true as const, value: undefined });
  });
  setup(testAiOptions, {
    setApiKey,
    getAiOptions: () =>
      Promise.resolve({
        ok: true,
        value: {
          ...testAiOptions,
          hasKey,
        },
      }),
  });
  const input = await screen.findByLabelText("Google Gemini API 金鑰");
  expect(input).toHaveAttribute("type", "password");
  await userEvent.type(input, "sk-secret");
  await userEvent.click(screen.getByRole("button", { name: "儲存" }));
  expect(setApiKey).toHaveBeenCalledWith("sk-secret");
  expect(await screen.findByText("已設定")).toBeInTheDocument();
  expect(screen.queryByDisplayValue("sk-secret")).toBeNull();
  expect(screen.queryByText(/sk-secret/)).toBeNull();
});

test("移除 removes the key", async () => {
  const removeApiKey = vi.fn(() =>
    Promise.resolve({ ok: true as const, value: undefined }),
  );
  setup(testAiOptions, { removeApiKey });
  await userEvent.click(await screen.findByRole("button", { name: "移除" }));
  expect(removeApiKey).toHaveBeenCalledWith();
});

test("choosing 高 saves the 思考程度", async () => {
  const updateAiSettings = vi.fn(() =>
    Promise.resolve({ ok: true as const, value: undefined }),
  );
  setup(testAiOptions, { updateAiSettings });
  await userEvent.selectOptions(await screen.findByLabelText("思考程度"), "高");
  expect(updateAiSettings).toHaveBeenCalledWith({ thinking: "high" });
});

test("choosing a model saves it", async () => {
  const updateAiSettings = vi.fn(() =>
    Promise.resolve({ ok: true as const, value: undefined }),
  );
  setup(
    {
      ...testAiOptions,
      models: [
        { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
        { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
      ],
    },
    { updateAiSettings },
    { ...settings, model: "gemini-4-hydrogen" },
  );
  await userEvent.selectOptions(
    await screen.findByLabelText("模型"),
    "Gemini 3.8 Flash",
  );
  expect(updateAiSettings).toHaveBeenCalledWith({ model: "gemini-3.8-flash" });
});

test("the model is disabled until a key is set", async () => {
  setup({
    ...testAiOptions,
    hasKey: false,
  });
  expect(await screen.findByLabelText("模型")).toBeDisabled();
  expect(screen.getByText("先貼上 API 金鑰")).toBeInTheDocument();
});

test("editing the prompt saves it on blur; 還原預設 sends null", async () => {
  const updateAiSettings = vi.fn(() =>
    Promise.resolve({ ok: true as const, value: undefined }),
  );
  setup(
    testAiOptions,
    { updateAiSettings },
    { ...settings, systemPrompt: "舊的" },
  );
  const box = await screen.findByLabelText("系統提示詞");
  expect(box).toHaveValue("舊的");
  await userEvent.clear(box);
  await userEvent.type(box, "新的");
  await userEvent.tab();
  expect(updateAiSettings).toHaveBeenCalledWith({ systemPrompt: "新的" });
  await userEvent.click(screen.getByRole("button", { name: "還原預設" }));
  expect(updateAiSettings).toHaveBeenCalledWith({ systemPrompt: null });
});

test("without safe storage the key inputs are disabled", async () => {
  setup({
    ...testAiOptions,
    canStoreKeys: false,
    hasKey: false,
  });
  expect(await screen.findByLabelText("Google Gemini API 金鑰")).toBeDisabled();
  expect(screen.getByText("這台電腦無法安全保存金鑰")).toBeInTheDocument();
});

test("a failed prompt save keeps the draft and shows the error", async () => {
  const updateAiSettings = vi.fn(() =>
    Promise.resolve({ ok: false as const, error: "存不了" }),
  );
  setup(
    testAiOptions,
    { updateAiSettings },
    { ...settings, systemPrompt: "舊的" },
  );
  const box = await screen.findByLabelText("系統提示詞");
  await userEvent.clear(box);
  await userEvent.type(box, "新的");
  await userEvent.tab();
  expect(await screen.findByRole("alert")).toHaveTextContent("存不了");
  expect(box).toHaveValue("新的");
});
