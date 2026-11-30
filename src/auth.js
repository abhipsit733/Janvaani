'use strict';

/* Staff sign-in.

   One password, kept as a salted scrypt hash, exchanged for a random session
   cookie. Nothing about the password is ever stored in a form that can be read
   back, and a wrong guess gets slower the more often it is tried.

   Sessions live in memory. That is on purpose: a restart signs everyone out
   instead of leaving old keys working. A single server (or one container) is
   the deployment this app targets. */

const crypto = require('crypto');
const store = require('./store');

const COOKIE = 'jv_staff';
const SESSION_TTL = 8 * 60 * 60 * 1000; // one working day
const MAX_SESSIONS = 200;
const MAX_ATTEMPTS = 6;
const ATTEMPT_WINDOW = 10 * 60 * 1000;

const sessions = new Map();
const attempts = new Map();

const DEFAULT_PASSWORD = 'janvaani2026';
const DEFAULT_USERNAME = 'admin';

function passwordFromEnv() {
  const value = String(process.env.ADMIN_PASSWORD || '').trim();
  return value.length >= 6 ? value : '';
}

function usernameFromEnv() {
  const value = String(process.env.ADMIN_USERNAME || '').trim();
  return value.length >= 3 ? value.slice(0, 40) : '';
}

// Case and stray spaces do not decide who gets in.
function sameName(a, b) {
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}

function hashPassword(password, salt) {
  const useSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), useSalt, 64).toString('hex');
  return useSalt + ':' + hash;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(String(password), salt, 64);
  const known = Buffer.from(hash, 'hex');
  if (candidate.length !== known.length) return false;
  return crypto.timingSafeEqual(candidate, known);
}

// Created once, on the first start, from ADMIN_PASSWORD when it is set.
function ensureStaff() {
  const db = store.data();
  if (!db.staff || !db.staff.passwordHash) {
    const fromEnv = passwordFromEnv();
    const nameFromEnv = usernameFromEnv();
    db.staff = {
      username: nameFromEnv || DEFAULT_USERNAME,
      usingDefaultUsername: !nameFromEnv,
      passwordHash: hashPassword(fromEnv || DEFAULT_PASSWORD),
      usingDefault: !fromEnv,
      updatedAt: new Date().toISOString()
    };
    store.save();
  } else if (!db.staff.username) {
    // Older data files were password-only; give them a name once.
    const nameFromEnv = usernameFromEnv();
    db.staff.username = nameFromEnv || DEFAULT_USERNAME;
    db.staff.usingDefaultUsername = !nameFromEnv;
    store.save();
  }
  return db.staff;
}

function isDefaultPassword() {
  const db = store.data();
  return Boolean(db.staff && db.staff.usingDefault);
}

function isDefaultUsername() {
  const db = store.data();
  return Boolean(db.staff && db.staff.usingDefaultUsername);
}

function demoUsername() {
  const db = store.data();
  return (db.staff && db.staff.username) || DEFAULT_USERNAME;
}

/* ---------------- attempts ---------------- */

function keyFor(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket.remoteAddress || 'unknown';
}

function tooManyAttempts(req) {
  const entry = attempts.get(keyFor(req));
  if (!entry) return false;
  if (Date.now() - entry.first > ATTEMPT_WINDOW) {
    attempts.delete(keyFor(req));
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function noteFailure(req) {
  const key = keyFor(req);
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.first > ATTEMPT_WINDOW) {
    attempts.set(key, { first: Date.now(), count: 1 });
    return;
  }
  entry.count += 1;
}

function clearFailures(req) {
  attempts.delete(keyFor(req));
}

/* ---------------- sessions ---------------- */

function parseCookies(req) {
  const header = String(req.headers.cookie || '');
  const out = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

function isSecure(req) {
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function cookieHeader(req, value, maxAgeSeconds) {
  const bits = [
    COOKIE + '=' + encodeURIComponent(value),
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=' + maxAgeSeconds
  ];
  if (isSecure(req)) bits.push('Secure');
  return bits.join('; ');
}

function prune() {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (session.expires < now) sessions.delete(id);
  }
  if (sessions.size <= MAX_SESSIONS) return;
  const oldest = [...sessions.entries()].sort((a, b) => a[1].expires - b[1].expires)[0];
  if (oldest) sessions.delete(oldest[0]);
}

function signIn(req, username, password) {
  const staff = ensureStaff();
  if (tooManyAttempts(req)) {
    return { ok: false, status: 429, message: 'Too many attempts. Wait ten minutes and try again.' };
  }
  const nameOk = sameName(username, staff.username);
  const passOk = verifyPassword(password, staff.passwordHash);
  if (!nameOk || !passOk) {
    noteFailure(req);
    return { ok: false, status: 401, message: 'That username or password is not right.' };
  }
  clearFailures(req);
  prune();
  const id = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + SESSION_TTL;
  sessions.set(id, { expires, createdAt: Date.now() });
  return {
    ok: true,
    cookie: cookieHeader(req, id, Math.floor(SESSION_TTL / 1000)),
    expiresAt: new Date(expires).toISOString()
  };
}

function signOut(req) {
  const id = parseCookies(req)[COOKIE];
  if (id) sessions.delete(id);
  return cookieHeader(req, '', 0);
}

function currentSession(req) {
  const id = parseCookies(req)[COOKIE];
  if (!id) return null;
  const session = sessions.get(id);
  if (!session) return null;
  if (session.expires < Date.now()) {
    sessions.delete(id);
    return null;
  }
  // Sliding window: a working day without use signs you out.
  session.expires = Date.now() + SESSION_TTL;
  return session;
}

function isStaff(req) {
  return Boolean(currentSession(req));
}

module.exports = {
  COOKIE,
  signIn,
  signOut,
  isStaff,
  currentSession,
  ensureStaff,
  isDefaultPassword,
  isDefaultUsername,
  demoUsername,
  hashPassword,
  verifyPassword
};
