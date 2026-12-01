# 波特克林 LINE Bot

《獵人》拿酷魯「天上不知唯我獨損」裡負責算利息的波特克林（ポットクリン / Potclean）。
在群組裡用關鍵字跟它借錢，它會每 10 秒幫你加 10% 利息，欠太多就破產。

## 指令

| 輸入 | 效果 |
|---|---|
| 包含「波特克林」 | 隨機台詞 |
| `借 100` | 借款，開始計息 |
| `還 100` | 還款，還清後波特克林消失 |
| `查帳` | 看目前欠款 |
| `利息` / `規則` | 規則說明 |
| `說明` | 指令列表 |
| `幫 @某人 還 100` | 幫朋友還錢（僅 Apps Script 版） |
| `排行榜` | 群組欠款排行（僅 Apps Script 版） |
| 包含「拿酷魯」/「取立人」 | 專屬台詞（僅 Apps Script 版） |

其他訊息一律不回，所以不會在群組裡洗版。Python 版的帳本存在記憶體，重啟就清空；Apps Script 版會保存。

Apps Script 版另外會在回覆中叫出使用者的名字，並可開啟定時催債：在編輯器上方選 `setupReminder` 按「執行」一次即可（每 `REMIND_HOURS` 小時推播一次，預設 6；選 `stopReminder` 執行可停用）。主動推播會用到官方帳號每月的免費訊息額度。

## 設定步驟

1. 到 [LINE Developers Console](https://developers.line.biz/console/) 建立 Provider → **Messaging API channel**
2. 在 channel 頁面：
   - Basic settings 取得 **Channel secret**
   - Messaging API 頁籤發行 **Channel access token (long-lived)**
   - 打開 **Allow bot to join group chats**（在 LINE Official Account Manager 的「帳號設定」中）
   - 關閉「自動回應訊息」，開啟 Webhook
3. 本機啟動：
   ```bash
   cp .env.example .env   # 填入 secret 和 token
   python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
   .venv/bin/python app.py
   ```
4. 另開終端機：`ngrok http 5000`，把 `https://xxxx.ngrok-free.app/callback` 填到 channel 的 **Webhook URL**，按 Verify
5. 用 Messaging API 頁籤的 QR code 加 bot 為好友，再到群組「邀請」它加入，它會自動打招呼

## 部署到雲端

ngrok 只適合測試。長期使用可部署到 Render / Railway / Cloud Run 等，
啟動指令用 `gunicorn app:app`（需另外 `pip install gunicorn`），並設定相同的環境變數。
注意：帳本在記憶體中，請只開 1 個 worker。

## 部署到 Google Apps Script（免費、不會休眠）

程式在 `gas/Code.gs`，功能與 Python 版相同，帳本存在 Apps Script 的「指令碼屬性」裡，重新部署也不會清空。

1. 到 https://script.google.com 建立新專案，把 `gas/Code.gs` 整份貼進 `程式碼.gs`（取代原內容），存檔
2. 左側 **專案設定（齒輪）→ 指令碼屬性**，新增：
   - `LINE_CHANNEL_ACCESS_TOKEN`：你的 Channel access token
   - `WEBHOOK_KEY`：自己想一串亂碼，例如 `你自訂的亂碼`
3. 右上 **部署 → 新增部署作業**，類型選「網頁應用程式」
   - 執行身分：**我**
   - 誰可以存取：**所有人**
   - 第一次會要求授權，按「進階 → 前往（不安全）」允許即可（這是你自己的程式）
4. 複製網頁應用程式網址，在後面加上 `?key=你的WEBHOOK_KEY`，填到 LINE 的 Webhook URL：
   ```
   https://script.google.com/macros/s/xxxxxxxx/exec?key=你的WEBHOOK_KEY
   ```
5. 開啟 **Use webhook**，邀 bot 進群組

注意：
- 按 LINE 的 **Verify** 可能顯示錯誤（Apps Script 會回 302 轉址），但實際傳訊息是正常的，直接在 LINE 測試即可
- 之後改程式要到 **部署 → 管理部署作業 → 編輯（鉛筆）→ 版本選「新版本」→ 部署**，網址才會維持不變；若「新增部署作業」會產生新網址
- Apps Script 讀不到 LINE 的簽章 header，所以用 `?key=` 防止別人亂打你的 webhook，網址請勿外流
