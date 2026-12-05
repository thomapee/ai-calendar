# AI日曆

給彰師大學生用的 Windows app：以日曆為主介面，內建能幫忙完成作業、並連接 TronClass 的 AI agent。需求見 [願景](docs/vision.md) 和 [規格](docs/spec.md)。absolute slop

## 開發

需要 Node 24 和 pnpm（版本寫在 `package.json`）。

```sh
pnpm install   # 安裝套件
pnpm dev       # 執行 app
pnpm check     # 型別、lint、格式檢查和測試
pnpm python    # 建立讀寫 Office 檔和 PDF 用的內建 Python
pnpm package   # 在 dist/ 產生 Windows 安裝檔
```
