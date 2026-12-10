# AI日曆

給彰師大學生用的 Windows app：以日曆為主介面，內建能幫忙完成作業、並連接 TronClass 的 AI agent。需求見 [願景](docs/vision.md) 和 [規格](docs/spec.md)。absolute slop

## 下載與安裝

### 系統需求

- Windows 10 或 11（64 位元）
- AI：Google Gemini API 金鑰，或用 Antigravity（自己的 Google 帳號）
- 連接 TronClass：彰師大 TronClass 帳號

### 安裝

1. 到 [最新版](https://github.com/thomapee/ai-calendar/releases/latest) 下載 `ai-calendar-setup-<版本>.exe`。
2. 執行安裝檔。安裝檔沒有數位簽章，若 Windows 顯示「Windows 已保護您的電腦」，按「其他資訊」→「仍要執行」。
3. 安裝完成後 AI日曆 會自動開啟，桌面和開始功能表也有捷徑。

### 第一次使用

1. 設定 → AI：貼上 Gemini API 金鑰（在 [Google AI Studio](https://aistudio.google.com/apikey) 取得）。
2. 或在對話旁的模型選 Antigravity：先在 PowerShell 執行下面的指令安裝 Antigravity CLI，第一次使用時會開瀏覽器登入 Google。

   ```powershell
   irm https://antigravity.google/cli/install.ps1 | iex
   ```

3. 設定 → TronClass：輸入帳號和密碼，登入後會自動抓進本學期的課程和作業。

### 更新

設定 → 更新 → 「檢查更新」；有新版時按「更新」，下載完會自動安裝並重新開啟，資料都會保留。也可以下載新版安裝檔直接執行。

### 解除安裝

Windows 設定 → 應用程式 → AI日曆 → 解除安裝。app 的資料會刪除，預設的工作資料夾移到資源回收筒。

## 開發

需要 Node 24 和 pnpm（版本寫在 `package.json`）。

```sh
pnpm install   # 安裝套件
pnpm dev       # 執行 app
pnpm check     # 型別、lint、格式檢查和測試
pnpm python    # 建立讀寫 Office 檔和 PDF 用的內建 Python
pnpm package   # 在 dist/ 產生 Windows 安裝檔
```

發布新版時，把 `dist/` 裡的安裝檔和 `latest.yml` 一起上傳到 GitHub Release，app 的「檢查更新」靠 `latest.yml` 找到新版。
