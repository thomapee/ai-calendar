import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannerBridge } from "@/lib/desktop-bridge";
import { ApiKeyForm } from "./api-key-form";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const win = window as unknown as { planner?: PlannerBridge };

function fakeBridge(initialSet: boolean) {
  // The save result is whatever the desktop shell's key check returned.
  const apiKey = {
    status: vi.fn(() => Promise.resolve({ set: initialSet })),
    save: vi.fn<PlannerBridge["apiKey"]["save"]>(() =>
      Promise.resolve({ ok: true }),
    ),
    clear: vi.fn(() => Promise.resolve()),
  };
  win.planner = { isDesktop: true, apiKey } as unknown as PlannerBridge;
  return apiKey;
}

beforeEach(() => router.refresh.mockClear());
afterEach(() => {
  delete win.planner;
});

describe("ApiKeyForm", () => {
  it("explains that the key is desktop-only without the bridge", async () => {
    render(<ApiKeyForm monthNtd={0} />);
    expect(
      await screen.findByText("API 金鑰只能在桌面版設定"),
    ).toBeInTheDocument();
  });

  it("shows 尚未設定 when no key is stored", async () => {
    fakeBridge(false);
    render(<ApiKeyForm monthNtd={0} />);
    expect(await screen.findByText("尚未設定")).toBeInTheDocument();
  });

  it("uses a password input that is not autofilled", async () => {
    fakeBridge(false);
    render(<ApiKeyForm monthNtd={0} />);
    const input = await screen.findByLabelText("Gemini API 金鑰");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "off");
  });

  it("saves the typed key, clears the input, shows 已設定 and refreshes", async () => {
    const apiKey = fakeBridge(false);
    const user = userEvent.setup();
    render(<ApiKeyForm monthNtd={0} />);
    const input = await screen.findByLabelText("Gemini API 金鑰");
    await user.type(input, "sk-typed-value-0123456789");
    await user.click(screen.getByRole("button", { name: "儲存" }));
    await waitFor(() =>
      expect(apiKey.save).toHaveBeenCalledWith("sk-typed-value-0123456789"),
    );
    expect(await screen.findByText("已設定")).toBeInTheDocument();
    expect(input).toHaveValue("");
    expect(router.refresh).toHaveBeenCalled();
  });

  it("shows the error from a failed save", async () => {
    const apiKey = fakeBridge(false);
    apiKey.save.mockResolvedValue({ ok: false, error: "金鑰格式不正確" });
    const user = userEvent.setup();
    render(<ApiKeyForm monthNtd={0} />);
    await user.type(await screen.findByLabelText("Gemini API 金鑰"), "x");
    await user.click(screen.getByRole("button", { name: "儲存" }));
    expect(await screen.findByText("金鑰格式不正確")).toBeInTheDocument();
    expect(screen.getByText("尚未設定")).toBeInTheDocument();
  });

  it("saving checks the key: shows 已設定, 金鑰無效, or the no-paid-credit warning", async () => {
    const user = userEvent.setup();
    const saveWith = async (
      result: Awaited<ReturnType<PlannerBridge["apiKey"]["save"]>>,
    ) => {
      const apiKey = fakeBridge(false);
      apiKey.save.mockResolvedValue(result);
      const view = render(<ApiKeyForm monthNtd={0} />);
      await user.type(
        await screen.findByLabelText("Gemini API 金鑰"),
        "AIza-typed-0123456789",
      );
      await user.click(screen.getByRole("button", { name: "儲存" }));
      return view;
    };

    let view = await saveWith({ ok: false, error: "Gemini API 金鑰無效" });
    expect(await screen.findByText("Gemini API 金鑰無效")).toBeInTheDocument();
    expect(screen.getByText("尚未設定")).toBeInTheDocument();
    view.unmount();

    view = await saveWith({
      ok: true,
      warning: "這把金鑰沒有付費額度，AI 代理無法使用",
    });
    expect(await screen.findByText("已設定")).toBeInTheDocument();
    expect(
      screen.getByText("這把金鑰沒有付費額度，AI 代理無法使用"),
    ).toBeInTheDocument();
    view.unmount();

    await saveWith({ ok: true });
    expect(await screen.findByText("已設定")).toBeInTheDocument();
    expect(
      screen.queryByText("這把金鑰沒有付費額度，AI 代理無法使用"),
    ).not.toBeInTheDocument();
  });

  it("links the hint to Google AI Studio's key page", async () => {
    fakeBridge(false);
    render(<ApiKeyForm monthNtd={0} />);
    const link = await screen.findByRole("link", {
      name: "到 Google AI Studio 建立金鑰",
    });
    expect(link).toHaveAttribute("href", "https://aistudio.google.com/apikey");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("設定 shows this month's AI spend", async () => {
    fakeBridge(true);
    render(<ApiKeyForm monthNtd={12} />);
    expect(await screen.findByText("本月 AI 用量約 NT$12")).toBeInTheDocument();
  });

  it("clears the key with 移除金鑰", async () => {
    const apiKey = fakeBridge(true);
    const user = userEvent.setup();
    render(<ApiKeyForm monthNtd={0} />);
    expect(await screen.findByText("已設定")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "移除金鑰" }));
    await waitFor(() => expect(apiKey.clear).toHaveBeenCalled());
    expect(await screen.findByText("尚未設定")).toBeInTheDocument();
    expect(router.refresh).toHaveBeenCalled();
  });
});
