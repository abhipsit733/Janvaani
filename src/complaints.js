'use strict';

const store = require('./store');
const users = require('./users');
const T = require('./text');

const STATUSES = {
  received: {
    label: 'Received',
    meaning: 'Your complaint is in the municipal system.'
  },
  acknowledged: {
    label: 'Acknowledged',
    meaning: 'The municipal office has seen it.'
  },
  assigned: {
    label: 'Assigned',
    meaning: 'A staff member has been given the job.'
  },
  in_progress: {
    label: 'Work in progress',
    meaning: 'Someone is working on it.'
  },
  resolved: {
    label: 'Resolved',
    meaning: 'The work is reported as done.'
  },
  no_action: {
    label: 'No action yet',
    meaning: 'Nobody has acted on it. This one needs escalation.'
  }
};

const FLOW = ['received', 'acknowledged', 'assigned', 'in_progress', 'resolved'];

const TICKET_WORDS = ['LAMP', 'KITE', 'DRUM', 'RAIN', 'LOTUS', 'TIGER', 'MANGO', 'PEACOCK', 'RIVER', 'BRICK'];

function randomTicket() {
  const word = TICKET_WORDS[Math.floor(Math.random() * TICKET_WORDS.length)];
  const number = String(Math.floor(1000 + Math.random() * 9000));
  return 'JV-' + word + '-' + number;
}

function uniqueTicket() {
  const db = store.data();
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const ticket = randomTicket();
    if (!db.complaints.some((item) => item.ticket === ticket)) return ticket;
  }
  return 'JV-' + Date.now().toString().slice(-6);
}

function nowIso() {
  return new Date().toISOString();
}

function cleanPhone(phone) {
  return String(phone || '').replace(/\D/g, '').slice(-10);
}

function cleanTicket(input) {
  let raw = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  // Accept "JV-LAMP-2917", "jv lamp 2917" and a bare "LAMP 2917".
  if (raw.startsWith('JV')) raw = raw.slice(2);
  const match = raw.match(/^([A-Z]+)(\d{3,6})$/);
  if (match) return 'JV-' + match[1] + '-' + match[2];
  return String(input || '').trim().toUpperCase();
}

function create(fields) {
  const db = store.data();
  const ticket = uniqueTicket();
  const entry = {
    id: 'cmp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    ticket,
    phone: cleanPhone(fields.phone),
    category: fields.category || 'other',
    categoryLabel: fields.categoryLabel || 'Civic problem',
    department: fields.department || 'General',
    urgency: fields.urgency || 'medium',
    location: fields.location,
    landmark: fields.landmark || null,
    ward: fields.ward || null,
    daysOpen: fields.daysOpen || null,
    language: fields.language || 'en',
    transcript: fields.transcript || '',
    status: 'received',
    createdAt: nowIso(),
    timeline: [
      {
        status: 'received',
        note: 'Complaint recorded. Ticket ' + ticket + ' generated.',
        at: nowIso()
      }
    ]
  };
  db.complaints.unshift(entry);
  store.save();
  users.touch(entry.phone, { language: entry.language, ward: entry.ward });
  return entry;
}

function advance(idOrTicket, status, note) {
  const db = store.data();
  const entry = db.complaints.find(
    (item) => item.id === idOrTicket || item.ticket === cleanTicket(idOrTicket)
  );
  if (!entry) return { ok: false, reason: 'missing' };
  if (!STATUSES[status]) return { ok: false, reason: 'status' };
  // Resolved is the end of the line: a closed ticket never reopens, so the
  // history cannot swing back to "No action yet" after the work was done.
  if (entry.status === 'resolved' && status !== 'resolved') {
    return { ok: false, reason: 'closed' };
  }

  entry.status = status;
  entry.updatedAt = nowIso();
  entry.timeline.push({
    status,
    note: note || STATUSES[status].meaning,
    at: nowIso()
  });
  store.save();
  return { ok: true, entry };
}

function lookup(phone, ticketInput) {
  const db = store.data();
  const ticket = cleanTicket(ticketInput);
  const phone10 = cleanPhone(phone);
  const entry = db.complaints.find((item) => item.ticket === ticket);
  if (!entry) return { found: false, reason: 'ticket' };
  // Both phone number and ticket are required. A ticket number alone would let
  // anyone read a neighbour's complaint.
  if (!phone10 || entry.phone !== phone10) return { found: false, reason: 'phone' };
  return { found: true, complaint: decorate(entry) };
}

function decorate(entry) {
  const status = STATUSES[entry.status] || STATUSES.received;
  // Ages are counted in Indian calendar days, not UTC days, so a complaint
  // filed this evening never reads as "1 day old".
  const createdDay = entry.createdAt ? T.todayISO(new Date(entry.createdAt)) : T.todayISO();
  const ageDays = Math.max(0, T.daysBetween(createdDay, T.todayISO()));
  const lastUpdate = entry.timeline.length
    ? entry.timeline[entry.timeline.length - 1].at
    : entry.createdAt;
  const reachedStep = entry.timeline.reduce((highest, item) => {
    const index = FLOW.indexOf(item.status);
    return index > highest ? index : highest;
  }, FLOW.indexOf(entry.status));

  let message;
  if (entry.status === 'resolved') {
    message = 'This complaint is marked resolved. If the problem is back, please report it again.';
  } else if (entry.status === 'no_action') {
    message = 'No staff member has acted on this for ' + ageDays + ' days. Please escalate it.';
  } else if (ageDays >= 7) {
    message = 'It has been ' + ageDays + ' days and the work is not finished yet.';
  } else {
    message = status.meaning;
  }

  return {
    ...entry,
    statusLabel: status.label,
    statusMeaning: status.meaning,
    statusMessage: message,
    ageDays,
    lastUpdate,
    lastUpdateNice: lastUpdate ? T.niceDate(T.todayISO(new Date(lastUpdate))) : '',
    stepIndex: FLOW.indexOf(entry.status),
    steps: FLOW.map((key, index) => ({
      key,
      label: STATUSES[key].label,
      // A stage counts as done once the ticket has moved past it, even if staff
      // skipped it (a ticket can go Received -> Assigned without an
      // acknowledgement). Otherwise the timeline showed green steps above a
      // greyed-out stage that had obviously been passed.
      done: entry.timeline.some((item) => item.status === key) || index < reachedStep
    }))
  };
}

function list() {
  const db = store.data();
  return db.complaints.map(decorate);
}

function stats() {
  const db = store.data();
  const counts = {};
  for (const key of Object.keys(STATUSES)) counts[key] = 0;
  for (const entry of db.complaints) counts[entry.status] = (counts[entry.status] || 0) + 1;

  const unanswered = db.complaints.filter((entry) => {
    const createdDay = T.todayISO(new Date(entry.createdAt));
    const age = Math.max(0, T.daysBetween(createdDay, T.todayISO()));
    return entry.status === 'received' && age >= 2;
  }).length;

  return { total: db.complaints.length, counts, unanswered };
}

module.exports = { STATUSES, FLOW, create, advance, lookup, list, stats, cleanPhone, cleanTicket, decorate };
