/* Janvaani front end.
   Voice in, read back, confirm, then act. The keyboard is always available. */
'use strict';

const state = {
  lang: 'en',
  phone: '',
  taxRecords: [],
  selected: null,
  lastTicket: null,
  report: null,
  listening: false
};

const $ = (id) => document.getElementById(id);

/* ---------------- speech: listening ---------------- */
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let voices = [];

function refreshVoices() {
  try {
    voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  } catch (err) {
    voices = [];
  }
}
if ('speechSynthesis' in window) {
  refreshVoices();
  speechSynthesis.onvoiceschanged = refreshVoices;
}

const hasVoice = (prefix) => voices.some((v) => v.lang.toLowerCase().startsWith(prefix));

function speak(text, lang) {
  if (!text || !('speechSynthesis' in window)) return;
  const wantHi = (lang || state.lang) === 'hi';
  try {
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = wantHi ? 'hi-IN' : 'en-IN';
    utterance.rate = 0.94;
    utterance.pitch = 1;
    const voice = voices.find((v) => v.lang.toLowerCase().startsWith(wantHi ? 'hi' : 'en'));
    if (voice) utterance.voice = voice;
    speechSynthesis.speak(utterance);
  } catch (err) {
    /* speaking is a nicety; never let it break the flow */
  }
}

// Fixed prompts exist in both languages. If the device has no Hindi voice we
// say the English line instead of reading Devanagari with an English voice.
const PROMPTS = {
  issue: {
    en: 'What is the problem? Please say it in one sentence, and tell me the place.',
    hi: 'क्या समस्या है? एक वाक्य में बताइए, और जगह भी बताइए।'
  },
  location: {
    en: 'Where exactly is it? Say the ward number, or a landmark nearby.',
    hi: 'यह ठीक कहाँ है? वार्ड नंबर या पास की कोई जगह बताइए।'
  },
  confirm: {
    en: 'Let me read that back. Is this correct?',
    hi: 'मैं दोहरा रही हूँ। क्या यह सही है?'
  },
  phone: {
    en: 'Which mobile number should I send updates to? Please type it below.',
    hi: 'अपडेट के लिए मोबाइल नंबर नीचे लिखिए।'
  },
  unclear: {
    en: 'I did not catch that. Please say it again, or type it below.',
    hi: 'मैं समझ नहीं पाई। फिर बोलिए, या नीचे लिखिए।'
  },
  taxDone: {
    en: 'Payment recorded. Your receipt number is on screen.',
    hi: 'भुगतान दर्ज हो गया। रसीद स्क्रीन पर है।'
  }
};

function say(key) {
  const prompt = PROMPTS[key];
  if (!prompt) return;
  const useHindi = state.lang === 'hi' && hasVoice('hi');
  speak(useHindi ? prompt.hi : prompt.en, useHindi ? 'hi' : 'en');
}

function setMicState(on, label) {
  state.listening = on;
  const big = $('mic-btn');
  if (big) big.classList.toggle('listening', on);
  const mic = $('report-mic');
  if (mic) mic.textContent = on ? '● Listening…' : '🎙 Speak instead';
  if (label) $('mic-hint').innerHTML = label;
}

function listen({ onInterim, onFinal, onError }) {
  if (!SpeechRecognition) {
    if (onError) onError('unsupported');
    return;
  }
  if (state.listening && recognition) {
    try { recognition.stop(); } catch (err) { /* already stopped */ }
    return;
  }

  recognition = new SpeechRecognition();
  recognition.lang = state.lang === 'hi' ? 'hi-IN' : 'en-IN';
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.maxAlternatives = 1;

  let finalText = '';

  recognition.onstart = () => setMicState(true, '<strong>Listening…</strong> speak normally');
  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      if (result.isFinal) finalText += result[0].transcript;
      else interim += result[0].transcript;
    }
    if (onInterim) onInterim((finalText + ' ' + interim).trim());
  };
  recognition.onerror = (event) => {
    setMicState(false, 'Tap and speak · <strong>Hindi or English</strong>');
    if (onError) onError(event.error);
  };
  recognition.onend = () => {
    setMicState(false, 'Tap and speak · <strong>Hindi or English</strong>');
    if (finalText.trim() && onFinal) onFinal(finalText.trim());
  };

  try {
    recognition.start();
  } catch (err) {
    setMicState(false);
    if (onError) onError('start-failed');
  }
}

