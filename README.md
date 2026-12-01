# Potclean LINE Bot

A LINE group-chat bot based on Potclean (ポットクリン), the little interest counter from Knuckle's Nen ability "A Hundred-Fold Return" in *Hunter × Hunter*.
Borrow money from it with a keyword and it adds 10% interest every 10 seconds; owe too much and you go bankrupt.

The bot replies in Traditional Chinese, so the commands below are in Chinese.

## Commands

| Message | What it does |
|---|---|
| Contains `波特克林` (Potclean) | Random catchphrase |
| `借 100` | Borrow 100; interest starts accruing |
| `還 100` | Repay 100; Potclean disappears once you are paid off |
| `查帳` | Show your current debt |
| `利息` / `規則` | Explain the rules |
| `說明` | List the commands |
| `幫 @someone 還 100` | Repay on a friend's behalf (Apps Script version only) |
| `排行榜` | Debt leaderboard for the group (Apps Script version only) |
| Contains `拿酷魯` (Knuckle) / `取立人` (Toritaten) | Character-specific lines (Apps Script version only) |

Every other message is ignored, so the bot does not flood the group.

## Two versions

| | Python (`app.py`, `potclean.py`) | Google Apps Script (`gas/Code.gs`) |
|---|---|---|
| Hosting | Your own server / Render / ngrok | Google Apps Script (free, never sleeps) |
| Ledger storage | In memory; cleared on restart | Script Properties; survives redeploys |
| Mentions user names | No | Yes |
| Help a friend repay, leaderboard, reminders | No | Yes |

### Settings

| Name | Default | Meaning |
|---|---|---|
| `INTEREST_INTERVAL` | `10` | Seconds between each 10% interest step |
| `BANKRUPT_LIMIT` | `10000` | Debt above this means bankruptcy |
| `BANKRUPT_DURATION` | `1800` | Seconds a bankrupt user cannot borrow |
| `REMIND_HOURS` | `6` | Hours between debt reminders (Apps Script only; 1/2/4/6/8/12) |

Python reads them from environment variables (`.env`); Apps Script reads them from Script Properties.

## Create the LINE channel (both versions)

1. In the [LINE Developers Console](https://developers.line.biz/console/), create a Provider → **Messaging API channel**
2. On the channel page:
   - **Basic settings**: copy the **Channel secret**
   - **Messaging API** tab: issue a **Channel access token (long-lived)**
   - Turn on **Allow bot to join group chats** (under Account settings in LINE Official Account Manager)
   - Turn off auto-reply messages and turn on webhooks

## Python version

### Run locally

```bash
cp .env.example .env   # fill in the secret and token
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python app.py
```

In another terminal run `ngrok http 5000`, set `https://xxxx.ngrok-free.app/callback` as the channel's **Webhook URL**, and click **Verify**.
Add the bot as a friend with the QR code on the Messaging API tab, then invite it to a group; it greets everyone when it joins.

### Deploy

ngrok is only for testing. `render.yaml` deploys the bot to [Render](https://render.com) with `gunicorn app:app`; set `LINE_CHANNEL_SECRET` and `LINE_CHANNEL_ACCESS_TOKEN` in the Render dashboard.
Other hosts (Railway, Cloud Run, …) work the same way. The ledger lives in memory, so run only **one worker**.

## Google Apps Script version

1. Create a project at https://script.google.com, paste all of `gas/Code.gs` into `Code.gs` (replacing its contents), and save
2. **Project Settings (gear icon) → Script Properties**, add:
   - `LINE_CHANNEL_ACCESS_TOKEN`: your channel access token
   - `WEBHOOK_KEY`: a random string of your choice
3. **Deploy → New deployment**, type **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
   - The first time, Google asks for authorization: click **Advanced → Go to (unsafe)** to allow it (it is your own script)
4. Copy the web app URL, append `?key=<your WEBHOOK_KEY>`, and set it as the LINE **Webhook URL**:
   ```
   https://script.google.com/macros/s/xxxxxxxx/exec?key=<your WEBHOOK_KEY>
   ```
5. Turn on **Use webhook** and invite the bot to a group

### Debt reminders

Select `setupReminder` in the editor toolbar and click **Run** once. The bot then posts the debt leaderboard to every group with open loans every `REMIND_HOURS` hours. Run `stopReminder` to turn it off.
Reminders are push messages, so they count against your official account's free monthly message quota.

### Notes

- LINE's **Verify** button may report an error (Apps Script answers with a 302 redirect), but real messages work; just test in LINE
- To update the code, use **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy** so the URL stays the same; **New deployment** creates a new URL
- Apps Script cannot read LINE's signature header, so the `?key=` parameter is what stops strangers from calling your webhook. Keep the URL private
