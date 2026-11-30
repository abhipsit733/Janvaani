'use strict';

// A deliberately boring data store: one JSON file, atomic writes.
// If the folder is read-only (for example on a serverless host or a
// locked-down container) we keep everything in memory and carry on, so the
// app always boots instead of crashing.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SEED_FILE = path.join(DATA_DIR, 'seed.json');

let db = null;
let persistent = false;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function loadSeed() {
  try {
    return clone(JSON.parse(fs.readFileSync(SEED_FILE, 'utf8')));
  } catch (err) {
    return { complaints: [], taxRecords: [], receipts: [], users: [], staff: null };
  }
}

function normalise(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  data.complaints = Array.isArray(data.complaints) ? data.complaints : [];
  data.taxRecords = Array.isArray(data.taxRecords) ? data.taxRecords : [];
  data.receipts = Array.isArray(data.receipts) ? data.receipts : [];
  data.users = Array.isArray(data.users) ? data.users : [];
  data.staff = data.staff && typeof data.staff === 'object' ? data.staff : null;
  return data;
}

function init() {
  let data = loadSeed();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DB_FILE)) {
      data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    }
    const probe = DB_FILE + '.probe';
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    persistent = true;
  } catch (err) {
    persistent = false;
    console.warn('[store] disk not writable, keeping data in memory:', err.message);
  }
  db = normalise(data);
  return db;
}

function data() {
  if (!db) init();
  return db;
}

function save() {
  if (!persistent) return false;
  const tmp = DB_FILE + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
    return true;
  } catch (err) {
    persistent = false;
    console.warn('[store] write failed, switching to memory-only:', err.message);
    return false;
  }
}

function reset() {
  db = normalise(loadSeed());
  save();
  return db;
}

module.exports = { init, data, save, reset, isPersistent: () => persistent, DATA_DIR };