/* ---------------- small helpers ---------------- */
function el(tag, attrs, children) {
  const node = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([key, value]) => {
    if (key === 'class') node.className = value;
    else if (key === 'html') node.innerHTML = value;
    else node.setAttribute(key, value);
  });
  (children || []).forEach((child) => node.append(child));
  return node;
}

let toastTimer = null;
function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 3200);
}

function show(view) {
  document.querySelectorAll('.view').forEach((section) => section.classList.remove('active'));
  const target = $('view-' + view);
  if (target) target.classList.add('active');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function api(path, options) {
  const response = await fetch(path, {
    method: options && options.method ? options.method : 'GET',
    headers: { 'content-type': 'application/json' },
    body: options && options.body ? JSON.stringify(options.body) : undefined
  });
  let payload = {};
  try { payload = await response.json(); } catch (err) { payload = {}; }
  return { ok: response.ok, status: response.status, data: payload };
}

function addBubble(text, kind, tag) {
  const thread = $('thread');
  const bubble = el('div', { class: 'bubble ' + (kind || 'app') });
  if (tag) bubble.append(el('span', { class: 'tag', html: tag }));
  bubble.append(document.createTextNode(text));
  thread.append(bubble);
  thread.scrollTop = thread.scrollHeight;
  return bubble;
}

function clearChoices() {
  $('choices').innerHTML = '';
}

function setChoices(options) {
  const box = $('choices');
  box.innerHTML = '';
  options.forEach((option) => {
    const button = el('button', { class: 'chip', type: 'button' });
    button.textContent = option.label;
    button.addEventListener('click', option.onClick);
    box.append(button);
  });
}

function digitsFrom(input) {
  const text = String(input || '');
  const direct = text.replace(/\D/g, '');
  if (direct.length >= 10) return direct.slice(-10);

  const words = {
    zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    shunya: 0, ek: 1, do: 2, teen: 3, char: 4, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9
  };
  const spoken = text.toLowerCase().split(/[\s,-]+/).map((token) => (words[token] != null ? words[token] : '')).join('');
  return spoken.replace(/\D/g, '').slice(-10);
}

function spellDigits(value) {
  return String(value).split('').join(' ');
}

function ticketSpeech(ticket) {
  const match = String(ticket).match(/^JV-([A-Z]+)-(\d+)$/);
  if (!match) return String(ticket);
  return 'J V, ' + match[1].split('').join(' ') + ', ' + spellDigits(match[2]);
}

/* ---------------- boot ---------------- */
async function boot() {
  refreshVoices();

  if (!window.isSecureContext) {
    const notice = $('browser-notice');
    notice.classList.remove('hidden');
    notice.innerHTML =
      '<strong>The microphone is blocked on this address.</strong> Browsers only allow ' +
      'voice on <code>localhost</code> or an https address. Open ' +
      '<code>http://localhost:3000</code> on this computer, or use the typing box — ' +
      'everything else works exactly the same.';
  } else if (!SpeechRecognition) {
    const notice = $('browser-notice');
    notice.classList.remove('hidden');
    notice.innerHTML =
      '<strong>This browser cannot listen.</strong> Voice input works in Chrome (and other ' +
      'Chromium browsers). You can still type every answer — the app is fully usable.';
  }

  const config = await api('/api/config');
  if (config.ok && config.data.payments) {
    const note = $('pay-intent-note');
    if (note) note.textContent = config.data.pinRule;
  }

  revealOnScroll();
}

function revealOnScroll() {
  const nodes = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window)) {
    nodes.forEach((node) => node.classList.add('in'));
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('in');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12 });
  nodes.forEach((node) => observer.observe(node));
}

/* ---------------- language ---------------- */
$('lang-en').addEventListener('click', () => {
  state.lang = 'en';
  $('lang-en').classList.add('on');
  $('lang-hi').classList.remove('on');
  toast('Microphone language: English (India)');
});
$('lang-hi').addEventListener('click', () => {
  state.lang = 'hi';
  $('lang-hi').classList.add('on');
  $('lang-en').classList.remove('on');
  toast('Microphone language: Hindi');
});

