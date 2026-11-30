'use strict';

/* Janvaani's assistant.
   One conversation does the whole job: it works out what the resident wants,
   asks only for what is still missing, and then calls the same modules the
   screens call. No API key, no dependencies, no second copy of the rules. */

const complaints = require('./complaints');
const tax = require('./tax');
const users = require('./users');
const { parseComplaint } = require('./extract');
const { scrub } = require('./upi');

const SESSION_TTL = 30 * 60 * 1000;
const MAX_SESSIONS = 200;
const sessions = new Map();

/* ---------------- categories ---------------- */

// label the resident taps, label stored on the ticket, department that owns it
const CATEGORIES = {
  streetlight: ['Streetlight', 'Streetlight not working', 'Street lighting'],
  water: ['Water supply', 'Water supply problem', 'Water works'],
  drainage: ['Drain or sewage', 'Drain or sewage problem', 'Public health'],
  garbage: ['Garbage', 'Garbage not collected', 'Sanitation'],
  road: ['Road damage', 'Road damage', 'Roads'],
  mosquito: ['Mosquitoes', 'Mosquito or public health risk', 'Public health'],
  electricity: ['Electricity', 'Electricity or wiring problem', 'Electrical'],
  other: ['Something else', 'Civic problem', 'General']
};

const CATEGORY_WORDS = {
  streetlight: ['streetlight', 'street light', 'lamp', 'light', 'बत्ती'],
  water: ['water', 'tap', 'supply', 'पानी'],
  drainage: ['drain', 'sewage', 'sewer', 'gutter', 'नाली'],
  garbage: ['garbage', 'trash', 'waste', 'kachra', 'कचरा'],
  road: ['road', 'pothole', 'सड़क'],
  mosquito: ['mosquito', 'fogging', 'मच्छर'],
  electricity: ['electricity', 'power cut', 'wire', 'बिजली']
};

function matchCategory(text) {
  const lower = String(text || '').toLowerCase();
  for (const key of Object.keys(CATEGORY_WORDS)) {
    if (CATEGORY_WORDS[key].some((word) => lower.includes(word))) return key;
  }
  return '';
}

/* ---------------- session memory ---------------- */

function sessionFor(id) {
  const key = String(id || 'anon').slice(0, 64);
  const now = Date.now();
  let session = sessions.get(key);
  if (!session || now - session.touched > SESSION_TTL) {
    session = {
      id: key,
      step: 'idle',
      next: 'complaint',
      draft: null,
      phone: '',
      tax: [],
      pendingPayId: null,
      pendingTicket: '',
      lastTicket: '',
      turns: 0,
      touched: now
    };
    sessions.set(key, session);
  }
  session.touched = now;
  if (sessions.size > MAX_SESSIONS) {
    const oldest = [...sessions.entries()].sort((a, b) => a[1].touched - b[1].touched)[0];
    if (oldest) sessions.delete(oldest[0]);
  }
  return session;
}

/* ---------------- reading what people say ---------------- */

const NUMBER_WORDS = {
  zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  shunya: 0, ek: 1, do: 2, teen: 3, char: 4, panch: 5, paanch: 5, chhe: 6, chhah: 6, saat: 7, aath: 8, nau: 9
};

function phoneFrom(text) {
  const direct = String(text || '').replace(/\D/g, '');
  if (direct.length >= 10) return direct.slice(-10);
  const words = String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((token) => (NUMBER_WORDS[token] != null ? String(NUMBER_WORDS[token]) : ''))
    .join('');
  const digits = words || direct;
  return digits.length >= 10 ? digits.slice(-10) : '';
}

function ticketFrom(text) {
  const upper = String(text || '').toUpperCase();
  const withPrefix = upper.match(/JV[-\s]?([A-Z]{3,})[-\s]?(\d{3,6})/);
  if (withPrefix) return 'JV-' + withPrefix[1] + '-' + withPrefix[2];
  const bare = upper.match(/\b([A-Z]{4,})[-\s](\d{3,6})\b/);
  if (bare) return 'JV-' + bare[1] + '-' + bare[2];
  return '';
}

