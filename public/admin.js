/* Staff console.
   Sign in, read everything a resident sent, answer it, and watch the money. */
'use strict';

const $ = (id) => document.getElementById(id);

const STATUS_LABELS = {
  received: 'Received',
  acknowledged: 'Acknowledged',
  assigned: 'Assigned',
  in_progress: 'Work in progress',
  resolved: 'Resolved',
  no_action: 'No action yet'
};

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

let toastTimer = null;
function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 3000);
}

async function api(path, options) {
  const response = await fetch(path, {
    method: options && options.method ? options.method : 'GET',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: options && options.body ? JSON.stringify(options.body) : undefined
  });
  let data = {};
  try { data = await response.json(); } catch (err) { data = {}; }
  return { ok: response.ok, status: response.status, data };
}

/* ---------------- sign in ---------------- */

function showGate(showDemoHint, demoUsername) {
  $('gate').hidden = false;
  $('console').hidden = true;
  $('btn-logout').hidden = true;
  // The demo details are on the page already. Only hide them once the server
  // tells us real credentials are in use, so a slow or failed request never
  // leaves someone staring at an empty card.
  if (typeof showDemoHint === 'boolean') $('demo-hint').hidden = !showDemoHint;
  if (demoUsername) $('demo-username').textContent = demoUsername;
  $('username').focus();
}

function showConsole() {
  $('gate').hidden = true;
  $('console').hidden = false;
  $('btn-logout').hidden = false;
}

async function checkSession() {
  const result = await api('/api/staff/session');
  if (result.ok && result.data.signedIn) {
    showConsole();
    load();
  } else {
    showGate(
      result.ok ? Boolean(result.data.demoPassword || result.data.demoUsername) : undefined,
      result.ok ? result.data.demoUsername : ''
    );
  }
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button');
  button.disabled = true;
  $('login-error').textContent = '';
  const result = await api('/api/staff/login', {
    method: 'POST',
    body: { username: $('username').value, password: $('password').value }
  });
  button.disabled = false;
  if (!result.ok) {
    $('login-error').textContent = result.data.message || 'Could not sign in.';
    return;
  }
  $('password').value = '';
  showConsole();
  load();
});

$('btn-logout').addEventListener('click', async () => {
  await api('/api/staff/logout', { method: 'POST', body: {} });
  showGate();
});

/* ---------------- the overview ---------------- */

async function load() {
  const result = await api('/api/admin/overview');
  if (result.status === 401) {
    showGate();
    return;
  }
  if (!result.ok) {
    $('complaints').innerHTML = '<p class="muted">Could not load the overview.</p>';
    return;
  }
  const data = result.data;
  renderComplaints(data);
  fillTaxTypes(data.taxTypes);
  renderTax(data);
}

/* ---------------- tax bills ---------------- */

const TAX_STATE_LABELS = {
  paid: 'Paid',
  overdue: 'Overdue',
  'due-soon': 'Due soon',
  upcoming: 'Upcoming'
};

const FALLBACK_TAX_TYPES = [
  { key: 'property', label: 'Property tax' },
  { key: 'water', label: 'Water tax' },
  { key: 'drainage', label: 'Drainage / sewerage tax' },
  { key: 'other', label: 'Municipal tax' }
];

function fillTaxTypes(types) {
  const select = $('tax-new-type');
  if (select.options.length) return;
  const list = Array.isArray(types) && types.length ? types : FALLBACK_TAX_TYPES;
  select.innerHTML = list.map((type) =>
    '<option value="' + escapeHtml(type.key) + '">' + escapeHtml(type.label) + '</option>'
  ).join('');
}

function renderTax(data) {
  const summary = data.taxSummary || { outstanding: 0, overdue: 0, receipts: 0 };
  $('tax-summary').textContent =
    '₹' + Number(summary.outstanding || 0).toLocaleString('en-IN') + ' outstanding · ' +
    Number(summary.overdue || 0) + ' overdue · ' +
    Number(summary.receipts || 0) + ' receipt(s) issued';

  const rows = data.taxRecords || [];
  if (!rows.length) {
    $('tax').innerHTML = '<p class="muted">No tax records yet. Send the first bill above.</p>';
    return;
  }

  $('tax').innerHTML =
    '<table class="data"><thead><tr>' +
      '<th>Mobile</th><th>Property</th><th>Tax</th><th>Due</th><th>Total</th><th>State</th>' +
    '</tr></thead><tbody>' +
    rows.map((record) =>
      '<tr>' +
        '<td><strong>' + escapeHtml(record.phone) + '</strong>' +
          (record.ownerName ? '<div class="tiny muted">' + escapeHtml(record.ownerName) + '</div>' : '') +
        '</td>' +
        '<td>' + escapeHtml(record.propertyNo) + '</td>' +
        '<td>' + escapeHtml(record.taxLabel) + '</td>' +
        '<td>' + escapeHtml(record.dueDateNice || record.dueDate || '—') + '</td>' +
        '<td><strong>₹' + Number(record.total || 0).toLocaleString('en-IN') + '</strong>' +
          (record.penalty && record.penalty.amount
            ? '<div class="tiny muted">incl. ₹' + record.penalty.amount + ' late fee</div>'
            : '') +
        '</td>' +
        '<td><span class="pill ' + escapeHtml(record.state) + '">' +
          escapeHtml(TAX_STATE_LABELS[record.state] || record.state) + '</span></td>' +
      '</tr>'
    ).join('') +
    '</tbody></table>';
}