/* ---------------- navigation ---------------- */
$('mic-btn').addEventListener('click', () => startReport(true));
$('go-report').addEventListener('click', () => startReport(true));
$('report-home').addEventListener('click', () => { show('home'); });
$('status-home').addEventListener('click', () => { show('home'); });
$('tax-home').addEventListener('click', () => { show('home'); });
$('btn-ticket-home').addEventListener('click', () => { show('home'); });
$('btn-receipt-home').addEventListener('click', () => { show('home'); });
$('go-status').addEventListener('click', () => { show('status'); });
$('go-tax').addEventListener('click', () => {
  $('tax-phone').value = state.phone || '';
  show('tax');
  if (state.phone) loadTax();
});
$('btn-ticket-again').addEventListener('click', () => startReport(false));

/* ---------------- report flow ---------------- */
function startReport(withMic) {
  state.report = { parsed: null, locationAttempts: 0, step: 'issue', pending: null };
  $('thread').innerHTML = '';
  $('readback').innerHTML = '';
  clearChoices();
  $('report-input').value = '';
  $('report-input').placeholder = 'Or type here: streetlight not working near the school';
  $('report-title').textContent = 'Report a problem';
  show('report');
  addBubble(PROMPTS.issue.en, 'app', 'Janvaani');
  say('issue');
  if (withMic && SpeechRecognition && window.isSecureContext) {
    setTimeout(() => listenForReport(), 700);
  }
}

function listenForReport() {
  listen({
    onInterim: (text) => {
      $('report-input').value = text;
    },
    onFinal: (text) => {
      $('report-input').value = '';
      handleReportText(text);
    },
    onError: (code) => {
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        addBubble('Microphone permission was denied. You can type your answer below instead.', 'warn', 'Janvaani');
      } else if (code === 'network') {
        addBubble('The speech service could not be reached. Please type your answer below.', 'warn', 'Janvaani');
      } else if (code === 'no-speech') {
        addBubble('I did not hear anything. Tap the microphone again, or type below.', 'warn', 'Janvaani');
      } else if (code === 'unsupported') {
        addBubble('This browser cannot listen. Please type below — everything works the same.', 'warn', 'Janvaani');
      }
    }
  });
}

$('report-mic').addEventListener('click', () => listenForReport());

$('btn-report-send').addEventListener('click', () => {
  const value = $('report-input').value.trim();
  const report = state.report;
  if (!value || !report) return;

  // Once the problem is confirmed, the next answer is the mobile number.
  if (report.step === 'phone') {
    const phone = digitsFrom(value);
    if (phone.length !== 10) {
      addBubble('That does not look like a 10 digit mobile number. Please type it again.', 'warn', 'Janvaani');
      return;
    }
    $('report-input').value = '';
    addBubble('••••••' + phone.slice(-4), 'user', 'You');
    submitComplaint(phone);
    return;
  }

  $('report-input').value = '';
  handleReportText(value);
});

$('report-input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    $('btn-report-send').click();
  }
});

async function handleReportText(text) {
  const report = state.report;
  if (!report) return;

  addBubble(text, 'user', state.lang === 'hi' ? 'आप' : 'You');

  const result = await api('/api/parse/complaint', { method: 'POST', body: { text } });
  const data = result.data || {};

  if (data.blocked) {
    addBubble(data.warning, 'blocked', 'Janvaani · PIN safety');
    speak(data.warning, 'en');
    return;
  }

  if (!result.ok) {
    addBubble(data.message || 'I could not read that. Please try again.', 'warn', 'Janvaani');
    return;
  }

  if (data.guardWarning) {
    addBubble(data.guardWarning, 'warn', 'Janvaani · PIN safety');
  }

  if (report.step === 'issue') {
    report.parsed = {
      category: data.category,
      categoryLabel: data.categoryLabel,
      department: data.department,
      urgency: data.urgency,
      location: data.location,
      landmark: data.landmark,
      ward: data.ward,
      daysOpen: data.daysOpen,
      language: data.language,
      transcript: [text]
    };
    report.step = 'location';
  } else if (report.step === 'location') {
    // The resident was asked directly "where is it?", so their answer is the
    // location even if our word lists do not recognise it.
    const location = data.location || text;
    report.parsed.location = String(location).slice(0, 160);
    if (data.landmark) report.parsed.landmark = data.landmark;
    if (data.ward) report.parsed.ward = data.ward;
    if (data.category && !report.parsed.category) {
      report.parsed.category = data.category;
      report.parsed.categoryLabel = data.categoryLabel;
      report.parsed.department = data.department;
    }
    if (data.daysOpen && !report.parsed.daysOpen) report.parsed.daysOpen = data.daysOpen;
    report.parsed.transcript = (report.parsed.transcript || []).concat([text]);
    report.step = 'confirm';
  }

  const parsed = report.parsed;

  if (!parsed.category) {
    addBubble('I could not tell which problem this is. Is it one of these?', 'app', 'Janvaani');
    askCategory();
    return;
  }

  if (!parsed.location) {
    report.step = 'location';
    report.locationAttempts += 1;
    if (report.locationAttempts >= 2) {
      addBubble(
        'I still could not find a place in that. Please tap the microphone and say just the ' +
        'place — for example "Ward 12, near the school" — or type it in the box below.',
        'app', 'Janvaani'
      );
      addBubble('If you are not sure of the ward, type the nearest landmark.', 'warn', 'Janvaani');
    } else {
      addBubble(PROMPTS.location.en, 'app', 'Janvaani');
    }
    say('location');
    return;
  }

  renderReadback();
}

