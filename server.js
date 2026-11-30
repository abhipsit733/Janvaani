'use strict';

// Janvaani - voice-first civic complaints and municipal tax reminders.
// Pure Node. No dependencies, no API key needed, one command to start.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const store = require('./src/store');
const complaints = require('./src/complaints');
const tax = require('./src/tax');
const agent = require('./src/agent');
const auth = require('./src/auth');
const users = require('./src/users');
const { parseComplaint, parseTax } = require('./src/extract');
const { scrub, upiIntent, PAYMENT_SAFETY_COPY } = require('./src/upi');
const icons = require('./src/icons');
const T = require('./src/text');

const PORT = Number(process.env.PORT || 3000);

// Locally the assets sit next to this file. On a serverless host (Vercel) they
// are bundled at the deployment root instead, so look in both places.
const PUBLIC_DIR = [
  path.join(__dirname, 'public'),
  path.join(process.cwd(), 'public'),
  path.join(__dirname, '..', 'public')
].find((dir) => fs.existsSync(path.join(dir, 'index.html'))) || path.join(__dirname, 'public');
const MAX_BODY = 64 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

function sendJson(res, status, payload, extraHeaders) {
  const data = JSON.stringify(payload);
  res.writeHead(status, Object.assign({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(data)
  }, extraHeaders || {}));
  res.end(data);
}

// Says no to the cheap, common tricks: content sniffing, framing the app inside
// another site, and scripts or styles arriving from anywhere unexpected.
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'microphone=(self), camera=(), geolocation=()',
  'content-security-policy': [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "script-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ')
};

/* A light guard against a single caller hammering the API. Residents share
   public networks, so the ceiling is generous: it stops scripts and runaway
   loops, not people. */
const RATE_WINDOW = 60 * 1000;
const RATE_MAX = 120;
const rateBuckets = new Map();

function rateKey(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket.remoteAddress || 'unknown';
}

function overRateLimit(req) {
  const key = rateKey(req);
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.start > RATE_WINDOW) {
    rateBuckets.set(key, { start: now, count: 1 });
    if (rateBuckets.size > 5000) {
      for (const [entryKey, value] of rateBuckets) {
        if (now - value.start > RATE_WINDOW) rateBuckets.delete(entryKey);
      }
    }
    return false;
  }
  bucket.count += 1;
  return bucket.count > RATE_MAX;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('body-too-large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('bad-json'));
      }
    });
    req.on('error', reject);
  });
}

function serveIcon(res, pathname) {
  const png = icons.forRoute(pathname);
  if (!png) return false;
  res.writeHead(200, {
    'content-type': 'image/png',
    'cache-control': 'public, max-age=86400',
    'content-length': png.length
  });
  res.end(png);
  return true;
}

function serveStatic(res, pathname) {
  // Browsers ask for this even when an inline icon is declared.
  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    return res.end();
  }
  let route = pathname === '/' ? '/index.html' : pathname;
  if (route === '/admin' || route === '/admin/') route = '/admin.html';
  if (!path.extname(route)) route += '.html';

  const target = path.normalize(path.join(PUBLIC_DIR, route));
  if (!target.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'content-type': 'text/plain' });
    return res.end('Forbidden');
  }

  fs.readFile(target, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(
        '<!doctype html><meta charset="utf-8"><title>Not found</title>' +
        '<body style="font-family:system-ui;background:#0b1020;color:#e8edff;padding:48px">' +
        '<h1>Page not found</h1><p>Go back to <a style="color:#7fe3c1" href="/">Janvaani</a>.</p>'
      );
    }
    const type = MIME[path.extname(target)] || 'application/octet-stream';
    res.writeHead(200, {
      'content-type': type,
      'cache-control': 'no-cache',
      'content-length': data.length
    });
    res.end(data);
  });
}

