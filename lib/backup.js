'use strict';

const path = require('path');
const fs = require('fs');
const cfg = require('./config');
const dbm = require('./db');

const BACKUP_DIR = path.join(cfg.DATA_DIR, 'backups');
fs.mkdirSync(BACKUP_DIR, { recursive: true });

const NAME_RE = /^opsboard-\d{8}-\d{6}\.db$/;

function pad(n) { return String(n).padStart(2, '0'); }
function stamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

// Online backup (safe while the app is writing). Returns the file name.
async function backupNow() {
  const name = `opsboard-${stamp()}.db`;
  await dbm.db.backup(path.join(BACKUP_DIR, name));
  dbm.setSetting('last_backup_at', new Date().toISOString());
  return name;
}

function listBackups() {
  let files = [];
  try { files = fs.readdirSync(BACKUP_DIR).filter((f) => NAME_RE.test(f)); } catch (e) {}
  return files
    .map((f) => { const st = fs.statSync(path.join(BACKUP_DIR, f)); return { name: f, size: st.size, mtime: st.mtimeMs }; })
    .sort((a, b) => b.mtime - a.mtime); // newest first
}

function pathFor(name) {
  if (!NAME_RE.test(name)) return null;
  const p = path.join(BACKUP_DIR, name);
  return fs.existsSync(p) ? p : null;
}

function dayKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function monthKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
function weekKey(d) {
  const dt = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - day);
  const yStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const wk = Math.ceil((((dt - yStart) / 86400000) + 1) / 7);
  return `${dt.getUTCFullYear()}-W${wk}`;
}

// Grandfather-father-son: keep the newest backup for each of the most recent
// N distinct days, M weeks, K months; delete the rest. Newest is always kept.
function applyRetention() {
  const daily = parseInt(dbm.getSetting('retain_daily', '7'), 10) || 0;
  const weekly = parseInt(dbm.getSetting('retain_weekly', '4'), 10) || 0;
  const monthly = parseInt(dbm.getSetting('retain_monthly', '6'), 10) || 0;
  const all = listBackups();
  if (!all.length) return { kept: 0, deleted: 0 };
  const keep = new Set([all[0].name]);
  const seen = { d: new Set(), w: new Set(), m: new Set() };
  for (const b of all) {
    const d = new Date(b.mtime);
    const dk = dayKey(d), wk = weekKey(d), mk = monthKey(d);
    if (!seen.d.has(dk)) { seen.d.add(dk); if (seen.d.size <= daily) keep.add(b.name); }
    if (!seen.w.has(wk)) { seen.w.add(wk); if (seen.w.size <= weekly) keep.add(b.name); }
    if (!seen.m.has(mk)) { seen.m.add(mk); if (seen.m.size <= monthly) keep.add(b.name); }
  }
  let deleted = 0;
  for (const b of all) {
    if (keep.has(b.name)) continue;
    try { fs.unlinkSync(path.join(BACKUP_DIR, b.name)); deleted++; } catch (e) {}
  }
  return { kept: keep.size, deleted };
}

async function runScheduled() {
  const name = await backupNow();
  const r = applyRetention();
  console.log(`[backup] ${name} (retention kept ${r.kept}, deleted ${r.deleted})`);
  return name;
}

function tick() {
  try {
    if (dbm.getSetting('backup_enabled', '0') !== '1') return;
    const [hh, mm] = String(dbm.getSetting('backup_time', '03:00')).split(':').map((n) => parseInt(n, 10) || 0);
    const now = new Date();
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const last = String(dbm.getSetting('last_backup_at', '') || '');
    const lastDay = last ? dayKey(new Date(last)) : '';
    if (lastDay === today) return; // already have one today
    if (now.getHours() > hh || (now.getHours() === hh && now.getMinutes() >= mm)) {
      runScheduled().catch((e) => console.error('[backup] scheduled failed:', e.message));
    }
  } catch (e) { /* best effort */ }
}

function start() { tick(); setInterval(tick, 10 * 60 * 1000); }

module.exports = { BACKUP_DIR, backupNow, listBackups, pathFor, applyRetention, runScheduled, start };