function askCategory() {
  const options = [
    ['streetlight', 'Streetlight'],
    ['water', 'Water supply'],
    ['drainage', 'Drain or sewage'],
    ['garbage', 'Garbage'],
    ['road', 'Road damage'],
    ['mosquito', 'Mosquitoes'],
    ['electricity', 'Electricity'],
    ['other', 'Something else']
  ];
  setChoices(options.map(([key, label]) => ({
    label,
    onClick: () => {
      clearChoices();
      const report = state.report;
      const match = {
        streetlight: ['Streetlight not working', 'Street lighting'],
        water: ['Water supply problem', 'Water works'],
        drainage: ['Drain or sewage problem', 'Public health'],
        garbage: ['Garbage not collected', 'Sanitation'],
        road: ['Road damage', 'Roads'],
        mosquito: ['Mosquito or public health risk', 'Public health'],
        electricity: ['Electricity or wiring problem', 'Electrical'],
        other: ['Civic problem', 'General']
      }[key];
      report.parsed.category = key;
      report.parsed.categoryLabel = match[0];
      report.parsed.department = match[1];
      addBubble('Problem set to: ' + match[0], 'user', 'You');
      if (!report.parsed.location) {
        report.step = 'location';
        addBubble(PROMPTS.location.en, 'app', 'Janvaani');
        say('location');
      } else {
        report.step = 'confirm';
        renderReadback();
      }
    }
  })));
}

function renderReadback() {
  const parsed = state.report.parsed;
  state.report.step = 'confirm';

  const urgencyLabel = { low: 'Low', medium: 'Normal', high: 'Urgent' }[parsed.urgency] || 'Normal';
  const spoken =
    'Problem: ' + parsed.categoryLabel + '. ' +
    'Location: ' + parsed.location + '. ' +
    'Urgency: ' + urgencyLabel + '. ' +
    (parsed.daysOpen ? 'Open for about ' + parsed.daysOpen + ' days. ' : '') +
    'Is this correct?';

  $('readback').innerHTML =
    '<div class="readback">' +
      '<dl>' +
        '<dt>Problem</dt><dd>' + escapeHtml(parsed.categoryLabel) + '</dd>' +
        '<dt>Location</dt><dd>' + escapeHtml(parsed.location) + '</dd>' +
        '<dt>Department</dt><dd>' + escapeHtml(parsed.department || 'General') + '</dd>' +
        '<dt>Urgency</dt><dd>' + urgencyLabel + '</dd>' +
        (parsed.daysOpen ? '<dt>Open for</dt><dd>about ' + parsed.daysOpen + ' days</dd>' : '') +
      '</dl>' +
    '</div>';

  addBubble(spoken, 'app', 'Janvaani · read back');
  speak(spoken, 'en');

  setChoices([
    { label: '✔ Yes, correct', onClick: () => { clearChoices(); $('readback').innerHTML = ''; askPhone(); } },
    { label: '✎ Change the place', onClick: () => {
        clearChoices();
        $('readback').innerHTML = '';
        state.report.step = 'location';
        addBubble(PROMPTS.location.en, 'app', 'Janvaani');
        say('location');
        listenForReport();
      } },
    { label: '↺ Start again', onClick: () => startReport(false) }
  ]);
}

