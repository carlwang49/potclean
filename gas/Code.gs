/**
 * Potclean (ポットクリン) LINE Bot — Google Apps Script version
 *
 * Rules (based on "A Hundred-Fold Return" from the original manga):
 * - After borrowing, 10% compound interest is added every INTEREST_INTERVAL seconds
 *   (in the manga it is 10% every 10 seconds)
 * - Once the debt exceeds BANKRUPT_LIMIT you go bankrupt, Toritaten appears, and you
 *   cannot borrow for a while (in the manga you lose your Nen for 30 days)
 * - Repay everything and Potclean disappears
 *
 * Script Properties (Project Settings → Script Properties):
 *   LINE_CHANNEL_ACCESS_TOKEN  required
 *   WEBHOOK_KEY                required; any random string, the Webhook URL must include ?key=<this>
 *   INTEREST_INTERVAL / BANKRUPT_LIMIT / BANKRUPT_DURATION  optional (seconds / amount / seconds)
 *   REMIND_HOURS               optional; reminder interval in hours (1/2/4/6/8/12, default 6)
 *
 * Debt reminders: select setupReminder in the editor toolbar and click Run once to enable;
 * run stopReminder to disable.
 */

const PROPS = PropertiesService.getScriptProperties();
const INTEREST_RATE = 0.1;
const INTEREST_INTERVAL = Number(PROPS.getProperty('INTEREST_INTERVAL') || 10);
const BANKRUPT_LIMIT = Number(PROPS.getProperty('BANKRUPT_LIMIT') || 10000);
const BANKRUPT_DURATION = Number(PROPS.getProperty('BANKRUPT_DURATION') || 1800);
const REMIND_HOURS = Number(PROPS.getProperty('REMIND_HOURS') || 6);

const CATCHPHRASES = [
  '噗～我是波特克林！負責幫拿酷魯大人計算利息的喔！',
  '時間到～！利息又多一成囉！',
  '借了就要還，這是天經地義的事情！',
  '我會一直跟著你，直到你還清為止喔～',
  '利息不會等人的！每 10 秒就漲一成！',
  '天上不知唯我獨損～拿酷魯大人的能力超可怕的！',
  '想擺脫我？很簡單，把錢還清就好啦！',
];

const KNUCKLE_LINES = [
  '拿酷魯大人雖然看起來很兇，其實超級溫柔的喔！',
  '被拿酷魯大人的拳頭打到，就等於跟他借了氣喔～利息開始算囉！',
  '拿酷魯大人最討厭欺負弱小的傢伙了！',
  '拿酷魯大人的念能力是「天上不知唯我獨損」，我就是負責記帳的！',
];

const TORITATEN_LINES = [
  '取立人只會在破產的時候出現……你不會想見到它的。',
  '被取立人抓到的話，30 天都沒辦法用念喔！好可怕～',
  '我平常很可愛，可是欠款一爆表……就會變成取立人喔。',
];

const HELP_TEXT =
  '噗～我是波特克林！指令如下：\n' +
  '・波特克林：叫我出來\n' +
  '・借 100：向拿酷魯大人借款\n' +
  '・還 100：還款\n' +
  '・幫 @某人 還 100：幫朋友還錢\n' +
  '・查帳：看看你現在欠多少\n' +
  '・排行榜：看誰欠最多\n' +
  '・利息：規則說明\n' +
  `※ 每 ${INTEREST_INTERVAL} 秒利息 +10%，欠款超過 ${BANKRUPT_LIMIT} 就破產！`;

const RULES_TEXT =
  '【天上不知唯我獨損】\n' +
  `借出的那一刻起，我就會黏在你身上，每 ${INTEREST_INTERVAL} 秒利息加一成（複利喔～）。\n` +
  `欠款超過 ${BANKRUPT_LIMIT} 就破產，取立人會登場！\n` +
  '全部還清的話，我就會乖乖消失～';

const JOIN_TEXT = '噗～大家好！我是波特克林！\n有人想跟拿酷魯大人借錢嗎？輸入「說明」看看怎麼玩吧～';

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
  return ContentService.createTextOutput('Potclean is counting interest~');
}

function handleEvent(event) {
  if (event.type === 'join' || event.type === 'follow') {
    reply(event.replyToken, JOIN_TEXT);
    return;
  }
  if (event.type !== 'message' || event.message.type !== 'text') return;
  const src = event.source;
  const chatId = src.groupId || src.roomId || src.userId;
  const text = withLock(() => handleText(chatId, src.userId, event.message.text, event.message.mention));
  if (text) reply(event.replyToken, text);
}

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
  return UrlFetchApp.fetch('https://api.line.me' + path, options);
}

function reply(replyToken, text) {
  lineApi('/v2/bot/message/reply', { replyToken: replyToken, messages: [{ type: 'text', text: text }] });
}

