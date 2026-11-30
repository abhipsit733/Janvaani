'use strict';

/* Janvaani assistant - the conversation the microphone opens.
   Everything shown here comes from /api/agent, so the assistant and the screens
   can never disagree. app.js still owns the views; this file owns the chat. */

const agent = {
  session: 'web-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36),
  busy: false,
  started: false,
  quiet: false
};

const node = (id) => document.getElementById(id);

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function threadScroll() {
  const thread = node('agent-thread');
  thread.scrollTop = thread.scrollHeight;
}

function agentBubble(text, kind, tag) {
  const thread = node('agent-thread');
  const bubble = document.createElement('div');
  bubble.className = 'bubble ' + (kind || 'app');
  if (tag) {
    const label = document.createElement('span');
    label.className = 'tag';
    label.textContent = tag;
    bubble.append(label);
  }
  bubble.append(document.createTextNode(text));
  thread.append(bubble);
  threadScroll();
  return bubble;
}

function agentChoices(labels) {
  const box = node('agent-choices');
  box.innerHTML = '';
  (labels || []).forEach((label) => {
    const button = document.createElement('button');
    button.className = 'chip';
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => {
      box.innerHTML = '';
      agentSend(label);
    });
    box.append(button);
  });
}

/* ---------------- cards the assistant can attach ---------------- */

function taxRow(record) {
  const stateLabel = {
    paid: 'Paid', overdue: 'Overdue', 'due-soon': 'Due soon', upcoming: 'Upcoming'
  }[record.state] || record.state;

  const meta = record.paid
    ? 'Paid · ' + esc(record.dueDateNice)
    : esc(record.dueDateNice) + (record.state === 'overdue'
      ? ' · ' + record.penalty.daysLate + ' day(s) late'
      : ' · in ' + record.daysLeft + ' day(s)');

  return '<div class="record ' + esc(record.state) + '">' +
      '<div class="record-head">' +
        '<div><h4>' + esc(record.taxLabel) + '</h4>' +
        '<div class="meta">' + esc(record.propertyNo) + ' · ' + meta + '</div></div>' +
        '<span class="pill ' + esc(record.state) + '">' + esc(stateLabel) + '</span>' +
      '</div>' +
      '<div class="money">₹' + Number(record.total).toLocaleString('en-IN') +
        (record.penalty && record.penalty.amount
          ? '<small>includes ₹' + record.penalty.amount + ' late fee</small>'
          : '') +
      '</div>' +
    '</div>';
}

function agentCard(card) {
  const wrap = document.createElement('div');
  wrap.className = 'agent-card';

  if (card.type === 'ticket') {
    wrap.innerHTML =
      '<div class="ticket">' +
        '<div class="label">Your ticket number</div>' +
        '<div class="number">' + esc(card.ticket) + '</div>' +
        '<div class="speak-hint">Spoken as: ' + esc(card.spoken) + '</div>' +
      '</div>' +
      '<p class="tiny muted mt">' + esc(card.categoryLabel) + ' · ' + esc(card.location) +
        ' · ' + esc(card.department) + ' · ' + esc(card.statusLabel) + '</p>';
  } else if (card.type === 'readback') {
    wrap.innerHTML = '<div class="readback"><dl>' +
      card.rows.map(([key, value]) => '<dt>' + esc(key) + '</dt><dd>' + esc(value) + '</dd>').join('') +
      '</dl></div>';
  } else if (card.type === 'tax') {
    wrap.innerHTML =
      (card.owner
        ? '<p class="tiny muted">Property ' + esc(card.owner.propertyNo) + ' · ' + esc(card.owner.ownerName) + '</p>'
        : '') +
      card.records.map(taxRow).join('');
  } else if (card.type === 'receipt') {
    wrap.innerHTML = '<div class="readback"><dl>' +
      '<dt>Receipt</dt><dd>' + esc(card.reference) + '</dd>' +
      '<dt>Paid</dt><dd>₹' + Number(card.total).toLocaleString('en-IN') + '</dd>' +
      '<dt>Tax</dt><dd>' + esc(card.taxLabel) + '</dd>' +
      '<dt>Property</dt><dd>' + esc(card.propertyNo) + '</dd>' +
      '</dl></div>';
  } else if (card.type === 'status') {
    wrap.innerHTML =
      '<div class="readback"><dl>' +
        '<dt>Ticket</dt><dd>' + esc(card.ticket) + '</dd>' +
        '<dt>Status</dt><dd>' + esc(card.statusLabel) + '</dd>' +
        '<dt>Problem</dt><dd>' + esc(card.categoryLabel) + '</dd>' +
        '<dt>Place</dt><dd>' + esc(card.location) + '</dd>' +
        '<dt>Age</dt><dd>' + card.ageDays + ' day(s)</dd>' +
      '</dl></div>' +
      '<ul class="timeline">' +
        card.timeline.map((item) =>
          '<li class="done"><div class="t-label">' + esc(item.label) + '</div>' +
          '<div class="t-when">' + esc(item.at) + '</div>' +
          (item.note ? '<div class="t-when">' + esc(item.note) + '</div>' : '') +
          '</li>').join('') +
      '</ul>';
  }

  return wrap;
}