function askPhone() {
  state.report.step = 'phone';
  addBubble(PROMPTS.phone.en, 'app', 'Janvaani');
  say('phone');
  $('report-input').placeholder = '10 digit mobile number for updates';
  $('report-input').focus();
}

async function submitComplaint(phone) {
  const parsed = state.report.parsed;
  const result = await api('/api/complaints', {
    method: 'POST',
    body: {
      phone,
      category: parsed.category,
      categoryLabel: parsed.categoryLabel,
      department: parsed.department,
      urgency: parsed.urgency,
      location: parsed.location,
      landmark: parsed.landmark,
      ward: parsed.ward,
      daysOpen: parsed.daysOpen,
      language: parsed.language,
      transcript: (parsed.transcript || []).join(' ')
    }
  });

  if (!result.ok) {
    addBubble(result.data.message || 'I could not file that.', 'warn', 'Janvaani');
    askPhone();
    return;
  }

  state.phone = phone;
  state.lastTicket = result.data.complaint.ticket;

  const complaint = result.data.complaint;
  $('ticket-number').textContent = complaint.ticket;
  $('ticket-speak-hint').textContent = 'Spoken as: ' + ticketSpeech(complaint.ticket);
  $('ticket-meta').innerHTML =
    '<div class="readback"><dl>' +
      '<dt>Problem</dt><dd>' + escapeHtml(complaint.categoryLabel) + '</dd>' +
      '<dt>Location</dt><dd>' + escapeHtml(complaint.location) + '</dd>' +
      '<dt>Department</dt><dd>' + escapeHtml(complaint.department || 'General') + '</dd>' +
      '<dt>Status</dt><dd><span class="pill ' + complaint.status + '">' + complaint.statusLabel + '</span></dd>' +
      '<dt>Mobile</dt><dd>' + escapeHtml(complaint.phone) + '</dd>' +
    '</dl></div>';
  $('ticket-sms').textContent = result.data.sms;

  show('ticket');
  speak(
    'Your complaint is recorded. Your ticket number is ' + ticketSpeech(complaint.ticket) +
    '. I have sent an SMS to your phone.',
    'en'
  );
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ---------------- status flow ---------------- */
$('btn-status-check').addEventListener('click', () => checkStatus());
$('status-ticket').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') checkStatus();
});

async function checkStatus(forcedTicket) {
  const phone = digitsFrom($('status-phone').value || state.phone);
  const ticket = forcedTicket || $('status-ticket').value.trim();
  const out = $('status-out');

  if (phone.length !== 10) {
    out.innerHTML = '<div class="notice">Please enter your 10 digit mobile number.</div>';
    return;
  }
  if (!ticket) {
    out.innerHTML = '<div class="notice">Please enter the ticket number, for example JV-LAMP-2917.</div>';
    return;
  }

  out.innerHTML = '<p class="muted">Checking…</p>';
  const result = await api('/api/complaints/lookup', { method: 'POST', body: { phone, ticket } });

  if (!result.ok) {
    out.innerHTML = '<div class="notice">' + escapeHtml(result.data.message || 'Not found.') + '</div>';
    speak(result.data.message || 'I could not find that complaint.', 'en');
    return;
  }

  const complaint = result.data.complaint;
  state.lastTicket = complaint.ticket;

  const steps = complaint.steps.map((step) => {
    const entry = complaint.timeline.find((item) => item.status === step.key);
    const isCurrent = complaint.status === step.key;
    // A finished ticket must show every step, including Resolved, in green —
    // amber is only for work still in progress.
    const working = isCurrent && complaint.status !== 'resolved';
    const cls = step.done ? (working ? 'current' : 'done') : '';
    return (
      '<li class="' + cls + '">' +
        '<div class="t-label">' + escapeHtml(step.label) + '</div>' +
        '<div class="t-when">' +
          (entry
            ? escapeHtml(new Date(entry.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }))
            : step.done ? 'passed' : 'not yet') +
        '</div>' +
        (entry && entry.note ? '<div class="t-when">' + escapeHtml(entry.note) + '</div>' : '') +
      '</li>'
    );
  }).join('');

  out.innerHTML =
    '<div class="panel" style="box-shadow:none;background:rgba(8,13,26,.5)">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
        '<div><div class="tiny muted">Ticket</div><div style="font-weight:750;font-size:18px">' + escapeHtml(complaint.ticket) + '</div></div>' +
        '<span class="pill ' + complaint.status + '">' + escapeHtml(complaint.statusLabel) + '</span>' +
      '</div>' +
      '<p class="mt" style="line-height:1.6">' + escapeHtml(complaint.statusMessage) + '</p>' +
      '<div class="tiny muted">' + escapeHtml(complaint.categoryLabel) + ' · ' + escapeHtml(complaint.location) +
        ' · raised ' + complaint.ageDays + ' day(s) ago</div>' +
      '<ul class="timeline">' + steps + '</ul>' +
      (complaint.status === 'no_action'
        ? '<button class="btn danger small mt" id="btn-escalate" type="button">Escalate this ticket</button>'
        : '') +
    '</div>';

  speak(complaint.statusMessage, 'en');

  const escalate = $('btn-escalate');
  if (escalate) {
    escalate.addEventListener('click', () => {
      toast('Escalation noted. In the real service this reopens the ticket with the ward officer.');
    });
  }
}