function isYes(text) {
  const lower = String(text || '').toLowerCase();
  if (/हाँ|हां|ठीक|सही|करो|भरो/.test(lower)) return true;
  return /\b(yes|yeah|yep|ok|okay|sure|correct|right|confirm|sahi|theek|thik|haan|bilkul|karo|proceed|submit|file it|pay|paid|pay now|do it)\b/.test(lower);
}

function isNo(text) {
  const lower = String(text || '').toLowerCase();
  if (/नहीं|नही|रद्द/.test(lower)) return true;
  return /\b(no|nope|not now|later|cancel|stop|wrong|galat|nahi|nahin)\b/.test(lower);
}

// "Change the place" is an instruction, not a place. Without this the readback
// answers back with "at Change the place".
function wantsPlaceChange(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;
  if (!/\b(change|changed|edit|correct|update|badlo|badal|\u092C\u0926\u0932)/.test(lower)) return false;
  return /\b(place|places|location|address|area|jagah|\u091C\u0917\u0939)/.test(lower);
}

const WANTS = {
  status: /\b(status|ticket|update|track|kya hua|what happened|complaint)\b/i,
  tax: /\b(tax|property|water bill|water tax|bill|due|arrears|कर|टैक्स)\b/i,
  pay: /\b(pay|paid|bharna|bhardo|payment)\b/i,
  help: /\b(help|what can you do|kya kar sakte|options|menu)\b/i,
  hello: /^(hi+|hey+|hello+|namaste|namaskar|good (morning|afternoon|evening)|start)$/i,
  report: /\b(report|complain|problem|issue|broken|not working|pothole|garbage|streetlight)\b/i
};

/* ---------------- replies ---------------- */

function out(state, fields) {
  return {
    reply: fields.reply,
    speech: fields.speech || fields.reply,
    choices: fields.choices || [],
    cards: fields.cards || [],
    step: state.step,
    done: Boolean(fields.done)
  };
}

function spellTicket(ticket) {
  const match = String(ticket || '').match(/^JV-([A-Z]+)-(\d+)$/);
  if (!match) return String(ticket || '');
  return 'J V, ' + match[1].split('').join(' ') + ', ' + match[2].split('').join(' ');
}

function greeting(state) {
  state.step = 'idle';
  state.draft = null;
  return out(state, {
    reply: 'I am the Janvaani assistant. Tell me a problem, give me a ticket number, or say "pay my tax" — I will take it from there.',
    choices: ['Report a problem', 'Pay my tax', 'Check a ticket']
  });
}

function helpText(state) {
  return out(state, {
    reply: 'I can do three things. Report a civic problem and file it for you. Check a ticket with your number. Show your municipal tax and take the payment. Just say what you need.',
    choices: ['Report a problem', 'Pay my tax', 'Check a ticket']
  });
}

function suggestCategories(state, lead) {
  state.step = 'suggest';
  return out(state, {
    reply: lead || 'Which problem is it?',
    choices: Object.keys(CATEGORIES).map((key) => CATEGORIES[key][0])
  });
}

/* ---------------- complaints ---------------- */

async function startComplaint(state, text) {
  let parsed = {};
  try {
    parsed = await parseComplaint(text);
  } catch (err) {
    parsed = {};
  }

  const draft = {
    category: parsed.category || '',
    categoryLabel: parsed.categoryLabel || '',
    department: parsed.department || '',
    urgency: parsed.urgency || 'medium',
    location: parsed.location || '',
    landmark: parsed.landmark || null,
    ward: parsed.ward || null,
    daysOpen: parsed.daysOpen || null,
    language: parsed.language || 'en',
    transcript: [text]
  };
  state.draft = draft;

  if (!draft.category) {
    const guess = matchCategory(text);
    if (guess) {
      draft.category = guess;
      draft.categoryLabel = CATEGORIES[guess][1];
      draft.department = CATEGORIES[guess][2];
    } else {
      return suggestCategories(state, 'I have the problem written down. Which of these is it?');
    }
  }

  // A two or three letter "place" is the parser grabbing a stray word.
  if (!draft.location || String(draft.location).trim().length < 4) return askLocation(state);
  return readback(state);
}