function push(to, text) {
  lineApi('/v2/bot/message/push', { to: to, messages: [{ type: 'text', text: text }] });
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

// ---------- Ledger (stored in Script Properties, key is loan:<chatId>:<userId>) ----------

function now() {
  return Date.now() / 1000;
}

function loanKey(chatId, userId) {
  return `loan:${chatId}:${userId}`;
}

function bankruptKey(chatId, userId) {
  return `bankrupt:${chatId}:${userId}`;
}

function loadLoan(chatId, userId) {
  const raw = PROPS.getProperty(loanKey(chatId, userId));
  return raw ? JSON.parse(raw) : null; // { principal, since, name }
}

function saveLoan(chatId, userId, loan) {
  if (loan) PROPS.setProperty(loanKey(chatId, userId), JSON.stringify(loan));
  else PROPS.deleteProperty(loanKey(chatId, userId));
}

function fmt(n) {
  return Math.round(n).toLocaleString('en-US');
}

/** Roll accrued interest into the principal. Returns the current loan, or null. */
function settle(chatId, userId, t) {
  const loan = loadLoan(chatId, userId);
  if (!loan) return null;
  const periods = Math.floor((t - loan.since) / INTEREST_INTERVAL);
  if (periods > 0) {
    loan.principal *= Math.pow(1 + INTEREST_RATE, periods);
    loan.since += periods * INTEREST_INTERVAL;
    saveLoan(chatId, userId, loan);
  }
  return loan;
}

function bankruptText(name, amount) {
  return (
    `嗶嗶嗶——！${name} 的欠款 ${fmt(amount)} 超過上限 ${fmt(BANKRUPT_LIMIT)} 了！\n` +
    '宣告破產！！取立人登場～\n' +
    `接下來 ${Math.floor(BANKRUPT_DURATION / 60)} 分鐘都沒辦法再借了喔！`
  );
}

/** Declare bankruptcy if the debt is over the limit; returns true if so. */
function goBankruptIfOver(chatId, userId, loan, t) {
  if (!loan || loan.principal <= BANKRUPT_LIMIT) return false;
  saveLoan(chatId, userId, null);
  PROPS.setProperty(bankruptKey(chatId, userId), String(t + BANKRUPT_DURATION));
  return true;
}

/** Bankruptcy check: returns a message if the user just went bankrupt or is still in the cooldown. */
function checkBankrupt(chatId, userId, loan, t, name) {
  if (goBankruptIfOver(chatId, userId, loan, t)) return bankruptText(name, loan.principal);
  const until = Number(PROPS.getProperty(bankruptKey(chatId, userId)) || 0);
  if (until && t < until) {
    const mins = Math.max(1, Math.ceil((until - t) / 60));
    return `${name} 已經破產了～還要再等約 ${mins} 分鐘才能重新借款喔！`;
  }
  if (until) PROPS.deleteProperty(bankruptKey(chatId, userId));
  return null;
}

function borrow(chatId, userId, amount) {
  const t = now();
  const name = getName(chatId, userId);
  const loan = settle(chatId, userId, t);
  const msg = checkBankrupt(chatId, userId, loan, t, name);
  if (msg) return msg;
  if (loan) {
    loan.principal += amount;
    loan.name = name;
    saveLoan(chatId, userId, loan);
    return `${name} 還要借？好喔～追加 ${fmt(amount)}，現在總共欠 ${fmt(loan.principal)}！利息繼續算喔～`;
  }
  saveLoan(chatId, userId, { principal: amount, since: t, name: name });
  return (
    `成交！借給 ${name} ${fmt(amount)}～\n` +
    `從現在開始，每 ${INTEREST_INTERVAL} 秒利息 +10%！我會一直跟著你喔！噗～`
  );
}

/** payerId repays on behalf of targetId; if they are the same, the user is repaying their own loan. */
function repay(chatId, payerId, targetId, amount) {
  const t = now();
  const helping = payerId !== targetId;
  const targetName = getName(chatId, targetId);
  const payerName = helping ? getName(chatId, payerId) : targetName;
  const loan = settle(chatId, targetId, t);
  const msg = checkBankrupt(chatId, targetId, loan, t, targetName);
  if (msg) return msg;
  if (!loan) {
    return helping ? `${targetName} 現在沒有欠錢喔，不用幫忙還～` : `${targetName} 你又沒有欠錢，還什麼還啦～`;
  }
  const who = helping ? `${payerName} 幫 ${targetName}` : targetName;
  if (amount >= loan.principal - 0.5) {
    const change = amount - loan.principal;
    saveLoan(chatId, targetId, null);
    const extra = change >= 1 ? `（多給的 ${fmt(change)} 就當小費囉～）` : '';
    const thanks = helping ? '真是好朋友～' : '謝謝惠顧～';
    return `${who} 全額還清！${thanks}那我就先消失囉！噗咻～${extra}`;
  }
  loan.principal -= amount;
  saveLoan(chatId, targetId, loan);
  return `${who} 還了 ${fmt(amount)}！還剩 ${fmt(loan.principal)}，利息還在跑喔～`;
}

function status(chatId, userId) {
  const t = now();
  const name = getName(chatId, userId);
  const loan = settle(chatId, userId, t);
  const msg = checkBankrupt(chatId, userId, loan, t, name);
  if (msg) return msg;
  if (!loan) return `${name} 現在沒有欠款，乾乾淨淨的～`;
  return (
    `${name} 目前欠款：${fmt(loan.principal)}\n` +
    `距離破產上限 ${fmt(BANKRUPT_LIMIT)} 還有 ${fmt(BANKRUPT_LIMIT - loan.principal)}，快點還喔～`
  );
}

/** Settle every loan in a chat, and bankrupt anyone over the limit along the way. */
function collectBoard(chatId, allProps) {
  const t = now();
  const prefix = `loan:${chatId}:`;
  const debtors = [];
  const bankrupts = [];
  Object.keys(allProps).forEach((key) => {
    if (!key.startsWith(prefix)) return;
    const userId = key.slice(prefix.length);
    const loan = settle(chatId, userId, t);
    const name = loan.name || getName(chatId, userId);
    if (goBankruptIfOver(chatId, userId, loan, t)) bankrupts.push(name);
    else debtors.push({ name: name, debt: loan.principal });
  });
  debtors.sort((a, b) => b.debt - a.debt);
  return { debtors: debtors, bankrupts: bankrupts };
}

function formatBoard(board) {
  const medals = ['🥇', '🥈', '🥉'];
  const lines = board.debtors
    .slice(0, 10)
    .map((d, i) => `${medals[i] || `${i + 1}.`} ${d.name}：${fmt(d.debt)}`);
  if (board.bankrupts.length) {
    lines.push(`💀 剛剛破產，被取立人帶走：${board.bankrupts.join('、')}`);
  }
  return lines.join('\n');
}

function leaderboard(chatId) {
  const board = collectBoard(chatId, PROPS.getProperties());
  if (!board.debtors.length && !board.bankrupts.length) return '目前沒有人欠錢，大家都好乖～';
  return '📜 欠款排行榜\n' + formatBoard(board);
}

// ---------- Debt reminders (time-driven trigger) ----------

function remindDebtors() {
  withLock(() => {
    const allProps = PROPS.getProperties();
    const chatIds = {};
    Object.keys(allProps).forEach((key) => {
      if (key.startsWith('loan:')) chatIds[key.split(':')[1]] = true;
    });
    Object.keys(chatIds).forEach((chatId) => {
      const board = collectBoard(chatId, allProps);
      if (!board.debtors.length && !board.bankrupts.length) return;
      let text = '⏰ 波特克林催債時間！\n' + formatBoard(board);
      if (board.debtors.length) text += '\n利息還在跑喔～快點還錢！';
      push(chatId, text);
    });
  });
}

/** Run once from the editor to send reminders every REMIND_HOURS hours. */
function setupReminder() {
  stopReminder();
  ScriptApp.newTrigger('remindDebtors').timeBased().everyHours(REMIND_HOURS).create();
}

/** Run once from the editor to stop reminders. */
function stopReminder() {
  ScriptApp.getProjectTriggers()
    .filter((tr) => tr.getHandlerFunction() === 'remindDebtors')
    .forEach((tr) => ScriptApp.deleteTrigger(tr));
}

// ---------- Command parsing ----------

const AMOUNT = '\\s*(\\d+(?:\\.\\d+)?)';

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

/** Return a reply for the message, or null for unrelated messages (so the bot stays quiet in groups). */
function handleText(chatId, userId, text, mention) {
  text = text.trim();
  let m;
  if ((m = text.match(new RegExp('^借' + AMOUNT + '$')))) {
    const amount = Number(m[1]);
    return amount > 0 ? borrow(chatId, userId, amount) : '借 0 是要借什麼啦～';
  }
  if ((m = text.match(new RegExp('^還' + AMOUNT + '$')))) {
    const amount = Number(m[1]);
    return amount > 0 ? repay(chatId, userId, userId, amount) : '還 0 是在開玩笑嗎～';
  }
  if ((m = text.match(new RegExp('^幫[\\s\\S]*還' + AMOUNT + '$')))) {
    const amount = Number(m[1]);
    if (!(amount > 0)) return '還 0 是在開玩笑嗎～';
    const target = ((mention && mention.mentionees) || []).find(
      (x) => x.type === 'user' && !x.isSelf && x.userId
    );
    if (!target) return '我看不出來你要幫誰還耶～請用 LINE 的 @ 標記對方喔！';
    return repay(chatId, userId, target.userId, amount);
  }
  if (['查帳', '欠多少', '帳單'].includes(text)) return status(chatId, userId);
  if (['排行榜', '欠款排行', '排行'].includes(text)) return leaderboard(chatId);
  if (['利息', '規則'].includes(text)) return RULES_TEXT;
  if (['說明', 'help', '指令'].includes(text)) return HELP_TEXT;
  if (['拿酷魯', 'ナックル', 'Knuckle', 'knuckle'].some((k) => text.includes(k))) return pick(KNUCKLE_LINES);
  if (['取立人', 'トリタテン'].some((k) => text.includes(k))) return pick(TORITATEN_LINES);
  if (['波特克林', 'ポットクリン', 'Potclean', 'potclean'].some((k) => text.includes(k))) return pick(CATCHPHRASES);
  return null;
}