$('btn-ticket-status').addEventListener('click', () => {
  show('status');
  $('status-phone').value = state.phone || '';
  $('status-ticket').value = state.lastTicket || '';
  checkStatus();
});

/* ---------------- tax flow ---------------- */
$('btn-tax-load').addEventListener('click', loadTax);
$('tax-phone').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') loadTax();
});

async function loadTax() {
  const phone = digitsFrom($('tax-phone').value || state.phone);
  if (phone.length !== 10) {
    $('tax-list').innerHTML = '<div class="notice">Please enter your 10 digit mobile number.</div>';
    return;
  }
  state.phone = phone;

  const result = await api('/api/tax?phone=' + encodeURIComponent(phone));
  const list = $('tax-list');

  if (!result.ok || !result.data.found) {
    list.innerHTML = '<div class="notice">' +
      escapeHtml(result.data.message || 'No tax record found for that number.') + '</div>';
    return;
  }

  state.taxRecords = result.data.records;
  const owner = result.data.owner;
  const rows = result.data.records.map((record) => recordCard(record)).join('');

  list.innerHTML =
    (owner ? '<p class="tiny muted">Property ' + escapeHtml(owner.propertyNo) +
      ' · ' + escapeHtml(owner.ownerName) + '</p>' : '') + rows;

  list.querySelectorAll('[data-pay]').forEach((button) => {
    button.addEventListener('click', () => openPayment(button.getAttribute('data-pay')));
  });

  const overdue = result.data.records.filter((record) => record.state === 'overdue');
  if (overdue.length) {
    const first = overdue[0];
    speak(
      'You have ' + overdue.length + ' tax payment overdue. ' + first.taxLabel + ', ' +
      first.amount + ' rupees, plus a late fee of ' + first.penalty.amount +
      ' rupees. Say pay now, or tap the pay button.',
      'en'
    );
  }
}

function recordCard(record) {
  const stateLabel = {
    paid: 'Paid',
    overdue: 'Overdue',
    'due-soon': 'Due soon',
    upcoming: 'Upcoming'
  }[record.state] || record.state;

  const meta = record.paid
    ? 'Paid · ' + escapeHtml(record.dueDateNice)
    : 'Due ' + escapeHtml(record.dueDateNice) +
      (record.state === 'overdue'
        ? ' · ' + record.penalty.daysLate + ' day(s) late'
        : ' · in ' + record.daysLeft + ' day(s)');

  return (
    '<div class="record ' + record.state + '">' +
      '<div class="record-head">' +
        '<div>' +
          '<h4>' + escapeHtml(record.taxLabel) + '</h4>' +
          '<div class="meta">' + escapeHtml(record.propertyNo) + ' · ' + meta + '</div>' +
        '</div>' +
        '<span class="pill ' + record.state + '">' + stateLabel + '</span>' +
      '</div>' +
      '<div class="money">₹' + record.total.toLocaleString('en-IN') +
        (record.penalty.amount ? '<small>includes ₹' + record.penalty.amount + ' late fee</small>' : '') +
      '</div>' +
      (record.paid
        ? '<div class="tiny muted">No action needed.</div>'
        : '<button class="btn primary small" data-pay="' + record.id + '" type="button">Pay now</button>') +
    '</div>'
  );
}