// "near fortis hospital" would read back as "at near fortis hospital".
function tidyPlace(text) {
  let out = String(text || '').replace(/\s+/g, ' ').trim();
  out = out.replace(/^(in front of|next to|near to|close to|near|at|in|on|behind|beside|opposite|outside|ke paas|ke samne)\s+/i, '');
  out = out.trim();
  if (!out) return '';
  return out.charAt(0).toUpperCase() + out.slice(1, 160);
}

const URGENCY_CHOICES = ['Urgent - danger right now', 'Normal', 'Low - no hurry'];

function askUrgency(state) {
  state.step = 'await_urgency';
  const line = 'How urgent is it? Urgent if someone is in danger, normal, or low if there is no hurry.';
  return out(state, {
    reply: line,
    speech: line,
    choices: URGENCY_CHOICES.slice()
  });
}

function pickUrgencyWord(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(urgent|emergency|danger|dangerous|high|serious|turant|jaldi|abhi|1|one)\b/.test(lower) ||
    /\u0924\u0941\u0930\u0902\u0924|\u0916\u0924\u0930\u093E|\u0906\u0917/.test(lower)) return 'high';
  if (/\b(low|minor|small|no hurry|not urgent|slow|cool|3|three)\b/.test(lower) ||
    /\u091B\u094B\u091F\u0940|\u0915\u092D\u0940 \u0915\u092D\u0940/.test(lower)) return 'low';
  if (/\b(normal|medium|okay|ok|fine|usual|2|two|medium priority)\b/.test(lower)) return 'medium';
  return null;
}

function withUrgency(state, text) {
  if (wantsPlaceChange(text)) return askLocation(state);
  const value = pickUrgencyWord(text);
  if (!value) {
    return out(state, {
      reply: 'Sorry, was that urgent, normal, or low?',
      choices: URGENCY_CHOICES.slice()
    });
  }
  const draft = state.draft || {};
  draft.urgency = value;
  draft.transcript = (draft.transcript || []).concat([text]);
  state.draft = draft;
  return readback(state);
}

function askLocation(state) {
  state.step = 'await_location';
  return out(state, {
    reply: 'Where exactly is it? A ward number or a landmark is enough.',
    speech: 'Where exactly is it? A ward number or a landmark is enough.'
  });
}

function withLocation(state, text) {
  if (wantsPlaceChange(text)) return askLocation(state);
  // A phone number is not a place, even if it was said next.
  if (/^[\d\s+-]{7,}$/.test(String(text).trim())) {
    return out(state, {
      reply: 'That looks like a number. Where exactly is the problem? A ward number or a landmark is enough.'
    });
  }
  const place = tidyPlace(text);
  if (!place) return askLocation(state);
  const draft = state.draft || {};
  draft.location = place;
  draft.transcript = (draft.transcript || []).concat([text]);
  state.draft = draft;
  return askUrgency(state);
}

function readback(state) {
  const draft = state.draft;
  const urgency = { low: 'Low', medium: 'Normal', high: 'Urgent' }[draft.urgency] || 'Normal';
  state.step = 'confirm';
  const line =
    'Let me read that back. ' + draft.categoryLabel + ', at ' + draft.location +
    '. Urgency: ' + urgency + '. Shall I file it?';
  return out(state, {
    reply: line,
    speech: line,
    cards: [{
      type: 'readback',
      rows: [
        ['Problem', draft.categoryLabel],
        ['Place', draft.location],
        ['Department', draft.department || 'General'],
        ['Urgency', urgency]
      ]
    }],
    choices: ['Yes, file it', 'Change the urgency', 'Change the place']
  });
}

