'use strict';

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const cfg = require('./config');

fs.mkdirSync(cfg.DATA_DIR, { recursive: true });
const db = new Database(path.join(cfg.DATA_DIR, 'opsboard.db'));
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS access (email TEXT PRIMARY KEY, role TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS lanes (key TEXT PRIMARY KEY, title TEXT, position INTEGER, editable INTEGER);
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lane TEXT, code TEXT, stage TEXT, position INTEGER, data TEXT
);
CREATE TABLE IF NOT EXISTS import_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, source_type TEXT, ran_at TEXT, row_count INTEGER, note TEXT
);
`);

// migration (v2.3): lanes can be hidden by an owner
if (!db.prepare('PRAGMA table_info(lanes)').all().some((c) => c.name === 'hidden')) {
  db.exec('ALTER TABLE lanes ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0');
}

const DEFAULT_LANES = [
  { key: 'pipeline', title: 'Product pipeline', position: 0, editable: 1 },
  { key: 'followups', title: 'Follow-ups', position: 1, editable: 1 },
  { key: 'shipments', title: 'Incoming shipments', position: 2, editable: 0 },
  { key: 'orders', title: 'Orders', position: 3, editable: 0 },
  { key: 'admin', title: 'Admin', position: 4, editable: 0 },
];

const DEFAULT_SETTINGS = {
  board_name: 'Ops Board',
  logo_path: '',
  source_mode: 'sheets-live',
  source_sheet_id: cfg.SHEET_ID || '',
  source_link: cfg.SHEET_ID ? `https://docs.google.com/spreadsheets/d/${cfg.SHEET_ID}/edit` : '',
  default_theme: 'system',
  backup_enabled: '0',
  backup_time: '03:00',
  retain_daily: '7',
  retain_weekly: '4',
  retain_monthly: '6',
};

// ---- settings ----
const _getSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
const _setSetting = db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
function getSetting(key, dflt = null) { const r = _getSetting.get(key); return r ? r.value : dflt; }
function setSetting(key, value) { _setSetting.run(key, value == null ? '' : String(value)); }
function getSettings() { const o = {}; for (const r of db.prepare('SELECT key, value FROM settings').all()) o[r.key] = r.value; return o; }

// ---- lanes (section order + labels) ----
function getLanes() { return db.prepare('SELECT key, title, position, editable, hidden FROM lanes ORDER BY position, key').all(); }
// Owner-set section labels and visibility. `list` = [{ key, title, hidden }].
// A blank title falls back to the built-in default for that lane.
function setLaneSettings(list) {
  const upd = db.prepare('UPDATE lanes SET title = ?, hidden = ? WHERE key = ?');
  const tx = db.transaction((arr) => arr.forEach((l) => {
    const dflt = (DEFAULT_LANES.find((d) => d.key === l.key) || {}).title || l.key;
    const title = String(l.title || '').trim().slice(0, 60) || dflt;
    upd.run(title, l.hidden ? 1 : 0, l.key);
  }));
  tx(list);
}
function setLaneOrder(order) {
  const upd = db.prepare('UPDATE lanes SET position = ? WHERE key = ?');
  const tx = db.transaction((arr) => arr.forEach((k, i) => upd.run(i, k)));
  tx(order);
}

// ---- access ----
function listAccess() { return db.prepare('SELECT email, role, note FROM access ORDER BY email').all(); }
function upsertAccess(email, role, note) {
  db.prepare('INSERT INTO access(email, role, note) VALUES(?, ?, ?) ON CONFLICT(email) DO UPDATE SET role = excluded.role, note = excluded.note').run(email, role, note || '');
}
function removeAccess(email) { db.prepare('DELETE FROM access WHERE email = ?').run(email); }
function getAccessRole(email) { const r = db.prepare('SELECT role FROM access WHERE email = ?').get(email); return r ? r.role : null; }

// ---- owners (stored in the access table with role 'owner') ----
function listOwners() { return db.prepare("SELECT email, note FROM access WHERE role = 'owner' ORDER BY email").all(); }
function isOwner(email) { if (!email) return false; return !!db.prepare("SELECT 1 FROM access WHERE email = ? AND role = 'owner'").get(email); }
function addOwner(email, note) { upsertAccess(email, 'owner', note || ''); }
function countOwners() { return db.prepare("SELECT COUNT(*) c FROM access WHERE role = 'owner'").get().c; }
// Access rows that aren't owners (the editor/viewer list shown in Settings).
function listGrants() { return db.prepare("SELECT email, role, note FROM access WHERE role IN ('editor','viewer') ORDER BY email").all(); }