$('btn-reminder').addEventListener('click', async () => {
  const phone = digitsFrom($('tax-phone').value || state.phone);
  if (phone.length !== 10) {
    toast('Enter your mobile number first');
    return;
  }
  const result = await api('/api/tax/remind-me', { method: 'POST', body: { phone } });
  const mine = (result.data.sent || []).filter((item) => item.phone === phone);
  const box = $('tax-sms');

  if (!mine.length) {
    box.innerHTML = '<div class="notice">Nothing to remind you about today. Nothing is due or late.</div>';
    return;
  }

  box.innerHTML =
    '<div class="sms"><div class="sms-title">SMS sent to your phone (simulated)</div>' +
    mine.map((item) => '<div class="sms-body" style="margin-bottom:8px">' + escapeHtml(item.body) + '</div>').join('') +
    '</div>';
  speak(mine[0].body, 'en');
  loadTax();
});

/* ---------------- payment ---------------- */
function openPayment(id) {
  const record = state.taxRecords.find((item) => item.id === id);
  if (!record) return;
  state.selected = record;

  $('pay-title').textContent = record.taxLabel;
  $('pay-amount').textContent = '₹' + record.total.toLocaleString('en-IN');
  $('pay-breakdown').innerHTML =
    '<tr><td>Tax amount</td><td>₹' + record.amount.toLocaleString('en-IN') + '</td></tr>' +
    '<tr><td>Late fee' + (record.penalty.monthsLate ? ' (' + record.penalty.monthsLate + ' month)' : '') + '</td>' +
      '<td>₹' + record.penalty.amount.toLocaleString('en-IN') + '</td></tr>' +
    '<tr><td>Property</td><td>' + escapeHtml(record.propertyNo) + '</td></tr>' +
    '<tr class="total"><td>Total payable</td><td>₹' + record.total.toLocaleString('en-IN') + '</td></tr>';

  show('payment');
  speak(
    'Total payable is ' + record.total + ' rupees. That is ' + record.amount +
    ' rupees tax and ' + record.penalty.amount + ' rupees late fee. ' +
    'Never say your PIN aloud. Type it only in your UPI app.',
    'en'
  );
}

$('btn-pay-back').addEventListener('click', () => { show('tax'); });

$('btn-pay-done').addEventListener('click', async () => {
  if (!state.selected) return;
  const result = await api('/api/tax/pay', {
    method: 'POST',
    body: { id: state.selected.id, phone: state.selected.phone, method: 'UPI (mock payment screen)' }
  });

  if (!result.ok) {
    toast('Could not record the payment');
    return;
  }

  const receipt = result.data.receipt;
  $('receipt-out').innerHTML =
    '<div class="ticket"><div class="label">Receipt number</div>' +
      '<div class="number" style="font-size:clamp(20px,5vw,28px)">' + escapeHtml(receipt.reference) + '</div>' +
      '<div class="speak-hint">' + escapeHtml(new Date(receipt.paidAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })) + '</div>' +
    '</div>' +
    '<table class="breakdown mt">' +
      '<tr><td>' + escapeHtml(receipt.taxLabel) + '</td><td>₹' + receipt.amount.toLocaleString('en-IN') + '</td></tr>' +
      '<tr><td>Late fee</td><td>₹' + receipt.penalty.toLocaleString('en-IN') + '</td></tr>' +
      '<tr><td>Paid by</td><td>' + escapeHtml(receipt.method) + '</td></tr>' +
      '<tr><td>Property</td><td>' + escapeHtml(receipt.propertyNo) + '</td></tr>' +
      '<tr class="total"><td>Paid</td><td>₹' + receipt.total.toLocaleString('en-IN') + '</td></tr>' +
    '</table>';

  $('receipt-sms').textContent = result.data.sms;
  show('receipt');
  speak(result.data.sms, 'en');
  toast('Payment recorded');
  state.selected = null;
});

$('btn-receipt-tax').addEventListener('click', () => {
  show('tax');
  $('tax-phone').value = state.phone || '';
  loadTax();
});

boot();
