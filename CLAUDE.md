# AI日曆

- 需求只來自 `docs/vision.md`，只有擁有者能改。`docs/spec.md` 是 Claude 對它的解讀，修改前要先經過擁有者核可。兩者都沒提到的東西不做；已經存在的，傾向刪除。不擅自增加沒有意義的設計、按鈕或功能；需要新元素時先問擁有者。
- 文件只寫重點，只寫要做的事，不列不做的事。
- 新增或修改文件（包括這份、agent 提示詞和技能）時，先給擁有者大綱，同意後才寫全文。commit 不用等擁有者同意。
- 程式、註解和 commit 訊息用英文。其他文件、學生在 app 裡看到的文字和回覆擁有者，都用繁體中文（台灣用語）。

## 架構

實作細節寫在程式碼和註解裡；這裡只寫程式看不出來的設計理由。

- 所有修改都經過 `src/main/actions/`。學生的介面和 AI 的工具呼叫同一組函式，所以 AI 能做學生能做的事，改動也都能復原。
- 只有主程序碰檔案、資料和網路；畫面端只透過 `window.api`。
- 資料是一個 JSON 檔，整份放在記憶體。課程和作業的資料夾跟著資料改名或建立，不會被刪除。
- 用 Electron 是因為 AI agent 套件 Pi 需要 Node。Windows 沒有 bash、grep、find，所以 AI 的指令一律用 PowerShell。
- 內建 Python 只給 AI 讀寫 Office 檔和 PDF 用。
- AI 的 PowerShell 在 Microsoft MXC 的容器裡執行，只碰得到工作資料夾。金鑰雖然有加密，同一個 Windows 使用者的程式都解得開，所以只能讓 AI 根本碰不到 app 的資料。不支援 MXC 的 Windows 改成直接執行，只靠檢查指令文字。

## 開發

- `pnpm test` 用 Electron 內建的 Node 跑：MXC 需要比系統裝的更新的 Node，也和 app 實際執行的環境一致。
- 在 Claude 桌面版裡執行的工具，看到的 `%APPDATA%` 可能是 Claude 自己保存的副本，不是 app 真正寫入的資料夾。要確認 app 的資料時，請擁有者在 app 裡看，不要只憑工具讀到的檔案下結論。
