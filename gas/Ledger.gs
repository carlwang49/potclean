// ---------- Ledger (Google Sheet given by the SHEET_ID script property) ----------

const DEBT_SHEET = 'Debts';
const PAYMENT_SHEET = 'Payments';
const DEBT_FIELDS = [
  'id', 'chatId', 'creditorId', 'creditorName', 'debtorId', 'debtorName',
  'amount', 'balance', 'interest', 'monthlyRate', 'since', 'note',
  'createdAt', 'dueDate', 'status', 'deleteRequestedBy',
];
const PAYMENT_FIELDS = ['id', 'debtId', 'chatId', 'amount', 'paidAt', 'recordedBy'];
const OPEN = 'open';
const PAID = 'paid';
const DELETED = 'deleted';
const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

let ledgerCache = null;

/** Open the sheet once per execution and load every debt. */
function ledger() {
  if (ledgerCache) return ledgerCache;
  const sheetId = PROPS.getProperty('SHEET_ID');
  if (!sheetId) throw new Error('Script property SHEET_ID is not set');
  const ss = SpreadsheetApp.openById(sheetId);
  const debtSheet = ensureSheet(ss, DEBT_SHEET, DEBT_FIELDS);
  const paymentSheet = ensureSheet(ss, PAYMENT_SHEET, PAYMENT_FIELDS);
  const rows = debtSheet.getDataRange().getValues().slice(1);
  const debts = rows.map((row, i) => toDebt(row, i + 2)).filter((d) => d.id);
  ledgerCache = { debtSheet: debtSheet, paymentSheet: paymentSheet, debts: debts };
  return ledgerCache;
}

function ensureSheet(ss, name, fields) {
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(fields);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function toDebt(row, rowNumber) {
  const d = {};
  DEBT_FIELDS.forEach((f, i) => (d[f] = row[i]));
  ['id', 'amount', 'balance', 'interest', 'monthlyRate'].forEach((f) => (d[f] = Number(d[f]) || 0));
  ['chatId', 'creditorId', 'creditorName', 'debtorId', 'debtorName', 'note', 'status', 'deleteRequestedBy']
    .forEach((f) => (d[f] = String(d[f] || '')));
  d.since = new Date(d.since);
  d.createdAt = new Date(d.createdAt);
  d.dueDate = d.dueDate instanceof Date ? formatDate(d.dueDate) : String(d.dueDate || '');
  d._row = rowNumber;
  return d;
}

/** Keep user-typed text from being read as a formula by Sheets. */
function safeText(s) {
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function fromDebt(d) {
  return DEBT_FIELDS.map((f) => {
    const v = d[f];
    if (f === 'dueDate') return v ? "'" + v : '';
    if (['creditorName', 'debtorName', 'note'].includes(f)) return safeText(v || '');
    return v === undefined || v === null ? '' : v;
  });
}

function saveDebt(d) {
  ledger().debtSheet.getRange(d._row, 1, 1, DEBT_FIELDS.length).setValues([fromDebt(d)]);
}

// ---------- Dates ----------

function formatDate(date) {
  return Utilities.formatDate(date, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function today() {
  return formatDate(new Date());
}

/** Days from today to a yyyy-MM-dd date (negative if it is in the past). */
function daysUntil(ymdText) {
  const toUtc = (s) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  return Math.round((toUtc(ymdText) - toUtc(today())) / 86400000);
}

function isOverdue(d) {
  return Boolean(d.dueDate) && daysUntil(d.dueDate) < 0;
}

function isDueSoon(d) {
  return Boolean(d.dueDate) && daysUntil(d.dueDate) >= 0 && daysUntil(d.dueDate) <= 3;
}

// ---------- Debts ----------

/** Roll whole 30-day periods of simple interest into d.interest. Returns true if d changed. */
function accrue(d, now) {
  if (!d.monthlyRate || d.status !== OPEN) return false;
  const months = Math.floor((now - d.since.getTime()) / MONTH_MS);
  if (months <= 0) return false;
  d.interest = Math.round((d.interest + (d.balance * d.monthlyRate * months) / 100) * 100) / 100;
  d.since = new Date(d.since.getTime() + months * MONTH_MS);
  return true;
}

function owedAmount(d) {
  return d.balance + d.interest;
}

/** Unpaid debts (in one chat, or in every chat if chatId is omitted), with interest brought up to date. */
function openDebts(chatId) {
  const now = Date.now();
  return ledger().debts.filter((d) => d.status === OPEN && (!chatId || d.chatId === chatId)).map((d) => {
    if (accrue(d, now)) saveDebt(d);
    return d;
  });
}

function findOpenDebt(chatId, id) {
  return openDebts(chatId).find((d) => d.id === id) || null;
}

/** creditor / debtor are { id, name }. opts is { rate, due, note }. */
function addDebt(chatId, creditor, debtor, amount, opts) {
  const L = ledger();
  const now = new Date();
  const d = {
    id: L.debts.reduce((max, x) => Math.max(max, x.id), 0) + 1,
    chatId: chatId,
    creditorId: creditor.id,
    creditorName: creditor.name,
    debtorId: debtor.id,
    debtorName: debtor.name,
    amount: amount,
    balance: amount,
    interest: 0,
    monthlyRate: opts.rate || 0,
    since: now,
    note: opts.note || '',
    createdAt: now,
    dueDate: opts.due || '',
    status: OPEN,
    deleteRequestedBy: '',
  };
  L.debtSheet.appendRow(fromDebt(d));
  d._row = L.debtSheet.getLastRow();
  L.debts.push(d);
  return d;
}

/**
 * Record that debtor paid creditor `amount`. It pays off the oldest debts first, interest before principal.
 * Returns { applied, remaining, extra, hasInterest }.
 */
function repay(chatId, creditor, debtor, amount, recordedBy) {
  const L = ledger();
  const debts = openDebts(chatId)
    .filter((d) => d.creditorId === creditor.id && d.debtorId === debtor.id)
    .sort((a, b) => a.createdAt - b.createdAt || a.id - b.id);
  const now = new Date();
  let left = amount;
  let applied = 0;
  debts.forEach((d) => {
    if (left < 0.005) return;
    const pay = Math.min(left, owedAmount(d));
    const toInterest = Math.min(pay, d.interest);
    d.interest -= toInterest;
    d.balance -= pay - toInterest;
    if (owedAmount(d) < 0.5) {
      d.balance = 0;
      d.interest = 0;
      d.status = PAID;
    }
    d.creditorName = creditor.name;
    d.debtorName = debtor.name;
    saveDebt(d);
    L.paymentSheet.appendRow([L.paymentSheet.getLastRow(), d.id, chatId, pay, now, recordedBy]);
    left -= pay;
    applied += pay;
  });
  const stillOpen = debts.filter((d) => d.status === OPEN);
  return {
    applied: applied,
    remaining: stillOpen.reduce((sum, d) => sum + owedAmount(d), 0),
    extra: applied > 0 ? left : 0,
    hasInterest: stillOpen.some((d) => d.monthlyRate > 0),
  };
}

function removeDebt(d) {
  d.status = DELETED;
  d.deleteRequestedBy = '';
  saveDebt(d);
}

function setDeleteRequest(d, userId) {
  d.deleteRequestedBy = userId || '';
  saveDebt(d);
}