/* ---------------- talking to the assistant ---------------- */

async function agentSend(text) {
  if (agent.busy) return;
  const input = node('agent-input');
  const value = String(text == null ? (input ? input.value : '') : text).trim();
  if (input) input.value = '';
  if (value) agentBubble(value, 'user', 'You');

  agent.busy = true;
  const thinking = agentBubble('Thinking…', 'app', 'Janvaani');

  try {
    const response = await fetch('/api/agent', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: agent.session, text: value })
    });
    const data = await response.json();
    thinking.remove();
    if (!response.ok) throw new Error('failed');

    agentBubble(data.reply, 'app', 'Janvaani');
    (data.cards || []).forEach((card) => {
      node('agent-thread').append(agentCard(card));
      threadScroll();
    });
    agentChoices(data.choices);

    if (agent.quiet) {
      // The resident tapped the microphone: listen instead of letting the
      // assistant's own voice get picked up.
      agent.quiet = false;
      agentListen();
    } else {
      speak(data.speech || data.reply, 'en');
    }
  } catch (err) {
    thinking.remove();
    agentBubble('I could not reach the server. Check that the app is running, then try again.', 'warn', 'Janvaani');
  } finally {
    agent.busy = false;
  }
}

function agentListen() {
  listen({
    onInterim: (text) => {
      const input = node('agent-input');
      if (input) input.value = text;
    },
    onFinal: (text) => {
      const input = node('agent-input');
      if (input) input.value = '';
      agentSend(text);
    },
    onError: (code) => {
      const denied = code === 'not-allowed' || code === 'service-not-allowed';
      agentBubble(
        denied
          ? 'The microphone is blocked on this address. Type your answer instead — everything works the same.'
          : 'I did not hear that. Tap Speak again, or type it below.',
        'warn',
        'Janvaani'
      );
    }
  });
}

function openAgent(withVoice) {
  show('agent');
  if (!agent.started) {
    agent.started = true;
    agent.quiet = Boolean(withVoice);
    agentSend('');
    return;
  }
  if (withVoice) agentListen();
  else if (node('agent-input')) node('agent-input').focus();
}

/* ---------------- wiring ---------------- */

node('agent-send').addEventListener('click', () => agentSend());
node('agent-input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    agentSend();
  }
});
node('agent-mic').addEventListener('click', () => agentListen());
node('agent-home').addEventListener('click', () => show('home'));
node('agent-restart').addEventListener('click', () => {
  agent.session = 'web-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
  node('agent-thread').innerHTML = '';
  node('agent-choices').innerHTML = '';
  agent.busy = false;
  agentSend('');
});

// The microphone and the report card open the assistant. Cloning the buttons
// drops the listeners app.js put on them, so one tap starts one thing.
[['mic-btn', true], ['go-report', true], ['btn-ticket-again', false]].forEach(([id, voice]) => {
  const button = node(id);
  if (!button) return;
  const fresh = button.cloneNode(true);
  button.replaceWith(fresh);
  fresh.addEventListener('click', () => openAgent(voice));
});
