import {
  errorLabel,
  noticeLabel,
  phaseLabel,
  refuseLabel,
  toolLabel,
  toolSuffix,
} from "./agent-labels";

describe("toolLabel", () => {
  it.each([
    ["read", "讀取檔案"],
    ["edit", "寫入檔案"],
    ["delete", "刪除檔案"],
    ["move", "移動檔案"],
    ["search", "搜尋"],
    ["execute", "執行指令"],
    ["fetch", "讀取網頁"],
    ["think", "思考"],
    ["other", "使用工具"],
    ["switch_mode", "使用工具"],
  ] as const)("kind %s → %s", (kind, label) => {
    expect(toolLabel({ kind, plannerTool: null })).toBe(label);
  });

  it("an unknown kind → 使用工具", () => {
    expect(toolLabel({ kind: "launch" as never, plannerTool: null })).toBe(
      "使用工具",
    );
  });

  it.each([
    ["get_today", "查看今天"],
    ["get_week", "查看日曆"],
    ["list_inbox", "查看待安排"],
    ["get_item", "查看事項"],
    ["find_free_slots", "找空檔"],
    ["create_item_draft", "建立草稿"],
    ["split_item_draft", "拆成步驟"],
    ["complete_step", "標記步驟完成"],
    ["propose_changes", "提出日曆變更"],
  ])("planner tool %s → %s", (plannerTool, label) => {
    expect(toolLabel({ kind: "other", plannerTool })).toBe(label);
  });

  it("an unknown planner tool → 使用工具", () => {
    expect(toolLabel({ kind: "other", plannerTool: "drop_tables" })).toBe(
      "使用工具",
    );
  });
});

describe("toolSuffix", () => {
  it.each([
    ["running", "…"],
    ["failed", "（失敗）"],
    ["refused", "（已拒絕）"],
    ["done", ""],
  ] as const)("%s → %j", (status, suffix) => {
    expect(toolSuffix(status)).toBe(suffix);
  });
});

describe("refuseLabel", () => {
  it.each([
    ["protected", "會動到 AI日曆 自己的檔案"],
    ["agent-config", "AI 代理的設定檔不能寫入"],
    ["outside", "只能存到工作區、桌面、文件或下載資料夾"],
    ["install", "AI 代理不安裝程式"],
    ["system", "會改動系統設定"],
    ["download-run", "會下載並執行程式"],
    ["subexpression", "AI 代理無法執行含 $(…) 的指令"],
    ["recursive-delete", "會刪除工作區以外的資料夾"],
    ["too-long", "指令太長，無法讓你確認"],
    ["unsupported", "不支援的動作"],
  ] as const)("%s → %s", (reason, label) => {
    expect(refuseLabel(reason)).toBe(label);
  });
});

describe("phaseLabel", () => {
  it.each([
    ["thinking", 3, "思考中…（3 秒）"],
    ["working", 12, "思考中…（12 秒）"],
    ["preparing-command", 7, "準備執行指令…（7 秒）"],
    ["waiting-for-you", 40, "等你決定…"],
  ] as const)("%s at %i s → %s", (phase, s, label) => {
    expect(phaseLabel(phase, s)).toBe(label);
  });
});

describe("noticeLabel and errorLabel", () => {
  it.each([
    ["restarted", "AI 代理重新啟動了，它不記得之前的對話。"],
    [
      "quarantined",
      "工作區裡的 .gemini 設定資料夾可能讓程式自動執行，已移到 AI日曆 的隔離資料夾。",
    ],
    ["cancelled", "已停止"],
  ] as const)("notice %s", (code, label) => {
    expect(noticeLabel(code)).toBe(label);
  });

  it.each([
    ["bad_key", "Gemini API 金鑰無效"],
    ["no_credit", "Gemini API 額度已用完，請到 Google AI Studio 確認帳單"],
    ["no_key", "尚未設定 Gemini API 金鑰"],
    ["unavailable", "AI 暫時無法回應，請稍後再試"],
    [
      "quarantine_failed",
      "工作區裡的 .gemini 資料夾無法移開，請先把它移出「AI日曆工作區」再試一次。",
    ],
  ] as const)("error %s", (code, label) => {
    expect(errorLabel(code)).toBe(label);
  });
});