async function handleApi(req, res, method, pathname, url) {
  if (overRateLimit(req)) {
    return sendJson(res, 429, { error: 'slow-down', message: 'Too many requests. Please wait a minute.' });
  }

  // --- Staff sign-in --------------------------------------------------------
  if (method === 'POST' && pathname === '/api/staff/login') {
    const input = await readBody(req);
    const result = auth.signIn(
      req,
      String(input.username || '').slice(0, 60),
      String(input.password || '').slice(0, 200)
    );
    if (!result.ok) return sendJson(res, result.status, { error: 'sign-in-failed', message: result.message });
    return sendJson(res, 200, { ok: true, expiresAt: result.expiresAt }, { 'set-cookie': result.cookie });
  }

  if (method === 'POST' && pathname === '/api/staff/logout') {
    return sendJson(res, 200, { ok: true }, { 'set-cookie': auth.signOut(req) });
  }

  if (method === 'GET' && pathname === '/api/staff/session') {
    const signedIn = auth.isStaff(req);
    return sendJson(res, 200, {
      signedIn,
      demoPassword: auth.isDefaultPassword() && !process.env.ADMIN_PASSWORD,
      demoUsername: auth.isDefaultUsername() && !process.env.ADMIN_USERNAME ? auth.demoUsername() : ''
    });
  }

  // Everything below this line is for staff only.
  const staffOnly = pathname.startsWith('/api/admin/') || pathname === '/api/tax/reminder-day';
  if (staffOnly && !auth.isStaff(req)) {
    return sendJson(res, 401, { error: 'sign-in-required', message: 'Please sign in to the staff console.' });
  }

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      app: 'janvaani',
      storage: store.isPersistent() ? 'file' : 'memory',
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString()
    });
  }

  if (method === 'GET' && pathname === '/api/config') {
    return sendJson(res, 200, {
      aiEnabled: Boolean(process.env.OPENAI_API_KEY),
      storage: store.isPersistent() ? 'file' : 'memory',
      today: T.todayISO(),
      payments: PAYMENT_SAFETY_COPY,
      pinRule: 'Janvaani never asks for, hears, repeats or stores a PIN, OTP or card number.'
    });
  }

  // --- Understanding speech -------------------------------------------------
  if (method === 'POST' && pathname === '/api/parse/complaint') {
    const input = await readBody(req);
    const guard = scrub(input.text);
    if (guard.blocked) return sendJson(res, 200, { kind: 'blocked', blocked: true, warning: guard.warning });
    if (!guard.text) return sendJson(res, 400, { error: 'empty', message: 'Say or type a complaint first.' });
    const parsed = await parseComplaint(guard.text);
    return sendJson(res, 200, { ...parsed, guardWarning: guard.warning || null, text: guard.text });
  }

  if (method === 'POST' && pathname === '/api/parse/tax') {
    const input = await readBody(req);
    const guard = scrub(input.text);
    if (guard.blocked) return sendJson(res, 200, { kind: 'blocked', blocked: true, warning: guard.warning });
    if (!guard.text) return sendJson(res, 400, { error: 'empty', message: 'Say or type what you need.' });
    const parsed = parseTax(guard.text);
    return sendJson(res, 200, { ...parsed, guardWarning: guard.warning || null, text: guard.text });
  }

  // --- The assistant: one conversation that does every job -----------------
  if (method === 'POST' && pathname === '/api/agent') {
    const input = await readBody(req);
    const result = await agent.turn(input.session, input.text);
    return sendJson(res, 200, result);
  }

  // --- Complaints -----------------------------------------------------------
  if (method === 'POST' && pathname === '/api/complaints') {
    const input = await readBody(req);
    const phone = complaints.cleanPhone(input.phone);
    if (phone.length !== 10) {
      return sendJson(res, 400, { error: 'phone', message: 'A 10 digit mobile number is needed for updates.' });
    }
    if (!input.location || String(input.location).trim().length < 3) {
      return sendJson(res, 400, {
        error: 'location',
        message: 'I cannot file a complaint without a location. Where exactly is the problem?'
      });
    }
    const guard = scrub(input.transcript);
    const entry = complaints.create({
      phone,
      category: input.category,
      categoryLabel: input.categoryLabel,
      department: input.department,
      urgency: input.urgency,
      location: String(input.location).trim().slice(0, 160),
      landmark: input.landmark,
      ward: input.ward,
      daysOpen: input.daysOpen,
      language: input.language,
      transcript: guard.blocked ? '' : guard.text
    });
    const smsBody =
      'Janvaani: complaint ' + entry.ticket + ' recorded for ' + entry.location +
      '. Department: ' + entry.department + '. You will get updates on this number.';
    return sendJson(res, 201, { ok: true, complaint: complaints.decorate(entry), sms: smsBody });
  }

  if (method === 'POST' && pathname === '/api/complaints/lookup') {
    const input = await readBody(req);
    const result = complaints.lookup(input.phone, input.ticket);
    if (!result.found) {
      const message = result.reason === 'ticket'
        ? 'No complaint found with that ticket number.'
        : 'That ticket number does not belong to that mobile number.';
      return sendJson(res, 404, { error: 'not-found', message });
    }
    return sendJson(res, 200, { ok: true, complaint: result.complaint });
  }

  if (method === 'GET' && pathname === '/api/complaints/recent') {
    // A phone number is required: without one this would hand out the whole
    // complaint book to anybody who asked.
    const phone = complaints.cleanPhone(url.searchParams.get('phone') || '');
    if (phone.length !== 10) {
      return sendJson(res, 400, { error: 'phone', message: 'A 10 digit mobile number is needed.' });
    }
    const rows = complaints.list().filter((item) => item.phone === phone);
    return sendJson(res, 200, { complaints: rows.slice(0, 10) });
  }

  // --- Tax ------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/tax') {
    const phone = url.searchParams.get('phone') || '';
    const result = tax.forPhone(phone);
    const owner = tax.ownerOf(phone);
    return sendJson(res, 200, {
      ...result,
      owner,
      message: result.found
        ? null
        : 'No tax record found for that number. Please contact your ward office.'
    });
  }

  // A resident asking for their own reminder. Never runs the whole ward.
  if (method === 'POST' && pathname === '/api/tax/remind-me') {
    const input = await readBody(req);
    const phone = tax.cleanPhone(input.phone);
    if (phone.length !== 10) {
      return sendJson(res, 400, { error: 'phone', message: 'Enter a 10 digit mobile number first.' });
    }
    const result = tax.sendReminders(T.todayISO(), phone);
    return sendJson(res, 200, { ok: true, ...result });
  }

  if (method === 'POST' && pathname === '/api/tax/reminder-day') {
    const input = await readBody(req);
    const today = input.today && /^\d{4}-\d{2}-\d{2}$/.test(input.today) ? input.today : T.todayISO();
    const result = tax.sendReminders(today);
    return sendJson(res, 200, { ok: true, ...result });
  }

  if (method === 'POST' && pathname === '/api/tax/pay') {
    const input = await readBody(req);
    // The number the bill belongs to has to come with the payment, so a guessed
    // record id cannot be used to settle somebody else's bill.
    const claimed = tax.cleanPhone(input.phone);
    const record = tax.byId(input.id);
    if (!record) return sendJson(res, 404, { error: 'not-found', message: 'No such tax record.' });
    if (claimed.length !== 10 || claimed !== record.phone) {
      return sendJson(res, 403, {
        error: 'wrong-phone',
        message: 'That bill does not belong to this mobile number.'
      });
    }
    const result = tax.pay(input.id, input.method);
    if (!result.ok) return sendJson(res, 404, { error: 'not-found', message: 'No such tax record.' });
    return sendJson(res, 200, {
      ok: true,
      receipt: result.receipt,
      receiptNumber: result.receipt.reference,
      sms: 'Janvaani: payment of Rs ' + result.receipt.total + ' received for ' +
        result.receipt.taxLabel + ' (' + result.receipt.propertyNo + '). Receipt ' +
        result.receipt.reference + '. Janvaani never saw your PIN.'
    });
  }

  if (method === 'POST' && pathname === '/api/tax/upi-intent') {
    const input = await readBody(req);
    return sendJson(res, 200, {
      intent: upiIntent({
        amount: Number(input.amount || 0),
        note: input.note || 'Municipal tax',
        ref: input.ref || String(Date.now())
      }),
      noPinIncluded: true
    });
  }

  if (method === 'GET' && pathname === '/api/receipts') {
    const phone = url.searchParams.get('phone') || '';
    return sendJson(res, 200, { receipts: tax.receipts(phone) });
  }

  // --- Admin ----------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/admin/overview') {
    return sendJson(res, 200, {
      today: T.todayISO(),
      complaints: complaints.list(),
      complaintStats: complaints.stats(),
      taxSummary: tax.summary(),
      taxTypes: tax.TAX_TYPES,
      taxRecords: store.data().taxRecords.map((record) => tax.decorate(record)),
      receipts: store.data().receipts.slice(0, 40),
      users: users.overview(),
      statuses: complaints.STATUSES,
      storage: store.isPersistent() ? 'file' : 'memory',
      demoPassword: auth.isDefaultPassword() && !process.env.ADMIN_PASSWORD,
      demoUsername: auth.isDefaultUsername() && !process.env.ADMIN_USERNAME ? auth.demoUsername() : ''
    });
  }

  // A clerk raising a tax bill for a mobile number. The resident sees it the
  // moment they open "Pay my tax" with that number.
  if (method === 'POST' && pathname === '/api/admin/tax') {
    const input = await readBody(req);
    const result = tax.create(input);
    if (!result.ok) {
      return sendJson(res, 400, { error: result.error, message: result.message });
    }
    return sendJson(res, 201, { ok: true, record: result.record, sms: result.sms });
  }

  if (method === 'POST' && pathname === '/api/admin/status') {
    const input = await readBody(req);
    const result = complaints.advance(input.id || input.ticket, input.status, input.note);
    if (!result.ok) {
      if (result.reason === 'closed') {
        return sendJson(res, 409, {
          error: 'ticket-closed',
          message: 'This ticket is resolved. Its status can no longer be changed.'
        });
      }
      return sendJson(res, 400, { error: 'bad-request', message: 'Unknown ticket or status.' });
    }
    return sendJson(res, 200, { ok: true, complaint: complaints.decorate(result.entry) });
  }

  if (method === 'POST' && pathname === '/api/admin/reset') {
    store.reset();
    return sendJson(res, 200, { ok: true, message: 'Demo data restored.' });
  }

  return sendJson(res, 404, { error: 'not-found', message: 'No such API route: ' + pathname });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  try {
    if (url.pathname.startsWith('/api/')) {
      return await handleApi(req, res, req.method, url.pathname, url);
    }
    // The home screen icon is drawn in code, so it always exists.
    if (serveIcon(res, url.pathname)) return;
    return serveStatic(res, url.pathname);
  } catch (err) {
    const status = err.message === 'bad-json' ? 400 : err.message === 'body-too-large' ? 413 : 500;
    console.error('[janvaani]', req.method, url.pathname, err.message);
    if (!res.headersSent) {
      sendJson(res, status, {
        error: 'request-failed',
        message: status === 500 ? 'Something went wrong on the server.' : 'That request was not readable.'
      });
    }
  }
});

store.init();
auth.ensureStaff();

// Started directly with `node server.js` (local run or Docker).
if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    const persistent = store.isPersistent();
    console.log('');
    console.log('  Janvaani is running');
    console.log('  --------------------------------------');
    console.log('  App      : http://localhost:' + PORT);
    console.log('  Staff    : http://localhost:' + PORT + '/admin');
    console.log('  Storage  : ' + (persistent ? 'data/db.json' : 'memory only (disk not writable)'));
    console.log('  Staff pw : ' + (process.env.ADMIN_PASSWORD
      ? 'from ADMIN_PASSWORD'
      : auth.isDefaultPassword() ? 'DEMO default - set ADMIN_PASSWORD before going live' : 'set'));
    console.log('  AI key   : ' + (process.env.OPENAI_API_KEY ? 'set (optional)' : 'not set - built-in understanding in use'));
    console.log('');
  });

  process.on('SIGTERM', () => {
    server.close(() => process.exit(0));
  });
  process.on('SIGINT', () => {
    server.close(() => process.exit(0));
  });
}

// When imported by a serverless function, pass its requests to the same
// request listener the local server uses.
module.exports = (req, res) => server.emit('request', req, res);
module.exports.server = server;
