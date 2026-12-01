// ---------- Command parsing ----------

const AMOUNT = '(\\d[\\d,]*(?:\\.\\d+)?)\\s*(?:元|塊)?';

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function fmt(n) {
  return Math.round(n).toLocaleString('en-US');
}

/**
 * Return the reply for a message (a string, a LINE message object, or an array of them),
 * or null for unrelated messages so the bot stays quiet in groups.
 * Commands must start with "/" (or the full-width "／"); character lines work without it.
 */
function handleText(ctx) {
  const raw = ctx.text.trim();
  if (/^[\/／]/.test(raw)) return handleCommand(ctx);
  if (['拿酷魯', 'ナックル', 'Knuckle', 'knuckle'].some((k) => raw.includes(k))) return pick(KNUCKLE_LINES);
  if (['取立人', 'トリタテン'].some((k) => raw.includes(k))) return pick(TORITATEN_LINES);
  if (['波特克林', 'ポットクリン', 'Potclean', 'potclean'].some((k) => raw.includes(k))) return pick(CATCHPHRASES);
  return null;
}

function handleCommand(ctx) {
  const text = stripMentions(ctx.text, ctx.mention)
    .trim()
    .replace(/^[\/／]/, '')
    .replace(/\s+/g, ' ')
    .trim();
  let m;
  if ((m = text.match(new RegExp('^欠我 ?' + AMOUNT + '(.*)$')))) return addDebtCommand(ctx, true, m[1], m[2]);
  if ((m = text.match(new RegExp('^我欠 ?' + AMOUNT + '(.*)$')))) return addDebtCommand(ctx, false, m[1], m[2]);
  if ((m = text.match(new RegExp('^還我 ?' + AMOUNT + '$')))) return repayCommand(ctx, true, m[1]);
  if ((m = text.match(new RegExp('^我還 ?' + AMOUNT + '$')))) return claimRepaidCommand(ctx, m[1]);
  if ((m = text.match(/^刪除 ?#?(\d+)$/))) return deleteCommand(ctx, Number(m[1]));
  if ((m = text.match(/^同意(?:刪除)? ?#?(\d+)$/))) return answerDeleteCommand(ctx, Number(m[1]), true);
  if ((m = text.match(/^拒絕(?:刪除)? ?#?(\d+)$/))) return answerDeleteCommand(ctx, Number(m[1]), false);
  if (text === '催') return nagCommand(ctx);
  if (['查帳', '欠多少', '帳單'].includes(text)) return statusCommand(ctx);
  if (['帳本', '排行榜', '排行', '欠款排行'].includes(text)) return boardCommand(ctx);
  if (['利息', '規則'].includes(text)) return RULES_TEXT;
  if (['說明', 'help', '指令'].includes(text)) return HELP_TEXT;
  return '我看不懂這個指令耶～打「/說明」看看怎麼用吧！';
}

// ---------- Mentions ----------

/** Remove the "@name" parts from the text so the command can be parsed. */
function stripMentions(text, mention) {
  const list = ((mention && mention.mentionees) || []).slice().sort((a, b) => b.index - a.index);
  list.forEach((x) => {
    text = text.slice(0, x.index) + ' ' + text.slice(x.index + x.length);
  });
  return text;
}

/** The one other user mentioned in the message, as { id } or { error }. */
function mentionedUser(ctx) {
  const list = ((ctx.mention && ctx.mention.mentionees) || []).filter((x) => x.type === 'user' && !x.isSelf);
  if (!list.length) return { error: '要用 LINE 的 @ 標記對方喔！例如「/欠我 @小明 500」' };
  if (list.length > 1) return { error: '一次只能跟一個人記帳喔～' };
  if (!list[0].userId) return { error: '我看不到對方的 LINE 帳號耶～請對方先加我為好友，再試一次！' };
  if (list[0].userId === ctx.userId) return { error: '自己跟自己借錢是在幹嘛啦～' };
  return { id: list[0].userId };
}

function person(chatId, userId) {
  return { id: userId, name: getName(chatId, userId) };
}

/** Resolve who is the creditor and who is the debtor. senderIsCreditor: "@B 欠我" / "@B 還我". */
function parties(ctx, senderIsCreditor) {
  const other = mentionedUser(ctx);
  if (other.error) return other;
  const me = person(ctx.chatId, ctx.userId);
  const them = person(ctx.chatId, other.id);
  return senderIsCreditor ? { creditor: me, debtor: them } : { creditor: them, debtor: me };
}

// ---------- Options: 月息 / 期限 / note ----------

function parseOptions(rest) {
  let rate = 0;
  let due = '';
  let bad = false;
  let note = rest.replace(/月息 ?(\d+(?:\.\d+)?) ?%?/, (_, r) => {
    rate = Number(r);
    return ' ';
  });
  note = note.replace(/期限 ?(?:(\d{4})[\/\-.])?(\d{1,2})[\/\-.](\d{1,2})/, (_, y, mo, d) => {
    due = parseDue(y, Number(mo), Number(d));
    if (!due) bad = true;
    return ' ';
  });
  if (bad) return { error: '期限的日期怪怪的喔～請用「期限 12/31」或「期限 2027/1/31」' };
  return { rate: rate, due: due, note: note.replace(/\s+/g, ' ').trim() };
}

/** Turn y/m/d into yyyy-MM-dd. Without a year, the next such date from today is used. */
function parseDue(y, m, d) {
  const t = today();
  let year = y ? Number(y) : Number(t.slice(0, 4));
  let s = validDate(year, m, d) ? ymd(year, m, d) : '';
  if (!y && s && s < t) s = validDate(year + 1, m, d) ? ymd(year + 1, m, d) : '';
  return s;
}

function validDate(y, m, d) {
  const x = new Date(Date.UTC(y, m - 1, d));
  return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
}

function ymd(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function shortDate(s) {
  return s.slice(0, 4) === today().slice(0, 4) ? `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}` : s.replace(/-/g, '/');
}

function parseAmount(s) {
  return Number(s.replace(/,/g, ''));
}

// ---------- Formatting ----------

/** "500（晚餐，含利息 5）期限 12/31 ⚠️逾期" */
function debtDetail(d) {
  const extras = [];
  if (d.note) extras.push(d.note);
  if (d.monthlyRate) extras.push(`月息 ${d.monthlyRate}%`);
  if (d.interest >= 0.5) extras.push(`含利息 ${fmt(d.interest)}`);
  let s = fmt(owedAmount(d));
  if (extras.length) s += `（${extras.join('，')}）`;
  if (d.dueDate) s += ` 期限 ${shortDate(d.dueDate)}`;
  if (isOverdue(d)) s += ' ⚠️逾期';
  else if (isDueSoon(d)) s += ' ⏳快到期';
  if (d.deleteRequestedBy) s += ' 🗑️刪除申請中';
  return s;
}

/** Net amount between each pair of people, largest first, then overdue / due-soon debts. */
function boardText(debts) {
  const names = {};
  const pairs = {};
  debts.forEach((d) => {
    names[d.creditorId] = d.creditorName;
    names[d.debtorId] = d.debtorName;
    const [a, b] = [d.debtorId, d.creditorId].sort();
    const p = (pairs[a + '|' + b] = pairs[a + '|' + b] || { a: a, b: b, net: 0, overdue: false });
    p.net += d.debtorId === a ? owedAmount(d) : -owedAmount(d);
    p.overdue = p.overdue || isOverdue(d);
  });
  const medals = ['🥇', '🥈', '🥉'];
  const lines = Object.keys(pairs)
    .map((k) => pairs[k])
    .filter((p) => Math.abs(p.net) >= 0.5)
    .sort((x, y) => Math.abs(y.net) - Math.abs(x.net))
    .slice(0, 20)
    .map((p, i) => {
      const [debtor, creditor] = p.net > 0 ? [p.a, p.b] : [p.b, p.a];
      return `${medals[i] || `${i + 1}.`} ${names[debtor]} → ${names[creditor]}：${fmt(Math.abs(p.net))}${p.overdue ? ' ⚠️' : ''}`;
    });
  const urgent = debts.filter((d) => isOverdue(d) || isDueSoon(d));
  if (urgent.length) {
    lines.push('', '【快到期／逾期】');
    urgent.forEach((d) => lines.push(`#${d.id} ${d.debtorName} 欠 ${d.creditorName} ${debtDetail(d)}`));
  }
  return lines.join('\n');
}

// ---------- Commands ----------

function addDebtCommand(ctx, senderIsCreditor, amountText, rest) {
  const amount = parseAmount(amountText);
  if (!(amount > 0)) return '借 0 是要借什麼啦～';
  const p = parties(ctx, senderIsCreditor);
  if (p.error) return p.error;
  const opts = parseOptions(rest);
  if (opts.error) return opts.error;
  const d = addDebt(ctx.chatId, p.creditor, p.debtor, amount, opts);
  return `噗～記下來了！\n#${d.id} ${d.debtorName} 欠 ${d.creditorName} ${debtDetail(d)}\n我會一直盯著的喔～`;
}

/** Only the creditor records repayments: "/還我 @B 200". */
function repayCommand(ctx, senderIsCreditor, amountText) {
  const amount = parseAmount(amountText);
  if (!(amount > 0)) return '還 0 是在開玩笑嗎～';
  const p = parties(ctx, senderIsCreditor);
  if (p.error) return p.error;
  const r = repay(ctx.chatId, p.creditor, p.debtor, amount, ctx.userId);
  if (!r.applied) return `${p.debtor.name} 沒有欠 ${p.creditor.name} 錢喔，還什麼還啦～`;
  let text = `收到！${p.debtor.name} 還了 ${p.creditor.name} ${fmt(r.applied)}～`;
  if (r.remaining < 0.5) text += '\n全額還清！謝謝惠顧～那我就先消失囉！噗咻～';
  else text += `\n還欠 ${fmt(r.remaining)}，${r.hasInterest ? '利息還在跑喔～' : '繼續加油喔～'}`;
  if (r.extra >= 0.5) text += `\n（多的 ${fmt(r.extra)} 我沒記喔～只欠這麼多而已）`;
  return text;
}

/** "/我還 @A 200" from the debtor is not recorded; it asks the creditor to confirm with "/還我". */
function claimRepaidCommand(ctx, amountText) {
  const amount = parseAmount(amountText);
  if (!(amount > 0)) return '還 0 是在開玩笑嗎～';
  const p = parties(ctx, false);
  if (p.error) return p.error;
  const debts = openDebts(ctx.chatId).filter((d) => d.creditorId === p.creditor.id && d.debtorId === p.debtor.id);
  if (!debts.length) return `${p.debtor.name} 沒有欠 ${p.creditor.name} 錢喔，還什麼還啦～`;
  const total = debts.reduce((sum, d) => sum + owedAmount(d), 0);
  return mentionMessage(
    `{u} ${p.debtor.name} 說還了你 ${fmt(amount)}（總共欠 ${fmt(total)}）～\n` +
      `收到錢的話，請打「/還我 @${p.debtor.name} ${fmt(amount).replace(/,/g, '')}」幫他記下來喔！\n` +
      '（@ 要從清單點選；還款要收款人記才算數）',
    p.creditor.id
  );
}

function deleteCommand(ctx, id) {
  const d = findOpenDebt(ctx.chatId, id);
  if (!d) return `找不到 #${id} 這筆帳耶～（可能已經還清或刪掉了）`;
  if (ctx.userId === d.creditorId) {
    removeDebt(d);
    return `#${id} 刪掉了～就當沒這回事！`;
  }
  if (ctx.userId !== d.debtorId) return `#${id} 跟你沒關係喔，只有 ${d.creditorName} 或 ${d.debtorName} 可以處理～`;
  setDeleteRequest(d, ctx.userId);
  return mentionMessage(
    `{u} ${d.debtorName} 說這筆帳記錯了，想刪掉：\n#${id} ${d.debtorName} 欠 ${d.creditorName} ${debtDetail(d)}\n回「/同意 #${id}」或「/拒絕 #${id}」吧！`,
    d.creditorId
  );
}

function answerDeleteCommand(ctx, id, approve) {
  const d = findOpenDebt(ctx.chatId, id);
  if (!d) return `找不到 #${id} 這筆帳耶～（可能已經還清或刪掉了）`;
  if (ctx.userId !== d.creditorId) return `只有 ${d.creditorName} 可以決定要不要刪 #${id} 喔～`;
  if (!d.deleteRequestedBy) return `#${id} 沒有人申請刪除喔～要刪的話直接「/刪除 #${id}」就好`;
  if (approve) {
    removeDebt(d);
    return `${d.creditorName} 同意了，#${id} 刪掉囉～`;
  }
  setDeleteRequest(d, '');
  return mentionMessage(`{u} ${d.creditorName} 說 #${id} 沒記錯喔～乖乖還錢吧！`, d.debtorId);
}

function nagCommand(ctx) {
  const other = mentionedUser(ctx);
  if (other.error) return other.error;
  const debts = openDebts(ctx.chatId).filter((d) => d.creditorId === ctx.userId && d.debtorId === other.id);
  if (!debts.length) return `${getName(ctx.chatId, other.id)} 沒有欠你錢喔～`;
  const total = debts.reduce((sum, d) => sum + owedAmount(d), 0);
  const lines = debts.map((d) => `#${d.id} ${debtDetail(d)}`);
  const ending = debts.some(isOverdue) ? pick(OVERDUE_LINES) : pick(NAG_LINES);
  return mentionMessage(
    `{u} ⏰ 波特克林來催債了！\n你欠 ${getName(ctx.chatId, ctx.userId)} ${fmt(total)}：\n${lines.join('\n')}\n${ending}`,
    other.id
  );
}

function statusCommand(ctx) {
  const name = getName(ctx.chatId, ctx.userId);
  const debts = openDebts(ctx.chatId).filter((d) => d.creditorId === ctx.userId || d.debtorId === ctx.userId);
  if (!debts.length) return `${name} 現在沒有任何帳，乾乾淨淨的～`;
  const iOwe = debts.filter((d) => d.debtorId === ctx.userId);
  const owedToMe = debts.filter((d) => d.creditorId === ctx.userId);
  const lines = [`📒 ${name} 的帳`];
  if (iOwe.length) {
    lines.push('【你欠別人】');
    iOwe.forEach((d) => lines.push(`#${d.id} 欠 ${d.creditorName} ${debtDetail(d)}`));
  }
  if (owedToMe.length) {
    lines.push('【別人欠你】');
    owedToMe.forEach((d) => lines.push(`#${d.id} ${d.debtorName} 欠你 ${debtDetail(d)}`));
  }
  // Net amount with people who are on both sides
  const both = iOwe.map((d) => d.creditorId).filter((id) => owedToMe.some((d) => d.debtorId === id));
  const netLines = [...new Set(both)].map((id) => {
    const net =
      owedToMe.filter((d) => d.debtorId === id).reduce((s, d) => s + owedAmount(d), 0) -
      iOwe.filter((d) => d.creditorId === id).reduce((s, d) => s + owedAmount(d), 0);
    const other = owedToMe.find((d) => d.debtorId === id).debtorName;
    if (Math.abs(net) < 0.5) return `和 ${other} 互不相欠`;
    return net > 0 ? `${other} 淨欠你 ${fmt(net)}` : `你淨欠 ${other} ${fmt(-net)}`;
  });
  if (netLines.length) lines.push('【抵銷後】', ...netLines);
  return lines.join('\n');
}

function boardCommand(ctx) {
  const debts = openDebts(ctx.chatId);
  if (!debts.length) return '目前沒有人欠錢，大家都好乖～';
  return '📜 帳本\n' + boardText(debts);
}
