'use strict';

const store = require('./store');
const users = require('./users');
const T = require('./text');

const PENALTY_RATE = 0.02; // 2% of the tax per late month
const PENALTY_MIN = 20;

function cleanPhone(phone) {
  return String(phone || '').replace(/\D/g, '').slice(-10);
}

function penaltyFor(record, todayIso) {
  const today = todayIso || T.todayISO();
  if (record.paid || !record.dueDate) return { daysLate: 0, monthsLate: 0, amount: 0 };
  const daysLate = T.daysBetween(record.dueDate, today);
  if (daysLate <= 0) return { daysLate: 0, monthsLate: 0, amount: 0 };
  const monthsLate = Math.ceil(daysLate / 30);
  const amount = Math.max(PENALTY_MIN, Math.round(record.amount * PENALTY_RATE * monthsLate));
  return { daysLate, monthsLate, amount };
}

function decorate(record, todayIso) {
  const today = todayIso || T.todayISO();
  const penalty = penaltyFor(record, today);
  const daysLeft = record.dueDate ? T.daysBetween(today, record.dueDate) : 0;

  let state = 'paid';
  if (!record.paid) {
    if (daysLeft < 0) state = 'overdue';
    else if (daysLeft <= 7) state = 'due-soon';
    else state = 'upcoming';
  }

  return {
    ...record,
    state,
    daysLeft,
    dueDateNice: record.dueDate ? T.niceDate(record.dueDate) : '',
    penalty,
    // Once paid, show what was actually paid (including any late fee) so the
    // card and the receipt never disagree.
    total: record.paid
      ? (record.totalPaid || record.amount)
      : record.amount + penalty.amount
  };
}

function forPhone(phone, todayIso) {
  const db = store.data();
  const phone10 = cleanPhone(phone);
  if (!phone10) return { found: false, records: [] };
  const records = db.taxRecords
    .filter((item) => item.phone === phone10)
    .map((item) => decorate(item, todayIso));
  if (records.length) users.touch(phone10);
  return { found: records.length > 0, records };
}

function byId(id) {
  return store.data().taxRecords.find((item) => item.id === id) || null;
}

function ownerOf(phone) {
  const db = store.data();
  const phone10 = cleanPhone(phone);
  const record = db.taxRecords.find((item) => item.phone === phone10);
  if (record) return { propertyNo: record.propertyNo, ownerName: record.ownerName };
  return null;
}

// "Simulate reminder day": exactly what the municipal system would push out.
function sendReminders(todayIso, onlyPhone) {
  const db = store.data();
  const today = todayIso || T.todayISO();
  const wanted = onlyPhone ? cleanPhone(onlyPhone) : '';
  const sent = [];

  for (const record of db.taxRecords) {
    if (record.paid) continue;
    if (wanted && record.phone !== wanted) continue;
    const view = decorate(record, today);
    if (view.state !== 'overdue' && view.state !== 'due-soon') continue;

    const body = reminderText(view);
    const at = new Date().toISOString();
    // One reminder per record per day, so a resident tapping twice does not
    // pile up the same message.
    const already = record.reminders.some(
      (item) => item.state === view.state && String(item.at).slice(0, 10) === at.slice(0, 10)
    );
    if (!already) {
      record.reminders.push({ at, channel: 'sms', body, state: view.state });
    }
    sent.push({ phone: record.phone, body, state: view.state, id: record.id, duplicate: already });
  }

  store.save();
  return { today, sent };
}

function reminderText(view) {
  const line = view.taxLabel + ' of Rs ' + view.amount + ' for ' + view.propertyNo;
  if (view.state === 'overdue') {
    return 'Janvaani: ' + line + ' was due on ' + view.dueDateNice + '. ' +
      'Late fee now Rs ' + view.penalty.amount + '. Total Rs ' + view.total + '. ' +
      'Say "pay now" to pay.';
  }
  return 'Janvaani: ' + line + ' is due in ' + view.daysLeft + ' day(s) on ' + view.dueDateNice + '. ' +
    'Say "pay now" to pay.';
}

function pay(id, method) {
  const db = store.data();
  const record = byId(id);
  if (!record) return { ok: false, reason: 'not-found' };
  if (record.paid) {
    const existing = db.receipts.find((item) => item.taxId === id);
    return { ok: true, alreadyPaid: true, receipt: existing };
  }

  const view = decorate(record);
  const receipt = {
    id: 'rcpt_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    taxId: record.id,
    phone: record.phone,
    propertyNo: record.propertyNo,
    ownerName: record.ownerName,
    taxLabel: record.taxLabel,
    amount: record.amount,
    penalty: view.penalty.amount,
    total: view.total,
    method: method || 'UPI (mock)',
    paidAt: new Date().toISOString(),
    reference: 'MUN' + Date.now().toString().slice(-8)
  };

  record.paid = true;
  record.paidAt = receipt.paidAt;
  record.totalPaid = receipt.total;
  db.receipts.unshift(receipt);
  store.save();
  users.touch(record.phone);

  return { ok: true, receipt };
}

function receipts(phone) {
  const db = store.data();
  const phone10 = cleanPhone(phone);
  const rows = phone10
    ? db.receipts.filter((item) => item.phone === phone10)
    : db.receipts;
  return rows;
}

function summary(todayIso) {
  const db = store.data();
  const today = todayIso || T.todayISO();
  let collected = 0;
  let outstanding = 0;
  let overdue = 0;
  for (const record of db.taxRecords) {
    const view = decorate(record, today);
    if (record.paid) collected += record.totalPaid || record.amount;
    else {
      outstanding += view.total;
      if (view.state === 'overdue') overdue += 1;
    }
  }
  return { records: db.taxRecords.length, collected, outstanding, overdue, receipts: db.receipts.length };
}

module.exports = {
  forPhone, byId, pay, receipts, sendReminders, summary, decorate, penaltyFor, cleanPhone, ownerOf
};