function fileComplaint(state) {
  const draft = state.draft || {};
  const entry = complaints.create({
    phone: state.phone,
    category: draft.category,
    categoryLabel: draft.categoryLabel,
    department: draft.department,
    urgency: draft.urgency,
    location: draft.location,
    landmark: draft.landmark,
    ward: draft.ward,
    daysOpen: draft.daysOpen,
    language: draft.language,
    transcript: (draft.transcript || []).join(' ')
  });
  const view = complaints.decorate(entry);

  state.draft = null;
  state.step = 'idle';
  state.lastTicket = entry.ticket;

  return out(state, {
    reply: 'Filed. Your ticket is ' + entry.ticket + '. The SMS is on its way to ' + view.phone +
      '. Say the ticket number any time and I will tell you where it stands.',
    speech: 'Filed. Your ticket number is ' + spellTicket(entry.ticket) +
      '. I have sent you an SMS. Say the number any time and I will tell you where it stands.',
    cards: [{
      type: 'ticket',
      ticket: entry.ticket,
      spoken: spellTicket(entry.ticket),
      categoryLabel: view.categoryLabel,
      location: view.location,
      department: view.department,
      statusLabel: view.statusLabel
    }],
    choices: ['Check this ticket', 'Pay my tax'],
    done: true
  });
}

function confirmComplaint(state, text) {
  const lower = text.toLowerCase();

  if (wantsPlaceChange(text) || (isNo(text) && /place|location|change|edit|jagah/.test(lower))) {
    return askLocation(state);
  }
  if (/urgenc|priority/.test(lower) && /chang|edit|correct|update/.test(lower)) return askUrgency(state);
  if (isNo(text)) {
    state.draft = null;
    state.step = 'idle';
    return out(state, {
      reply: 'Stopped, nothing was filed. Tell me the problem again whenever you are ready.',
      choices: ['Report a problem', 'Pay my tax']
    });
  }
  if (isYes(text)) {
    if (!state.phone) {
      state.next = 'complaint';
      state.step = 'await_phone';
      return out(state, {
        reply: 'One thing before I file it: your 10 digit mobile number, so I can send you updates.'
      });
    }
    return fileComplaint(state);
  }

  // Not a plain yes or no. If they named a different problem, that is a fresh
  // complaint; otherwise they are correcting the place.
  const draft = state.draft || {};
  const named = matchCategory(text);
  if (!named || named === draft.category) return withLocation(state, text);
  return startComplaint(state, text);
}

/* ---------------- tickets ---------------- */

