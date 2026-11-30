'use strict';

const store = require('./store');
const users = require('./users');
const T = require('./text');

const PENALTY_RATE = 0.02; // 2% of the tax per late month
const PENALTY_MIN = 20;

// The bills a ward office can raise from the staff console.
const TAX_TYPES = [
  { key: 'property', label: 'Property tax' },
  { key: 'water', label: 'Water tax' },
  { key: 'drainage', label: 'Drainage / sewerage tax' },
  { key: 'other', label: 'Municipal tax' }
];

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

function typeFor(key) {
  const wanted = String(key || '').trim().toLowerCase();
  return TAX_TYPES.find((item) => item.key === wanted) || null;
}

/* A ward clerk raising a bill for a mobile number. The record is stored against
   that number, which is exactly how the resident app finds it again: there is
   no separate account to create. */
function create(input) {
  const data = input && typeof input === 'object' ? input : {};
  const phone = cleanPhone(data.phone);
  if (phone.length !== 10) {
    return { ok: false, error: 'phone', message: 'Enter the 10 digit mobile number this bill is for.' };
  }

  const propertyNo = String(data.propertyNo || '').trim().slice(0, 80);
  if (propertyNo.length < 2) {
    return { ok: false, error: 'property', message: 'Add the property or connection number.' };
  }

  const type = typeFor(data.taxType);
  if (!type) {
    return { ok: false, error: 'taxType', message: 'Choose what kind of tax this is.' };
  }

  const amount = Math.round(Number(data.amount));
  if (!Number.isFinite(amount) || amount < 1 || amount > 10000000) {
    return { ok: false, error: 'amount', message: 'Enter the tax amount in rupees.' };
  }

  const dueDate = String(data.dueDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(Date.parse(dueDate))) {
    return { ok: false, error: 'dueDate', message: 'Choose a due date for this bill.' };
  }

  const ownerName = String(data.ownerName || '').trim().slice(0, 80) || null;
  const now = new Date().toISOString();
  const record = {
    id: 'tax_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    phone,
    propertyNo,
    ownerName,
    taxType: type.key,
    taxLabel: type.label,
    amount,
    dueDate,
    paid: false,
    paidAt: null,
    issuedAt: now,
    issuedBy: 'ward-office',
    reminders: []
  };

  const view = decorate(record);
  const body = billText(view);
  record.reminders.push({ at: now, channel: 'sms', body, state: 'bill' });
  store.data().taxRecords.unshift(record);
  store.save();
  users.touch(phone, ownerName ? { name: ownerName } : null);

  return { ok: true, record: view, sms: body };
}

function billText(view) {
  return 'Janvaani: a ' + view.taxLabel + ' bill of Rs ' + view.amount + ' for ' +
    view.propertyNo + ' has been raised. Due ' + view.dueDateNice + '. Open Janvaani, ' +
    'enter ' + view.phone + ' under "Pay my tax" and pay from your own UPI app.';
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
  TAX_TYPES, create, forPhone, byId, pay, receipts, sendReminders, summary, decorate,
  penaltyFor, cleanPhone, ownerOf
};
