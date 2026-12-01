"""Potclean (ポットクリン) catchphrases and the "A Hundred-Fold Return" lending logic.

Pure logic with no LINE dependency, so it can be tested on its own.
Rules (based on the original manga):
- After borrowing, 10% compound interest is added every INTEREST_INTERVAL seconds
  (in the manga it is 10% every 10 seconds)
- Once the debt exceeds BANKRUPT_LIMIT you go bankrupt, Toritaten appears, and you
  cannot borrow for a while (in the manga you lose your Nen for 30 days)
- Repay everything and Potclean disappears
"""

import math
import os
import random
import re
import time
from dataclasses import dataclass

INTEREST_RATE = 0.10
INTEREST_INTERVAL = int(os.getenv("INTEREST_INTERVAL", "10"))  # seconds
BANKRUPT_LIMIT = int(os.getenv("BANKRUPT_LIMIT", "10000"))
BANKRUPT_DURATION = int(os.getenv("BANKRUPT_DURATION", "1800"))  # seconds

CATCHPHRASES = [
    "噗～我是波特克林！負責幫拿酷魯大人計算利息的喔！",
    "時間到～！利息又多一成囉！",
    "借了就要還，這是天經地義的事情！",
    "我會一直跟著你，直到你還清為止喔～",
    "利息不會等人的！每 10 秒就漲一成！",
    "天上不知唯我獨損～拿酷魯大人的能力超可怕的！",
    "想擺脫我？很簡單，把錢還清就好啦！",
]

HELP_TEXT = (
    "噗～我是波特克林！指令如下：\n"
    "・波特克林：叫我出來\n"
    "・借 100：向拿酷魯大人借款\n"
    "・還 100：還款\n"
    "・查帳：看看你現在欠多少\n"
    "・利息：規則說明\n"
    f"※ 每 {INTEREST_INTERVAL} 秒利息 +10%，欠款超過 {BANKRUPT_LIMIT} 就破產！"
)

RULES_TEXT = (
    "【天上不知唯我獨損】\n"
    f"借出的那一刻起，我就會黏在你身上，每 {INTEREST_INTERVAL} 秒利息加一成（複利喔～）。\n"
    f"欠款超過 {BANKRUPT_LIMIT} 就破產，取立人會登場！\n"
    "全部還清的話，我就會乖乖消失～"
)


@dataclass
class Loan:
    principal: float
    since: float  # time interest was last settled

    def debt(self, now: float) -> float:
        periods = int((now - self.since) // INTEREST_INTERVAL)
        return self.principal * (1 + INTEREST_RATE) ** periods


class Ledger:
    """Ledger keyed by (chat id, user id). Kept in memory, so it is cleared on restart."""

    def __init__(self, clock=time.time):
        self.clock = clock
        self.loans: dict[tuple[str, str], Loan] = {}
        self.bankrupt_until: dict[tuple[str, str], float] = {}

    def _settle(self, key, now) -> Loan | None:
        """Roll accrued interest into the principal. Returns the current loan, or None."""
        loan = self.loans.get(key)
        if loan is None:
            return None
        periods = int((now - loan.since) // INTEREST_INTERVAL)
        loan.principal = loan.debt(now)
        loan.since += periods * INTEREST_INTERVAL
        return loan

    def _check_bankrupt(self, key, now) -> str | None:
        loan = self.loans.get(key)
        if loan and loan.principal > BANKRUPT_LIMIT:
            del self.loans[key]
            self.bankrupt_until[key] = now + BANKRUPT_DURATION
            return (
                f"嗶嗶嗶——！欠款 {loan.principal:,.0f} 超過上限 {BANKRUPT_LIMIT:,} 了！\n"
                "宣告破產！！取立人登場～\n"
                f"接下來 {BANKRUPT_DURATION // 60} 分鐘你都沒辦法再借了喔！"
            )
        until = self.bankrupt_until.get(key)
        if until and now < until:
            mins = max(1, math.ceil((until - now) / 60))
            return f"你已經破產了～還要再等約 {mins} 分鐘才能重新借款喔！"
        return None

    def borrow(self, key, amount: float) -> str:
        now = self.clock()
        self._settle(key, now)
        if msg := self._check_bankrupt(key, now):
            return msg
        loan = self.loans.get(key)
        if loan:
            loan.principal += amount
            return f"還要借？好喔～追加 {amount:,.0f}，現在總共欠 {loan.principal:,.0f}！利息繼續算喔～"
        self.loans[key] = Loan(principal=amount, since=now)
        return (
            f"成交！借出 {amount:,.0f}～\n"
            f"從現在開始，每 {INTEREST_INTERVAL} 秒利息 +10%！我會一直跟著你喔！噗～"
        )

    def repay(self, key, amount: float) -> str:
        now = self.clock()
        self._settle(key, now)
        if msg := self._check_bankrupt(key, now):
            return msg
        loan = self.loans.get(key)
        if loan is None:
            return "你又沒有欠錢，還什麼還啦～"
        if amount >= loan.principal - 0.5:
            change = amount - loan.principal
            del self.loans[key]
            extra = f"（多給的 {change:,.0f} 就當小費囉～）" if change >= 1 else ""
            return f"全額還清！謝謝惠顧～那我就先消失囉！噗咻～{extra}"
        loan.principal -= amount
        return f"收到 {amount:,.0f}！還剩 {loan.principal:,.0f}，利息還在跑喔～"

    def status(self, key) -> str:
        now = self.clock()
        self._settle(key, now)
        if msg := self._check_bankrupt(key, now):
            return msg
        loan = self.loans.get(key)
        if loan is None:
            return "你現在沒有欠款，乾乾淨淨的～"
        return (
            f"目前欠款：{loan.principal:,.0f}\n"
            f"距離破產上限 {BANKRUPT_LIMIT:,} 還有 {BANKRUPT_LIMIT - loan.principal:,.0f}，快點還喔～"
        )


AMOUNT_RE = r"\s*(\d+(?:\.\d+)?)"


def handle_text(ledger: Ledger, key, text: str) -> str | None:
    """Return a reply for the message, or None for unrelated messages (so the bot stays quiet in groups)."""
    text = text.strip()
    if m := re.fullmatch(r"借" + AMOUNT_RE, text):
        amount = float(m.group(1))
        return ledger.borrow(key, amount) if amount > 0 else "借 0 是要借什麼啦～"
    if m := re.fullmatch(r"還" + AMOUNT_RE, text):
        amount = float(m.group(1))
        return ledger.repay(key, amount) if amount > 0 else "還 0 是在開玩笑嗎～"
    if text in ("查帳", "欠多少", "帳單"):
        return ledger.status(key)
    if text in ("利息", "規則"):
        return RULES_TEXT
    if text in ("說明", "help", "指令"):
        return HELP_TEXT
    if any(k in text for k in ("波特克林", "ポットクリン", "Potclean", "potclean")):
        return random.choice(CATCHPHRASES)
    return None


JOIN_TEXT = "噗～大家好！我是波特克林！\n有人想跟拿酷魯大人借錢嗎？輸入「說明」看看怎麼玩吧～"
