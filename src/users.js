'use strict';

/* Everyone who has ever used the app, keyed by mobile number.

   Residents never create an account, so the phone number they give for
   updates is the identity. This keeps one row per number and remembers when
   they were first and last in touch, so staff can see who is behind a
   complaint instead of a bare phone number. */

const store = require('./store');
const T = require('./text');

function cleanPhone(phone) {
  return String(phone || '').replace(/\D/g, '').slice(-10);
}

function list() {
  return store.data().users;
}

function find(phone) {
  const phone10 = cleanPhone(phone);
  if (!phone10) return null;
  return list().find((user) => user.phone === phone10) || null;
}

function touch(phone, patch) {
  const phone10 = cleanPhone(phone);
  if (phone10.length !== 10) return null;
  const db = store.data();
  const now = new Date().toISOString();
  let user = db.users.find((item) => item.phone === phone10);
  if (!user) {
    user = {
      phone: phone10,
      firstSeen: now,
      lastSeen: now,
      visits: 0,
      language: 'en',
      ward: null,
      name: null
    };
    db.users.push(user);
  }
  user.lastSeen = now;
  user.visits += 1;
  if (patch && typeof patch === 'object') {
    for (const key of ['language', 'ward', 'name']) {
      if (patch[key]) user[key] = String(patch[key]).slice(0, 80);
    }
  }
  store.save();
  return user;
}

// One row per person, with everything they have asked for attached.
function overview() {
  const db = store.data();
  const byPhone = new Map();

  for (const user of db.users) {
    byPhone.set(user.phone, { ...user, complaints: 0, openComplaints: 0, paid: 0, tickets: [] });
  }

  const rowFor = (phone) => {
    const phone10 = cleanPhone(phone);
    if (!phone10) return null;
    if (!byPhone.has(phone10)) {
      byPhone.set(phone10, {
        phone: phone10,
        firstSeen: null,
        lastSeen: null,
        visits: 0,
        language: 'en',
        ward: null,
        name: null,
        complaints: 0,
        openComplaints: 0,
        paid: 0,
        tickets: []
      });
    }
    return byPhone.get(phone10);
  };

  for (const complaint of db.complaints) {
    const row = rowFor(complaint.phone);
    if (!row) continue;
    row.complaints += 1;
    if (complaint.status !== 'resolved') row.openComplaints += 1;
    if (!row.ward && complaint.ward) row.ward = complaint.ward;
    if (!row.lastSeen || (complaint.createdAt && complaint.createdAt > row.lastSeen)) {
      row.lastSeen = complaint.createdAt || row.lastSeen;
    }
    if (!row.firstSeen || (complaint.createdAt && complaint.createdAt < row.firstSeen)) {
      row.firstSeen = complaint.createdAt || row.firstSeen;
    }
    row.tickets.push(complaint.ticket);
  }

  for (const receipt of db.receipts) {
    const row = rowFor(receipt.phone);
    if (row) row.paid += Number(receipt.total || 0);
  }

  return [...byPhone.values()]
    .map((row) => ({
      ...row,
      firstSeenNice: row.firstSeen ? T.niceDate(T.todayISO(new Date(row.firstSeen))) : '',
      lastSeenNice: row.lastSeen ? T.niceDate(T.todayISO(new Date(row.lastSeen))) : ''
    }))
    .sort((a, b) => String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')));
}

module.exports = { touch, find, list, overview, cleanPhone };
