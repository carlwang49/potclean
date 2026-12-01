/**
 * Potclean (ポットクリン) LINE Bot — a debt tracker for LINE groups, in Potclean's voice.
 *
 * Script Properties (Project Settings → Script Properties):
 *   LINE_CHANNEL_ACCESS_TOKEN  required
 *   WEBHOOK_KEY                required; any random string, the Webhook URL must include ?key=<this>
 *   SHEET_ID                   required; ID of the Google Sheet used as the ledger
 *   REMIND_EVERY               optional; 24 (default) or 12 — hours between debt reminders
 *   REMIND_AT                  optional; hour of day (0-23) for the reminder, default 20
 *
 * After deploying, run `setup` once from the editor: it authorizes the script,
 * creates the ledger sheets, removes the old toy data and starts the reminders.
 * Run `setupReminder` again after changing REMIND_EVERY / REMIND_AT.
 */

const PROPS = PropertiesService.getScriptProperties();

// ---------- LINE webhook ----------

function doPost(e) {
  // Apps Script cannot read the X-Line-Signature header, so a key in the URL is used to reject non-LINE requests
  if (!e || !e.parameter || e.parameter.key !== PROPS.getProperty('WEBHOOK_KEY')) {
    return ContentService.createTextOutput('forbidden');
  }
  const body = JSON.parse(e.postData.contents);
  (body.events || []).forEach(handleEvent);
  return ContentService.createTextOutput('OK');
}

function doGet() {
  return ContentService.createTextOutput('Potclean is keeping the books~');
}

function handleEvent(event) {
  if (event.type === 'join' || event.type === 'follow') {
    reply(event.replyToken, JOIN_TEXT);
    return;
  }
  if (event.type !== 'message' || event.message.type !== 'text') return;
  const src = event.source;
  const ctx = {
    chatId: src.groupId || src.roomId || src.userId,
    userId: src.userId,
    text: event.message.text,
    mention: event.message.mention,
  };
  let result;
  try {
    result = withLock(() => handleText(ctx));
  } catch (err) {
    console.error('handleText failed', err && err.stack ? err.stack : err);
    result = ERROR_TEXT;
  }
  if (result) reply(event.replyToken, result);
}

// ---------- LINE API ----------

function lineApi(path, payload) {
  const options = {
    method: payload ? 'post' : 'get',
    headers: { Authorization: 'Bearer ' + PROPS.getProperty('LINE_CHANNEL_ACCESS_TOKEN') },
    muteHttpExceptions: true,
  };
  if (payload) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(payload);
  }
  const res = UrlFetchApp.fetch('https://api.line.me' + path, options);
  if (res.getResponseCode() >= 300) {
    console.error('LINE API error', path, res.getResponseCode(), res.getContentText());
  }
  return res;
}

/** Turn a reply (a string, a message object, or an array of them) into LINE message objects. */
function toMessages(result) {
  return [].concat(result).map((m) => (typeof m === 'string' ? { type: 'text', text: m } : m));
}

function reply(replyToken, result) {
  lineApi('/v2/bot/message/reply', { replyToken: replyToken, messages: toMessages(result) });
}

function push(to, result) {
  lineApi('/v2/bot/message/push', { to: to, messages: toMessages(result) });
}

/**
 * A text message that really @-mentions userId (the user gets notified).
 * The text must start with "{u}", which LINE replaces with the mention.
 */
function mentionMessage(text, userId) {
  // In textV2, literal braces must be doubled
  const escaped = '{u}' + text.slice(3).replace(/\{/g, '{{').replace(/\}/g, '}}');
  return {
    type: 'textV2',
    text: escaped,
    substitution: { u: { type: 'mention', mentionee: { type: 'user', userId: userId } } },
  };
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** Get the user's display name in this chat (cached for 6 hours); falls back to "某人" (someone). */
function getName(chatId, userId) {
  const cache = CacheService.getScriptCache();
  const cacheKey = 'name:' + chatId + ':' + userId;
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  let path = '/v2/bot/profile/' + userId;
  if (chatId.startsWith('C')) path = `/v2/bot/group/${chatId}/member/${userId}`;
  else if (chatId.startsWith('R')) path = `/v2/bot/room/${chatId}/member/${userId}`;
  try {
    const res = lineApi(path);
    if (res.getResponseCode() === 200) {
      const name = JSON.parse(res.getContentText()).displayName;
      cache.put(cacheKey, name, 21600);
      return name;
    }
  } catch (err) {
    console.warn('getName failed', err);
  }
  return '某人';
}

// ---------- Debt reminders (time-driven trigger) ----------

/** Post the list of unpaid debts to every chat that has any. */
function sendReminders() {
  withLock(() => {
    const byChat = {};
    openDebts().forEach((d) => {
      (byChat[d.chatId] = byChat[d.chatId] || []).push(d);
    });
    Object.keys(byChat).forEach((chatId) => {
      const debts = byChat[chatId];
      let text = '⏰ 波特克林催債時間！\n' + boardText(debts);
      text += '\n' + (debts.some(isOverdue) ? pick(OVERDUE_LINES) : pick(NAG_LINES));
      push(chatId, text);
    });
  });
}

/** Run from the editor to (re)start reminders using REMIND_EVERY / REMIND_AT. */
function setupReminder() {
  stopReminder();
  const every = Number(PROPS.getProperty('REMIND_EVERY')) === 12 ? 12 : 24;
  const at = Number(PROPS.getProperty('REMIND_AT') || 20);
  const hours = every === 12 ? [at % 12, (at % 12) + 12] : [at];
  hours.forEach((h) => {
    ScriptApp.newTrigger('sendReminders').timeBased().everyDays(1).atHour(h).create();
  });
  console.log('Reminders set for ' + hours.map((h) => h + ':00').join(' and ') + ' every day');
}

/** Run from the editor to stop reminders. */
function stopReminder() {
  ScriptApp.getProjectTriggers()
    .filter((tr) => ['sendReminders', 'remindDebtors'].includes(tr.getHandlerFunction()))
    .forEach((tr) => ScriptApp.deleteTrigger(tr));
}

/** Leftover trigger handler from the toy version: removes its own trigger. */
function remindDebtors() {
  stopReminder();
}

// ---------- One-time setup ----------

/** Run once from the editor after deploying this version. */
function setup() {
  ledger(); // creates the sheets if needed
  clearToyData();
  setupReminder();
  console.log('Setup done');
}

/** Remove the old toy-version loans from Script Properties. */
function clearToyData() {
  Object.keys(PROPS.getProperties())
    .filter((key) => key.startsWith('loan:') || key.startsWith('bankrupt:'))
    .forEach((key) => PROPS.deleteProperty(key));
}