// ---- cards (database mode) ----
function getCards() { return db.prepare('SELECT id, lane, code, stage, position, data FROM cards ORDER BY lane, position, id').all(); }
function getCard(id) { return db.prepare('SELECT id, lane, code, stage, position, data FROM cards WHERE id = ?').get(id); }
function setCardStage(id, stage) { return db.prepare('UPDATE cards SET stage = ? WHERE id = ?').run(stage, id); }
function replaceCards(rows) {
  const del = db.prepare('DELETE FROM cards');
  const ins = db.prepare('INSERT INTO cards(lane, code, stage, position, data) VALUES(@lane, @code, @stage, @position, @data)');
  const tx = db.transaction((list) => { del.run(); list.forEach((r) => ins.run(r)); });
  tx(rows);
}
function replaceCardsForLane(lane, rows) {
  const del = db.prepare('DELETE FROM cards WHERE lane = ?');
  const ins = db.prepare('INSERT INTO cards(lane, code, stage, position, data) VALUES(@lane, @code, @stage, @position, @data)');
  const tx = db.transaction((list) => { del.run(lane); list.forEach((r) => ins.run(r)); });
  tx(rows);
}
function insertCard(c) {
  const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM cards WHERE lane = ?').get(c.lane).p;
  const r = db.prepare('INSERT INTO cards(lane, code, stage, position, data) VALUES(?, ?, ?, ?, ?)').run(c.lane, c.code || '', c.stage || '', pos, c.data || '{}');
  return r.lastInsertRowid;
}
function updateCard(id, fields) {
  const sets = [], vals = [];
  for (const k of ['code', 'stage', 'data']) if (k in fields) { sets.push(`${k} = ?`); vals.push(fields[k]); }
  if (!sets.length) return;
  vals.push(id);
  db.prepare(`UPDATE cards SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
}
function deleteCard(id) { db.prepare('DELETE FROM cards WHERE id = ?').run(id); }
function resetDatabaseBoard() {
  db.prepare('DELETE FROM cards').run();
  setLaneOrder(DEFAULT_LANES.map((l) => l.key));
}
function addImportLog(sourceType, rowCount, note) {
  db.prepare('INSERT INTO import_log(source_type, ran_at, row_count, note) VALUES(?, ?, ?, ?)').run(sourceType, new Date().toISOString(), rowCount, note || '');
}
function lastImport() { return db.prepare('SELECT source_type, ran_at, row_count, note FROM import_log ORDER BY id DESC LIMIT 1').get() || null; }

// ---- restore from a backup .db (same schema). Copies rows in-place so the live
// handle keeps working; validated and transactional (rolls back on any error). ----
const RESTORE_TABLES = ['settings', 'access', 'lanes', 'cards', 'import_log'];
function restoreFromFile(srcPath) {
  const test = new Database(srcPath, { readonly: true, fileMustExist: true });
  let srcTables = [];
  try {
    const ic = test.pragma('integrity_check', { simple: true });
    if (ic !== 'ok') throw new Error('backup failed its integrity check');
    srcTables = test.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    for (const t of ['settings', 'cards', 'lanes', 'access']) {
      if (!srcTables.includes(t)) throw new Error('that file is not an ops-board backup');
    }
  } finally { test.close(); }
  db.prepare('ATTACH DATABASE ? AS src').run(srcPath);
  try {
    const tx = db.transaction(() => {
      for (const t of RESTORE_TABLES) {
        if (!srcTables.includes(t)) continue;
        // Copy only the columns both sides have, so backups taken before a
        // schema change (e.g. lanes.hidden in v2.3) still restore cleanly.
        const live = db.prepare(`PRAGMA main.table_info(${t})`).all().map((c) => c.name);
        const have = new Set(db.prepare(`PRAGMA src.table_info(${t})`).all().map((c) => c.name));
        const cols = live.filter((c) => have.has(c)).join(', ');
        db.prepare(`DELETE FROM ${t}`).run();
        db.prepare(`INSERT INTO ${t} (${cols}) SELECT ${cols} FROM src.${t}`).run();
      }
    });
    tx();
  } finally { db.prepare('DETACH DATABASE src').run(); }
}

// ---- one-time seed ----
function seed() {
  if (db.prepare('SELECT COUNT(*) c FROM lanes').get().c === 0) {
    const ins = db.prepare('INSERT INTO lanes(key, title, position, editable) VALUES(?, ?, ?, ?)');
    DEFAULT_LANES.forEach((l) => ins.run(l.key, l.title, l.position, l.editable));
  }
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (getSetting(k) === null) setSetting(k, v);
  }
}
seed();

// ---- migration: decide whether this install needs the first-run wizard ----
// Existing installs (data already present, or owners configured via env) skip it.
(function migrateSetup() {
  if (getSetting('setup_complete') !== null) return;
  const hasCards = db.prepare('SELECT COUNT(*) c FROM cards').get().c > 0;
  const hasAccess = db.prepare('SELECT COUNT(*) c FROM access').get().c > 0;
  const hasSheet = !!getSetting('source_sheet_id', '');
  const hasEnvOwners = Array.isArray(cfg.OWNER_EMAILS) && cfg.OWNER_EMAILS.length > 0;
  setSetting('setup_complete', (hasCards || hasAccess || hasSheet || hasEnvOwners) ? '1' : '0');
})();

module.exports = {
  db, DEFAULT_LANES,
  getSetting, setSetting, getSettings,
  getLanes, setLaneOrder, setLaneSettings,
  listAccess, upsertAccess, removeAccess, getAccessRole,
  listOwners, isOwner, addOwner, countOwners, listGrants,
  getCards, getCard, setCardStage, replaceCards, replaceCardsForLane,
  insertCard, updateCard, deleteCard, resetDatabaseBoard, addImportLog, lastImport,
  restoreFromFile,
  dbPath: path.join(cfg.DATA_DIR, 'opsboard.db'),
};