function statusFlow(state, ticket) {
  if (!ticket) {
    state.step = 'await_ticket';
    return out(state, {
      reply: 'Which ticket number? For example JV-LAMP-2917.'
    });
  }
  if (!state.phone) {
    state.pendingTicket = ticket;
    state.next = 'status';
    state.step = 'await_phone';
    return out(state, {
      reply: 'Your 10 digit mobile number as well — I need both, so nobody else can read your complaint.'
    });
  }

  const result = complaints.lookup(state.phone, ticket);
  state.step = 'idle';

  if (!result.found) {
    return out(state, {
      reply: result.reason === 'ticket'
        ? 'I cannot find any complaint with ticket ' + ticket + '. Check the number and try again.'
        : 'That ticket belongs to a different mobile number, so I cannot open it.',
      choices: ['Check a ticket', 'Report a problem']
    });
  }

  const c = result.complaint;
  state.lastTicket = c.ticket;
  return out(state, {
    reply: 'Ticket ' + c.ticket + ' is "' + c.statusLabel + '". ' + c.statusMessage,
    speech: 'Ticket ' + spellTicket(c.ticket) + ' is ' + c.statusLabel.replace('_', ' ') + '. ' + c.statusMessage,
    cards: [{
      type: 'status',
      ticket: c.ticket,
      statusLabel: c.statusLabel,
      statusMessage: c.statusMessage,
      categoryLabel: c.categoryLabel,
      location: c.location,
      ageDays: c.ageDays,
      timeline: c.timeline.slice(-6).map((item) => ({
        label: (complaints.STATUSES[item.status] || {}).label || item.status,
        note: item.note,
        at: new Date(item.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
      }))
    }],
    choices: ['Report another problem', 'Pay my tax'],
    done: true
  });
}

/* ---------------- tax ---------------- */

function taxFlow(state) {
  if (!state.phone) {
    state.next = 'tax';
    state.step = 'await_phone';
    return out(state, {
      reply: 'Your 10 digit mobile number, and I will show what is due.'
    });
  }

  const found = tax.forPhone(state.phone);
  const owner = tax.ownerOf(state.phone);
  state.step = 'idle';

  if (!found.found) {
    return out(state, {
      reply: 'There is no tax record against that number. Please contact your ward office, or try the number the property is registered with.',
      choices: ['Report a problem', 'Check a ticket']
    });
  }

  const records = found.records;
  state.tax = records;

  const unpaid = records.filter((record) => !record.paid);
  const overdue = unpaid.filter((record) => record.state === 'overdue');
  const soonest = unpaid.find((record) => record.state === 'due-soon') || unpaid[0] || null;
  const target = overdue[0] || soonest;

  const lines = records.map((record) => {
    if (record.paid) return record.taxLabel + ' is already paid, ' + record.total.toLocaleString('en-IN') + ' rupees.';
    const fee = record.penalty.amount
      ? ' including a ' + record.penalty.amount + ' rupee late fee'
      : '';
    if (record.state === 'overdue') {
      return record.taxLabel + ' is overdue: ' + record.total.toLocaleString('en-IN') + ' rupees' + fee +
        ', ' + Math.abs(record.daysLeft) + ' days late.';
    }
    return record.taxLabel + ' is ' + record.total.toLocaleString('en-IN') + ' rupees' + fee +
      ', due on ' + record.dueDateNice + ', in ' + record.daysLeft + ' days.';
  });

  if (!target) {
    return out(state, {
      reply: 'Everything is paid. ' + lines.join(' '),
      cards: [{ type: 'tax', owner, records }],
      choices: ['Report a problem', 'Check a ticket']
    });
  }

  state.pendingPayId = target.id;
  state.step = 'confirm_pay';

  return out(state, {
    reply: lines.join(' ') + ' Shall I take the payment for the ' + target.taxLabel.toLowerCase() + '? ' +
      'You will approve it in your own UPI app — I never see your PIN.',
    cards: [{ type: 'tax', owner, records }],
    choices: ['Pay now', 'Not now']
  });
}

function confirmPayment(state, text) {
  if (isNo(text)) {
    state.step = 'idle';
    state.pendingPayId = null;
    return out(state, { reply: 'Nothing was paid. Tell me when you want to.' });
  }
  if (!isYes(text)) {
    state.step = 'idle';
    return out(state, {
      reply: 'Tell me "pay now" when you want to pay, or ask me anything else.',
      choices: ['Pay my tax', 'Report a problem']
    });
  }

  const result = tax.pay(state.pendingPayId, 'UPI (mock payment screen)');
  state.step = 'idle';
  state.pendingPayId = null;

  if (!result.ok) {
    return out(state, { reply: 'I could not record that payment. Please open the tax screen and try again.' });
  }

  const receipt = result.receipt;
  return out(state, {
    reply: 'Paid. Receipt ' + receipt.reference + ' for ' + receipt.total.toLocaleString('en-IN') +
      ' rupees, ' + receipt.taxLabel.toLowerCase() + '. The SMS is on its way. Janvaani never saw your PIN.',
    speech: 'Paid. Receipt number ' + receipt.reference.split('').join(' ') + ' for ' + receipt.total +
      ' rupees. I have sent you the SMS. Janvaani never saw your PIN.',
    cards: [{
      type: 'receipt',
      reference: receipt.reference,
      taxLabel: receipt.taxLabel,
      amount: receipt.amount,
      penalty: receipt.penalty,
      total: receipt.total,
      method: receipt.method,
      propertyNo: receipt.propertyNo
    }],
    choices: ['Pay the rest', 'Report a problem'],
    done: true
  });
}

/* ---------------- phone step ---------------- */

function phoneStep(state, text) {
  const phone = phoneFrom(text);
  if (!phone) {
    return out(state, {
      reply: 'That is not a 10 digit mobile number. Say or type just the number, for example 9876543210.'
    });
  }
  state.phone = phone;
  state.step = 'idle';
  // A number is all the identity this app needs, so remember the visit under it.
  users.touch(phone);

  if (state.next === 'tax') return taxFlow(state);
  if (state.next === 'status') return statusFlow(state, state.pendingTicket || state.lastTicket);
  return fileComplaint(state);
}

/* ---------------- the turn ---------------- */

async function turn(sessionId, rawText) {
  const state = sessionFor(sessionId);
  const text = String(rawText == null ? '' : rawText).trim().slice(0, 600);

  if (!text) return greeting(state);

  const guard = scrub(text);
  if (guard.blocked) {
    return out(state, { reply: guard.warning, speech: guard.warning });
  }

  if (/^(start over|restart|reset|start again|home|dobara)$/i.test(text)) {
    state.step = 'idle';
    state.draft = null;
    return greeting(state);
  }

  // "Not now" is always a way out of a question.
  // A plain answer to "how urgent" ("Low - no hurry") is not a refusal.
  if (state.step !== 'confirm' && state.step !== 'confirm_pay' && state.step !== 'await_urgency' && isNo(text)) {
    state.step = 'idle';
    state.draft = null;
    return out(state, {
      reply: 'Okay, I stopped. Tell me whenever you are ready.',
      choices: ['Report a problem', 'Pay my tax', 'Check a ticket']
    });
  }

  // A question the assistant already asked always gets answered first.
  if (state.step === 'await_phone') return phoneStep(state, text);
  if (state.step === 'await_location') return withLocation(state, text);
  if (state.step === 'await_urgency') return withUrgency(state, text);
  if (state.step === 'confirm') return confirmComplaint(state, text);
  if (state.step === 'confirm_pay') return confirmPayment(state, text);

  // These two steps give way to a clearly different request.
  const changingTopic = WANTS.help.test(text) || WANTS.tax.test(text) || WANTS.pay.test(text) || ticketFrom(text);

  if (state.step === 'await_ticket' && !changingTopic) {
    return out(state, { reply: 'I need the ticket number for that — it looks like JV-LAMP-2917.' });
  }

  if (state.step === 'suggest' && !changingTopic) {
    const chosen = matchCategory(text);
    if (chosen) {
      const draft = state.draft || { transcript: [], urgency: 'medium' };
      draft.category = chosen;
      draft.categoryLabel = CATEGORIES[chosen][1];
      draft.department = CATEGORIES[chosen][2];
      state.draft = draft;
      if (!draft.location || String(draft.location).trim().length < 4) return askLocation(state);
      return readback(state);
    }
    return suggestCategories(state, 'I still could not tell. Tap one of these.');
  }

  return routeIntent(state, text);
}

/* ---------------- choosing what to do next ---------------- */

function routeIntent(state, text) {
  const lower = text.toLowerCase();
  const ticket = ticketFrom(text);

  if (WANTS.help.test(text)) return helpText(state);
  if (WANTS.hello.test(text)) return greeting(state);
  if (ticket && !WANTS.tax.test(text)) return statusFlow(state, ticket);

  // A bare mobile number is saved, then the assistant asks what they need.
  const digits = text.replace(/\D/g, '');
  const letters = text.replace(/[^a-zA-Z]/g, '');
  if (digits.length >= 10 && letters.length <= 3) {
    state.phone = digits.slice(-10);
    state.step = 'idle';
    return out(state, {
      reply: 'Saved your number. Shall I show your tax, or is there a problem to report?',
      choices: ['Pay my tax', 'Report a problem']
    });
  }

  if (/^(check|status|track|update|kahan|kya hua|where is)/i.test(lower) && WANTS.status.test(text)) {
    return statusFlow(state, state.lastTicket || '');
  }

  if (WANTS.tax.test(text) || (WANTS.pay.test(text) && !WANTS.report.test(text))) {
    return taxFlow(state);
  }

  return startComplaint(state, text);
}

module.exports = { turn, CATEGORIES };
