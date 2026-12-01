# Potclean LINE Bot

A debt tracker for LINE groups, voiced by Potclean (ポットクリン), the little interest counter from Knuckle's Nen ability "A Hundred-Fold Return" in *Hunter × Hunter*.
Group members record who owes whom, Potclean keeps the books in a Google Sheet, and it nags people to pay up.

It runs on Google Apps Script (`gas/`): free and never sleeps. The bot replies in Traditional Chinese, so the commands below are in Chinese.

## Commands

Every command starts with `/` (the full-width `／` works too). `@B` can go anywhere in the message.

| Message | What it does |
|---|---|
| `/欠我 @B 500` | Record that B owes you 500. It counts right away, no confirmation |
| `/我欠 @A 500` | Record that you owe A 500 |
| …`晚餐` `月息 1%` `期限 12/31` | Optional, after the amount: a note, monthly simple interest (added every 30 days), a due date |
| `/還我 @B 200` | Creditor records that B paid back 200. It pays off the oldest debts first, interest before principal |
| `/我還 @A 200` | Debtor says they paid A. Not recorded: it @-mentions A to confirm with `/還我` |
| `/查帳` | What you owe and what you are owed, netted per person |
| `/帳本` | Everyone's unpaid debts in this group, plus overdue / due-soon items |
| `/催 @B` | Potclean @-mentions B with what B owes you |
| `/刪除 #12` | Creditor: delete debt #12. Debtor: ask the creditor to delete it |
| `/同意 #12` / `/拒絕 #12` | Creditor: approve / reject a delete request |
| `/說明` / `/規則` | Help / rules |
| Contains `波特克林`, `拿酷魯`, `取立人` (no `/` needed) | Character lines |

Messages without `/` are ignored (apart from the character lines), so the bot does not jump into normal conversation.
Only the creditor can record a repayment, so a debtor cannot clear a debt on their own.
Mentions must be real LINE @-mentions. If the bot cannot see someone's LINE ID, that person needs to add the bot as a friend first.

## Ledger (Google Sheet)

| Sheet | One row per |
|---|---|
| `Debts` | Debt: who owes whom, original amount, outstanding `balance`, unpaid `interest`, rate, note, due date, `status` (`open` / `paid` / `deleted`) |
| `Payments` | Repayment applied to a debt |

You can open the sheet to check, fix or export anything. Deleted debts are kept with `status = deleted`.

## Reminders

Potclean posts the unpaid list to every group with open debts. Only the bot owner sets the schedule, in Script Properties:

| Name | Default | Meaning |
|---|---|---|
| `REMIND_EVERY` | `24` | `24` = once a day, `12` = twice a day |
| `REMIND_AT` | `20` | Hour of day (0–23). With `12`, it also fires 12 hours later (e.g. 8:00 and 20:00) |

After changing them, run `setupReminder` in the editor. Run `stopReminder` to turn reminders off.
Reminders are push messages: in a group, each one counts once per member against your official account's free monthly quota, so twice a day adds up fast.

## Setup

### 1. Create the LINE channel

1. In the [LINE Developers Console](https://developers.line.biz/console/), create a Provider → **Messaging API channel**
2. On the channel page:
   - **Messaging API** tab: issue a **Channel access token (long-lived)**
   - Turn on **Allow bot to join group chats** (under Account settings in LINE Official Account Manager)
   - Turn off auto-reply messages and turn on webhooks

### 2. Create the ledger sheet

Create an empty Google Sheet. Its ID is the part of the URL between `/d/` and `/edit`.

### 3. Set up Apps Script

1. Create a project at https://script.google.com
2. **Project Settings (gear icon) → Script Properties**, add:
   - `LINE_CHANNEL_ACCESS_TOKEN`: your channel access token
   - `WEBHOOK_KEY`: a random string of your choice
   - `SHEET_ID`: the sheet ID from step 2
3. Upload the code in `gas/`, either with [automatic deployment](#automatic-deployment) or by pasting each file into the editor
4. **Deploy → New deployment**, type **Web app**, execute as **Me**, access **Anyone**
5. In the editor, select `setup` and click **Run**. Google asks for authorization (click **Advanced → Go to (unsafe)**; it is your own script). This creates the sheets and starts the reminders
6. Copy the web app URL, append `?key=<your WEBHOOK_KEY>`, and set it as the LINE **Webhook URL**:
   ```
   https://script.google.com/macros/s/xxxxxxxx/exec?key=<your WEBHOOK_KEY>
   ```
7. Turn on **Use webhook** and invite the bot to a group

## Automatic deployment

`.github/workflows/deploy-gas.yml` deploys `gas/` with [clasp](https://github.com/google/clasp) whenever `main` changes something under `gas/`, and can also be run by hand from the Actions tab. It updates the existing deployment, so the Webhook URL stays the same.

Repository secrets it needs:

| Secret | Value |
|---|---|
| `CLASPRC_JSON` | Contents of `~/.clasprc.json` after `clasp login`. It grants access to all your Apps Script projects; keep it secret |
| `SCRIPT_ID` | Apps Script → Project Settings → Script ID |
| `DEPLOYMENT_ID` | Deploy → Manage deployments → the web app's deployment ID (`AKfy…`) |

If a change needs new permissions (for example, a new Google service), run any function once in the editor after deploying to re-authorize.

## Notes

- LINE's **Verify** button may report an error (Apps Script answers with a 302 redirect), but real messages work; just test in LINE
- When deploying by hand, use **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy** so the URL stays the same
- Apps Script cannot read LINE's signature header, so the `?key=` parameter is what stops strangers from calling your webhook. Keep the URL private
