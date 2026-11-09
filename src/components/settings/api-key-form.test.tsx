import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannerBridge } from "@/lib/desktop-bridge";
import { ApiKeyForm } from "./api-key-form";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const win = window as unknown as { planner?: PlannerBridge };

function fakeBridge(initialSet: boolean) {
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
    render(<ApiKeyForm />);
    expect(
      await screen.findByText("API 金鑰只能在桌面版設定"),
    ).toBeInTheDocument();
  });

  it("shows 尚未設定 when no key is stored", async () => {
    fakeBridge(false);
    render(<ApiKeyForm />);
    expect(await screen.findByText("尚未設定")).toBeInTheDocument();
  });

  it("uses a password input that is not autofilled", async () => {
    fakeBridge(false);
    render(<ApiKeyForm />);
    const input = await screen.findByLabelText("DeepSeek API 金鑰");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "off");
  });

  it("saves the typed key, clears the input, shows 已設定 and refreshes", async () => {
    const apiKey = fakeBridge(false);
    const user = userEvent.setup();
    render(<ApiKeyForm />);
    const input = await screen.findByLabelText("DeepSeek API 金鑰");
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
    render(<ApiKeyForm />);
    await user.type(await screen.findByLabelText("DeepSeek API 金鑰"), "x");
    await user.click(screen.getByRole("button", { name: "儲存" }));
    expect(await screen.findByText("金鑰格式不正確")).toBeInTheDocument();
    expect(screen.getByText("尚未設定")).toBeInTheDocument();
  });

  it("clears the key with 移除金鑰", async () => {
    const apiKey = fakeBridge(true);
    const user = userEvent.setup();
    render(<ApiKeyForm />);
    expect(await screen.findByText("已設定")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "移除金鑰" }));
    await waitFor(() => expect(apiKey.clear).toHaveBeenCalled());
    expect(await screen.findByText("尚未設定")).toBeInTheDocument();
    expect(router.refresh).toHaveBeenCalled();
  });
});