function defaultDueDate() {
  return new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

$('tax-new-due').value = defaultDueDate();

$('tax-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('btn-send-tax');
  const body = {
    phone: $('tax-new-phone').value,
    ownerName: $('tax-new-owner').value,
    propertyNo: $('tax-new-property').value,
    taxType: $('tax-new-type').value,
    amount: $('tax-new-amount').value,
    dueDate: $('tax-new-due').value
  };

  button.disabled = true;
  const result = await api('/api/admin/tax', { method: 'POST', body });
  button.disabled = false;

  if (result.status === 401) {
    showGate();
    return;
  }
  if (!result.ok) {
    toast(result.data.message || 'Could not send that bill');
    return;
  }

  const record = result.data.record;
  $('tax-sent').innerHTML =
    '<div class="sms" style="margin-top:14px">' +
      '<div class="sms-title">SMS sent to ' + escapeHtml(record.phone) + ' (simulated)</div>' +
      '<div class="sms-body">' + escapeHtml(result.data.sms) + '</div>' +
    '</div>' +
    '<p class="tiny muted" style="margin-top:8px">' +
      'It now shows in the resident app when ' + escapeHtml(record.phone) +
      ' is entered under “Pay my tax”.' +
    '</p>';

  const keepType = body.taxType;
  event.target.reset();
  $('tax-new-due').value = defaultDueDate();
  $('tax-new-type').value = keepType;

  load();
  toast('Tax bill sent to ' + record.phone);
});

/* Small line icons drawn in code, so nothing extra has to load. */
const STEP_ICONS = {
  received: '<path d="M3 7h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/><path d="M3 13h5l2 3h4l2-3h5"/>',
  acknowledged: '<path d="M2 12s3.6-6.2 10-6.2S22 12 22 12s-3.6 6.2-10 6.2S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/>',
  assigned: '<circle cx="12" cy="8" r="3.2"/><path d="M5 20c1.5-3.5 4-5 7-5s5.5 1.5 7 5"/>',
  in_progress: '<path d="M14.5 6.5a4 4 0 1 0 5 5L13 18l-3 3-3-3 3-3 4.5-8.5z"/>',
  resolved: '<path d="M4.5 12.5l5 5L19.5 7"/>',
  no_action: '<path d="M6 6l12 12M18 6L6 18"/>'
};

const STEP_TONES = {
  received: 'sky',
  acknowledged: 'amber',
  assigned: 'violet',
  in_progress: 'orange',
  resolved: 'mint',
  no_action: 'rose'
};

function urgencyChip(value) {
  const key = value === 'high' ? 'high' : value === 'low' ? 'low' : 'medium';
  const text = key === 'high' ? 'Urgent' : key === 'low' ? 'Low' : 'Normal';
  return '<span class="u-chip u-' + key + '">' + text + '</span>';
}

