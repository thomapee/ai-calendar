import { render, screen, within } from "@testing-library/react";
import { PrivacyNotice } from "./privacy-notice";

vi.mock("@/app/actions/agent", () => ({ acknowledgeAgentNotice: vi.fn() }));

const LINES = [
  "AI 代理使用 Google Gemini。你的訊息、它讀到的檔案與網頁內容（包括工作區裡的圖片）都會傳送給 Google 處理。",
  "請使用已啟用付費的 Gemini API 金鑰：免費額度的內容可能被 Google 用來改善服務。每次對話都會用掉你的額度。",
  "AI 代理可以執行指令、讀取這台電腦上你能開啟的任何檔案，也能連上網路，所以網頁內容可能影響它的行為，它讀到的內容也可能被它送出去。",
  "在「AI日曆工作區」裡寫檔案不會問你；要存到桌面、文件或下載資料夾時會先問你；AI 代理的設定檔一律拒絕；會改動東西的指令執行前會先問你。",
  "你的 API 金鑰不會交給 AI 代理。",
];

describe("PrivacyNotice", () => {
  it("renders exactly the five lines, then the button", () => {
    render(<PrivacyNotice onAcknowledged={() => {}} />);
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(LINES);
    expect(
      screen.getByRole("button", { name: "我了解，開啟 AI 代理" }),
    ).toBeInTheDocument();
  });

  it("never names DeepSeek", () => {
    const { container } = render(<PrivacyNotice onAcknowledged={() => {}} />);
    expect(container.textContent).not.toMatch(/deepseek/i);
  });
});
