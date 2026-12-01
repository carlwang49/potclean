import os

from dotenv import load_dotenv
from flask import Flask, abort, request
from linebot.v3 import WebhookHandler
from linebot.v3.exceptions import InvalidSignatureError
from linebot.v3.messaging import (
    ApiClient,
    Configuration,
    MessagingApi,
    ReplyMessageRequest,
    TextMessage,
)
from linebot.v3.webhooks import FollowEvent, JoinEvent, MessageEvent, TextMessageContent

from potclean import JOIN_TEXT, Ledger, handle_text

load_dotenv()

configuration = Configuration(access_token=os.environ["LINE_CHANNEL_ACCESS_TOKEN"])
handler = WebhookHandler(os.environ["LINE_CHANNEL_SECRET"])
ledger = Ledger()

app = Flask(__name__)


def reply(reply_token: str, text: str) -> None:
    with ApiClient(configuration) as api_client:
        MessagingApi(api_client).reply_message(
            ReplyMessageRequest(reply_token=reply_token, messages=[TextMessage(text=text)])
        )


def chat_id(source) -> str:
    return getattr(source, "group_id", None) or getattr(source, "room_id", None) or source.user_id


@app.post("/callback")
def callback():
    signature = request.headers.get("X-Line-Signature", "")
    body = request.get_data(as_text=True)
    try:
        handler.handle(body, signature)
    except InvalidSignatureError:
        abort(400)
    return "OK"


@app.get("/")
def health():
    return "Potclean is counting interest~"


@handler.add(MessageEvent, message=TextMessageContent)
def on_text(event):
    key = (chat_id(event.source), event.source.user_id)
    text = handle_text(ledger, key, event.message.text)
    if text:
        reply(event.reply_token, text)


@handler.add(JoinEvent)
def on_join(event):
    reply(event.reply_token, JOIN_TEXT)


@handler.add(FollowEvent)
def on_follow(event):
    reply(event.reply_token, JOIN_TEXT)


if __name__ == "__main__":
    app.run(port=int(os.getenv("PORT", "5000")))