function detailRow(row) {
  const timeline = (row.timeline || []).map((item) => {
    const tone = STEP_TONES[item.status] || 'sky';
    const icon = STEP_ICONS[item.status] || STEP_ICONS.received;
    return (
      '<li class="history-item ' + tone + '">' +
        '<span class="history-dot" aria-hidden="true"><svg viewBox="0 0 24 24">' + icon + '</svg></span>' +
        '<div class="history-label">' + escapeHtml(STATUS_LABELS[item.status] || item.status) + '</div>' +
        '<div class="history-note">' + escapeHtml(item.note) + '</div>' +
        '<div class="history-when">' +
          escapeHtml(new Date(item.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })) +
        '</div>' +
      '</li>'
    );
  }).join('');

  const place = [row.location, row.landmark, row.ward ? 'Ward ' + row.ward : '']
    .filter(Boolean).join(' · ');

  const options = Object.keys(STATUS_LABELS).map((key) =>
    '<option value="' + key + '"' + (key === row.status ? ' selected' : '') + '>' +
      STATUS_LABELS[key] + '</option>'
  ).join('');

  // Once a ticket is resolved it is closed for good, so the controls stay put.
  const closed = row.status === 'resolved';
  const off = closed ? ' disabled' : '';

  return (
    '<tr class="detail-row" hidden><td colspan="6"><div class="detail">' +
      '<div>' +
        '<h4>What the resident said</h4>' +
        '<p class="said">“' + escapeHtml(row.transcript || 'No words were recorded for this one.') + '”</p>' +
        '<ul class="facts">' +
          '<li><span class="k">Problem</span><span class="v">' +
            escapeHtml(row.categoryLabel || 'Civic problem') + '</span></li>' +
          '<li><span class="k">Landmark / Ward</span><span class="v">' +
            escapeHtml(place || 'Not given') + '</span></li>' +
          '<li><span class="k">Urgency</span><span class="v">' +
            urgencyChip(row.urgency) + '</span></li>' +
        '</ul>' +
        '<div class="detail-actions' + (closed ? ' closed' : '') + '">' +
          '<select class="status-select" data-id="' + escapeHtml(row.id) + '"' + off + '>' + options + '</select>' +
          '<input type="text" maxlength="180" placeholder="What did the office do? (optional)" ' +
            'data-note="' + escapeHtml(row.id) + '"' + off + '>' +
          '<button class="btn primary small" type="button" data-save="' + escapeHtml(row.id) + '"' + off + '>Save update</button>' +
        '</div>' +
        (closed
          ? '<p class="detail-closed">This ticket is resolved. Its status can no longer be changed.</p>'
          : '') +
      '</div>' +
      '<div>' +
        '<h4>History</h4>' +
        '<ul class="history-list">' + timeline + '</ul>' +
      '</div>' +
    '</div></td></tr>'
  );
}

function renderComplaints(data) {
  const rows = (data.complaints || []).slice().sort((a, b) => b.ageDays - a.ageDays);

  if (!rows.length) {
    $('complaints').innerHTML = '<p class="muted">No complaints yet. File one in the resident app.</p>';
    return;
  }

  $('complaints').innerHTML =
    '<table class="data"><thead><tr>' +
      '<th>Ticket</th><th>Problem</th><th>Where</th><th>Age</th><th>Status</th><th></th>' +
    '</tr></thead><tbody>' +
    rows.map((row) =>
      '<tr>' +
        '<td><strong>' + escapeHtml(row.ticket) + '</strong><div class="tiny muted">' +
          escapeHtml(row.phone) + '</div></td>' +
        '<td>' + escapeHtml(row.categoryLabel) +
          (row.urgency === 'high' ? '<div class="tiny urgent">urgent</div>' : '') + '</td>' +
        '<td>' + escapeHtml(row.location || '—') + '</td>' +
        '<td>' + row.ageDays + 'd</td>' +
        '<td><span class="pill ' + escapeHtml(row.status) + '">' + escapeHtml(row.statusLabel) + '</span></td>' +
        '<td><button class="linkish" type="button" data-open="' + escapeHtml(row.ticket) + '">Open</button></td>' +
      '</tr>' + detailRow(row)
    ).join('') +
    '</tbody></table>';

  // One click opens the row underneath, and only one at a time stays open.
  document.querySelectorAll('[data-open]').forEach((button) => {
    button.addEventListener('click', () => {
      const detail = button.closest('tr').nextElementSibling;
      if (!detail) return;
      const willOpen = detail.hidden;
      document.querySelectorAll('.detail-row').forEach((node) => { node.hidden = true; });
      detail.hidden = !willOpen;
      button.textContent = willOpen ? 'Close' : 'Open';
      document.querySelectorAll('[data-open]').forEach((other) => {
        if (other !== button) other.textContent = 'Open';
      });
    });
  });

  document.querySelectorAll('[data-save]').forEach((button) => {
    button.addEventListener('click', async () => {
      const id = button.getAttribute('data-save');
      const select = document.querySelector('.status-select[data-id="' + id + '"]');
      const note = document.querySelector('[data-note="' + id + '"]');
      if (button.disabled || (select && select.disabled)) return;
      const result = await api('/api/admin/status', {
        method: 'POST',
        body: { id, status: select.value, note: note && note.value ? note.value : '' }
      });
      if (result.ok) {
        toast('Ticket updated to ' + STATUS_LABELS[select.value]);
        load();
      } else {
        toast('Could not update that ticket');
      }
    });
  });
}

$('btn-reset').addEventListener('click', async () => {
  if (!confirm('Restore the demo data? Everything filed in this copy will be replaced.')) return;
  const result = await api('/api/admin/reset', { method: 'POST', body: {} });
  if (result.ok) {
    toast('Demo data restored');
    load();
  }
});

checkSession();
