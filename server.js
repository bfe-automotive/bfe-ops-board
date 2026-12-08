'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const os = require('os');

const cfg = require('./lib/config');
const dbm = require('./lib/db');
const sheets = require('./lib/sheets');
const boardlib = require('./lib/board');
const mapping = require('./lib/mapping');
const importers = require('./lib/importers');
const backup = require('./lib/backup');
const { roleFor } = require('./lib/roles');

const PIPELINE_STAGES = ['Planned', 'In Development', 'Live'];
const FOLLOWUP_STAGES = ['Waiting', 'Closed'];
const KNOWN_LANES = ['pipeline', 'followups', 'shipments', 'orders', 'admin'];
const LANE_RAW_KEY = { pipeline: 'proj', followups: 'fu', shipments: 'ship', orders: 'orders', admin: 'admin' };

const uploadLogo = multer({ storage: multer.memoryStorage(), limits: { fileSize: cfg.LOGO_MAX_BYTES } });
const uploadData = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const uploadDb = multer({ storage: multer.memoryStorage(), limits: { fileSize: 64 * 1024 * 1024 } });

function setupComplete() { return dbm.getSetting('setup_complete', '0') === '1'; }
// Accept a bare Sheet ID or a full Google Sheets URL.
function parseSheetId(s) {
  s = String(s || '').trim();
  const m = s.match(/\/d\/([a-zA-Z0-9-_]+)/);
  return m ? m[1] : s;
}
// All owner emails (env-configured plus in-app), for sharing created sheets.
function allOwnerEmails() {
  const set = new Set(cfg.OWNER_EMAILS);
  for (const o of dbm.listOwners()) if (o.email) set.add(o.email);
  return [...set];
}

// One-time: carry an existing sheet Access tab into the DB if DB access is empty.
(async function seedAccessFromSheet() {
  try {
    if (dbm.listAccess().length) return;
    const sheetId = dbm.getSetting('source_sheet_id', '');
    if (!sheetId) return;
    const rows = await sheets.getValues(sheetId, 'Access!A2:C');
    for (const r of rows) {
      const email = (r[0] || '').trim().toLowerCase();
      const role = (r[1] || '').trim().toLowerCase();
      if (email && (role === 'editor' || role === 'viewer')) dbm.upsertAccess(email, role, r[2] || '');
    }
  } catch (e) { /* best effort; ignore */ }
})();

async function buildBoard() {
  if (dbm.getSetting('source_mode', 'sheets-live') === 'database') {
    return boardlib.cardsToBoard(dbm.getCards());
  }
  const sheetId = dbm.getSetting('source_sheet_id', '');
  if (!sheetId) return { pipeline: [], followups: [], shipments: [], orders: [], admin: [] };
  return boardlib.normalizeFromRaw(await sheets.loadRaw(sheetId));
}

function publicSettings() {
  const s = dbm.getSettings();
  return {
    board_name: s.board_name || 'Ops Board',
    logo_url: s.logo_path ? '/logo' : null,
    source_mode: s.source_mode || 'sheets-live',
    source_link: s.source_link || '',
    default_theme: s.default_theme || 'system',
  };
}

const app = express();
app.set('trust proxy', cfg.TRUST_PROXY === 'true' ? true : (cfg.TRUST_PROXY === 'false' ? false : cfg.TRUST_PROXY));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

async function requireEditor(req, res) { const me = roleFor(req); if (me.role !== 'editor') { res.status(403).json({ error: 'Your account has view-only access.' }); return null; } return me; }
async function requireOwner(req, res) { const me = roleFor(req); if (!me.owner) { res.status(403).json({ error: 'Only an owner can do that.' }); return null; } return me; }

app.get('/healthz', (_req, res) => res.json({ ok: true }));
app.get('/api/me', (req, res) => res.json({ ...roleFor(req), setup_needed: !setupComplete() }));

app.get('/logo', (_req, res) => {
  const name = dbm.getSetting('logo_path', '');
  if (!name) return res.status(404).end();
  const p = path.join(cfg.DATA_DIR, name);
  if (!fs.existsSync(p)) return res.status(404).end();
  res.sendFile(p);
});

app.get('/api/board', async (req, res) => {
  try {
    const me = roleFor(req);
    if (!setupComplete()) {
      return res.json({ setup_needed: true, user: me.email || null, can_claim: !!me.email, settings: publicSettings() });
    }
    const board = await buildBoard();
    res.json({
      ...board,
      stages: { pipeline: PIPELINE_STAGES, followup: FOLLOWUP_STAGES },
      lanes: dbm.getLanes(),
      settings: publicSettings(),
      user: me.email || null, role: me.role, owner: me.owner,
      generatedAt: new Date().toISOString(),
    });
  } catch (e) {
    console.error('GET /api/board:', e.message);
    res.status(500).json({ error: 'Failed to load board', detail: e.message });
  }
});

app.post('/api/pipeline/move', async (req, res) => {
  if (!(await requireEditor(req, res))) return;
  const { id, stage } = req.body || {};
  if (!PIPELINE_STAGES.includes(stage)) return res.status(400).json({ error: 'invalid stage' });
  try {
    if (dbm.getSetting('source_mode') === 'database') dbm.setCardStage(Number(id), stage);
    else await sheets.setCell(dbm.getSetting('source_sheet_id'), `Projects!H${Number(id)}`, stage);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/followup/move', async (req, res) => {
  if (!(await requireEditor(req, res))) return;
  const { id, stage } = req.body || {};
  if (!FOLLOWUP_STAGES.includes(stage)) return res.status(400).json({ error: 'invalid stage' });
  try {
    if (dbm.getSetting('source_mode') === 'database') dbm.setCardStage(Number(id), stage);
    else await sheets.setCell(dbm.getSetting('source_sheet_id'), `'Follow-ups'!H${Number(id)}`, stage);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Stamp today's date (America/Chicago) onto a follow-up's "Last update" when a card
// is moved to a new stage. Confirmed client-side; preserves the existing note as history.
function todayCT() {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date()); }
  catch (e) { return new Date().toISOString().slice(0, 10); }
}
app.post('/api/followup/stamp', async (req, res) => {
  if (!(await requireEditor(req, res))) return;
  const { id, stage } = req.body || {};
  const tag = `${todayCT()}: → ${String(stage || '').trim()}`.trim();
  try {
    if (dbMode()) {
      const card = dbm.getCard(Number(id));
      if (!card) return res.status(404).json({ error: 'card not found' });
      let d = {}; try { d = card.data ? JSON.parse(card.data) : {}; } catch (e) { d = {}; }
      d.updated = d.updated ? `${tag} · ${d.updated}` : tag;
      dbm.updateCard(Number(id), { data: JSON.stringify(d) });
    } else {
      const sheetId = dbm.getSetting('source_sheet_id');
      const row = Number(id);
      const cur = await sheets.getValues(sheetId, `'Follow-ups'!G${row}:G${row}`);
      const existing = (cur[0] && cur[0][0] != null) ? String(cur[0][0]) : '';
      const upd = existing ? `${tag} · ${existing}` : tag;
      await sheets.setCell(sheetId, `'Follow-ups'!G${row}`, upd);
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/lanes/order', async (req, res) => {
  if (!(await requireEditor(req, res))) return;
  const order = (req.body || {}).order;
  if (!Array.isArray(order) || !order.length) return res.status(400).json({ error: 'order array required' });
  try { dbm.setLaneOrder(order); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: e.message }); }
});

// Section names + visibility (owner). Body: { lanes: [{ key, title, hidden }] }
app.post('/api/lanes/settings', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  const list = (req.body || {}).lanes;
  if (!Array.isArray(list) || !list.length) return res.status(400).json({ error: 'lanes array required' });
  if (list.some((l) => !l || !KNOWN_LANES.includes(l.key))) return res.status(400).json({ error: 'bad lane' });
  const hiddenNow = new Set(dbm.getLanes().filter((l) => l.hidden).map((l) => l.key));
  list.forEach((l) => { if (l.hidden) hiddenNow.add(l.key); else hiddenNow.delete(l.key); });
  if (hiddenNow.size >= KNOWN_LANES.length) return res.status(400).json({ error: 'Keep at least one section visible.' });
  try { dbm.setLaneSettings(list); res.json({ ok: true, lanes: dbm.getLanes() }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ---- Card CRUD (editor, database mode only) ----
function dbMode() { return dbm.getSetting('source_mode') === 'database'; }

app.post('/api/cards', async (req, res) => {
  if (!(await requireEditor(req, res))) return;
  if (!dbMode()) return res.status(400).json({ error: 'Switch to Database mode to add cards here (Sheets-live edits go in the sheet).' });
  const b = req.body || {}; const lane = String(b.lane || '');
  if (!KNOWN_LANES.includes(lane)) return res.status(400).json({ error: 'bad lane' });
  let stage = String(b.stage || '');
  if (lane === 'pipeline') stage = PIPELINE_STAGES.includes(stage) ? stage : 'Planned';
  else if (lane === 'followups') stage = FOLLOWUP_STAGES.includes(stage) ? stage : 'Waiting';
  else stage = '';
  const data = (b.data && typeof b.data === 'object') ? b.data : {};
  try { const id = dbm.insertCard({ lane, code: String(b.code || ''), stage, data: JSON.stringify(data) }); res.json({ ok: true, id }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/cards/update', async (req, res) => {
  if (!(await requireEditor(req, res))) return;
  if (!dbMode()) return res.status(400).json({ error: 'Switch to Database mode to edit cards here.' });
  const b = req.body || {}; const id = Number(b.id); if (!id) return res.status(400).json({ error: 'id required' });
  const fields = {};
  if ('code' in b) fields.code = String(b.code || '');
  if ('stage' in b) fields.stage = String(b.stage || '');
  if ('data' in b && typeof b.data === 'object') fields.data = JSON.stringify(b.data);
  try { dbm.updateCard(id, fields); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/cards/delete', async (req, res) => {
  if (!(await requireEditor(req, res))) return;
  if (!dbMode()) return res.status(400).json({ error: 'Switch to Database mode to delete cards here.' });
  const id = Number((req.body || {}).id); if (!id) return res.status(400).json({ error: 'id required' });
  try { dbm.deleteCard(id); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: e.message }); }
});

// ---- First-run setup wizard (no owner required until setup is complete) ----
app.post('/api/setup', async (req, res) => {
  if (setupComplete()) return res.status(403).json({ error: 'This board is already set up.' });
  const me = roleFor(req);
  if (!me.email) return res.status(400).json({ error: 'Sign in first so you can be set as the owner.' });
  const b = req.body || {};
  try {
    dbm.addOwner(me.email, 'setup');
    if (b.board_name) dbm.setSetting('board_name', String(b.board_name).slice(0, 120));
    if (b.default_theme) dbm.setSetting('default_theme', String(b.default_theme));

    const src = b.source || {};
    let sheetUrl = null;
    if (src.kind === 'sheet') {
      const id = parseSheetId(src.sheet_url);
      if (!id) return res.status(400).json({ error: 'Enter a Google Sheet link or ID.' });
      dbm.setSetting('source_sheet_id', id);
      dbm.setSetting('source_link', `https://docs.google.com/spreadsheets/d/${id}/edit`);
      dbm.setSetting('source_mode', 'sheets-live');
    } else if (src.kind === 'create-sheet') {
      const title = (String(b.board_name || dbm.getSetting('board_name', 'Ops Board')) + ' Data');
      const made = await sheets.createFormattedSheet(title, allOwnerEmails());
      dbm.setSetting('source_sheet_id', made.sheetId);
      dbm.setSetting('source_link', made.url);
      dbm.setSetting('source_mode', 'sheets-live');
      sheetUrl = made.url;
    } else {
      // 'blank' or 'import' both start from an empty database; import is a follow-up step.
      dbm.resetDatabaseBoard();
      dbm.setSetting('source_mode', 'database');
      dbm.setSetting('source_sheet_id', '');
      dbm.setSetting('source_link', '');
    }

    const bk = b.backup || {};
    if (bk.enabled) {
      dbm.setSetting('backup_enabled', '1');
      if (bk.time) dbm.setSetting('backup_time', String(bk.time));
      if (bk.daily != null) dbm.setSetting('retain_daily', String(parseInt(bk.daily, 10) || 0));
      if (bk.weekly != null) dbm.setSetting('retain_weekly', String(parseInt(bk.weekly, 10) || 0));
      if (bk.monthly != null) dbm.setSetting('retain_monthly', String(parseInt(bk.monthly, 10) || 0));
    }

    dbm.setSetting('setup_complete', '1');
    res.json({ ok: true, sheet_url: sheetUrl, source_mode: dbm.getSetting('source_mode') });
  } catch (e) { console.error('setup:', e.message); res.status(500).json({ error: e.message }); }
});

// ---- Owners (owner-only; at least one must remain) ----
app.post('/api/owners', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  const email = String((req.body || {}).email || '').trim().toLowerCase();
  if (!email.includes('@') || email.startsWith('@')) return res.status(400).json({ error: 'Enter a full email address.' });
  try { dbm.addOwner(email, String((req.body || {}).note || '')); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/owners/remove', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  const email = String((req.body || {}).email || '').trim().toLowerCase();
  if (!email) return res.status(400).json({ error: 'email required' });
  if (!dbm.isOwner(email)) return res.status(400).json({ error: 'That address is not an in-app owner (env owners are set in config).' });
  if (dbm.countOwners() <= 1) return res.status(400).json({ error: 'Add another owner before removing the last one.' });
  try { dbm.removeAccess(email); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: e.message }); }
});

// ---- Create a data source from scratch (owner) ----
app.post('/api/source/create-sheet', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  const title = String((req.body || {}).title || '').trim() || ((dbm.getSetting('board_name', 'Ops Board')) + ' Data');
  try {
    const { sheetId, url } = await sheets.createFormattedSheet(title, allOwnerEmails());
    dbm.setSetting('source_sheet_id', sheetId);
    dbm.setSetting('source_link', url);
    dbm.setSetting('source_mode', 'sheets-live');
    res.json({ ok: true, url });
  } catch (e) { console.error('create-sheet:', e.message); res.status(500).json({ error: e.message }); }
});

app.post('/api/source/create-db', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  try { dbm.resetDatabaseBoard(); dbm.setSetting('source_mode', 'database'); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ---- Settings (owner) ----
app.get('/api/settings', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  const s = dbm.getSettings();
  res.json({
    settings: {
      board_name: s.board_name || 'Ops Board',
      source_mode: s.source_mode || 'sheets-live',
      source_sheet_id: s.source_sheet_id || '',
      source_link: s.source_link || '',
      default_theme: s.default_theme || 'system',
      has_logo: !!s.logo_path,
    },
    access: dbm.listGrants(),
    owners: { env: cfg.OWNER_EMAILS, managed: dbm.listOwners() },
    lanes: dbm.getLanes(),
    lastImport: dbm.lastImport(),
  });
});

app.post('/api/settings', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  const body = req.body || {};
  if (body.source_mode && !['sheets-live', 'database'].includes(body.source_mode)) return res.status(400).json({ error: 'bad source_mode' });
  // Accept a full Sheets URL in source_sheet_id; keep the link in sync.
  if ('source_sheet_id' in body) {
    const id = parseSheetId(body.source_sheet_id);
    dbm.setSetting('source_sheet_id', id);
    if (!('source_link' in body) && id) dbm.setSetting('source_link', `https://docs.google.com/spreadsheets/d/${id}/edit`);
  }
  for (const k of ['board_name', 'source_mode', 'source_link', 'default_theme']) if (k in body) dbm.setSetting(k, String(body[k]));
  res.json({ ok: true });
});

app.post('/api/settings/logo', (req, res) => {
  uploadLogo.single('logo')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Logo too large (max 1 MB).' : err.message });
    if (!(await requireOwner(req, res))) return;
    if (!req.file) return res.status(400).json({ error: 'no file' });
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'image/webp': 'webp' }[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: 'Use png, jpg, svg, or webp.' });
    const name = `logo.${ext}`;
    try {
      for (const e of ['png', 'jpg', 'svg', 'webp']) { const old = path.join(cfg.DATA_DIR, `logo.${e}`); if (fs.existsSync(old)) fs.unlinkSync(old); }
      fs.writeFileSync(path.join(cfg.DATA_DIR, name), req.file.buffer);
      dbm.setSetting('logo_path', name);
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
});

app.post('/api/settings/logo/remove', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  const name = dbm.getSetting('logo_path', '');
  if (name) { const p = path.join(cfg.DATA_DIR, name); if (fs.existsSync(p)) try { fs.unlinkSync(p); } catch (e) {} }
  dbm.setSetting('logo_path', '');
  res.json({ ok: true });
});

// ---- Access (owner) ----
app.post('/api/access', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  const email = String((req.body || {}).email || '').trim().toLowerCase();
  const role = String((req.body || {}).role || '').trim().toLowerCase();
  const note = String((req.body || {}).note || '').trim();
  if (!email || (!email.includes('@'))) return res.status(400).json({ error: 'valid email or @domain required' });
  if (!['editor', 'viewer'].includes(role)) return res.status(400).json({ error: 'role must be editor or viewer' });
  if (cfg.OWNER_EMAILS.includes(email) || dbm.isOwner(email)) return res.status(400).json({ error: 'That address is already an owner.' });
  try { dbm.upsertAccess(email, role, note); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/access/remove', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  const email = String((req.body || {}).email || '').trim().toLowerCase();
  if (!email) return res.status(400).json({ error: 'email required' });
  try { dbm.removeAccess(email); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: e.message }); }
});

// ---- Import (owner) ----
app.post('/api/import', (req, res) => {
  uploadData.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File too large (max 10 MB).' : err.message });
    if (!(await requireOwner(req, res))) return;
    const type = String((req.body || {}).source_type || '').trim();
    try {
      if (type === 'google') {
        const sheetId = parseSheetId((req.body || {}).sheet_id) || dbm.getSetting('source_sheet_id', '');
        if (!sheetId) return res.status(400).json({ error: 'no sheet id' });
        const assembled = mapping.assembleBoard(await sheets.loadRaw(sheetId));
        const cards = boardlib.boardToCards(assembled);
        dbm.replaceCards(cards);
        dbm.addImportLog('google', cards.length, sheetId);
        return res.json({ ok: true, rows: cards.length });
      }
      if (type === 'xlsx') {
        if (!req.file) return res.status(400).json({ error: 'no file' });
        const assembled = mapping.assembleBoard(importers.rawFromWorkbook(req.file.buffer));
        const cards = boardlib.boardToCards(assembled);
        dbm.replaceCards(cards);
        dbm.addImportLog('xlsx', cards.length, req.file.originalname);
        return res.json({ ok: true, rows: cards.length });
      }
      if (type === 'csv') {
        if (!req.file) return res.status(400).json({ error: 'no file' });
        const lane = String((req.body || {}).lane || 'pipeline').trim();
        if (!LANE_RAW_KEY[lane]) return res.status(400).json({ error: 'bad lane' });
        const raw = { proj: [], fu: [], ship: [], admin: [], orders: [] };
        raw[LANE_RAW_KEY[lane]] = importers.rowsFromCsv(req.file.buffer);
        const assembled = mapping.assembleBoard(raw);
        const cards = boardlib.boardToCards(assembled).filter((c) => c.lane === lane);
        dbm.replaceCardsForLane(lane, cards);
        dbm.addImportLog('csv', cards.length, `${lane}: ${req.file.originalname}`);
        return res.json({ ok: true, rows: cards.length, lane });
      }
      return res.status(400).json({ error: 'unknown source_type' });
    } catch (e) { console.error('import:', e.message); res.status(500).json({ error: e.message }); }
  });
});

// ---- Export / backup (owner): download the live SQLite file ----
app.get('/api/export', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  try { dbm.db.pragma('wal_checkpoint(TRUNCATE)'); } catch (e) {}
  res.download(dbm.dbPath, 'opsboard-backup.db');
});

// ---- Scheduled backups + retention (owner) ----
app.get('/api/backups', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  res.json({
    enabled: dbm.getSetting('backup_enabled', '0') === '1',
    time: dbm.getSetting('backup_time', '03:00'),
    retain: {
      daily: parseInt(dbm.getSetting('retain_daily', '7'), 10),
      weekly: parseInt(dbm.getSetting('retain_weekly', '4'), 10),
      monthly: parseInt(dbm.getSetting('retain_monthly', '6'), 10),
    },
    last: dbm.getSetting('last_backup_at', '') || null,
    backups: backup.listBackups(),
  });
});

app.post('/api/backups/settings', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  const b = req.body || {};
  if ('enabled' in b) dbm.setSetting('backup_enabled', b.enabled ? '1' : '0');
  if (b.time && /^\d{1,2}:\d{2}$/.test(String(b.time))) dbm.setSetting('backup_time', String(b.time));
  for (const [k, key] of [['daily', 'retain_daily'], ['weekly', 'retain_weekly'], ['monthly', 'retain_monthly']]) {
    if (k in b) dbm.setSetting(key, String(Math.max(0, parseInt(b[k], 10) || 0)));
  }
  res.json({ ok: true });
});

app.post('/api/backups/run', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  try { const name = await backup.backupNow(); const r = backup.applyRetention(); res.json({ ok: true, name, retention: r }); }
  catch (e) { console.error('backup run:', e.message); res.status(500).json({ error: e.message }); }
});

app.get('/api/backups/download', async (req, res) => {
  if (!(await requireOwner(req, res))) return;
  const p = backup.pathFor(String(req.query.name || ''));
  if (!p) return res.status(404).json({ error: 'no such backup' });
  res.download(p);
});

app.post('/api/backups/restore', (req, res) => {
  uploadDb.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File too large.' : err.message });
    if (!(await requireOwner(req, res))) return;
    if (!req.file) return res.status(400).json({ error: 'no file' });
    const tmp = path.join(os.tmpdir(), `restore-${Date.now()}.db`);
    try {
      fs.writeFileSync(tmp, req.file.buffer);
      try { await backup.backupNow(); } catch (e) { /* pre-restore safety copy; non-fatal */ }
      dbm.restoreFromFile(tmp);
      res.json({ ok: true });
    } catch (e) { console.error('restore:', e.message); res.status(400).json({ error: e.message }); }
    finally { try { fs.unlinkSync(tmp); } catch (e) {} }
  });
});

app.listen(cfg.PORT, () => {
  console.log(`Ops Board listening on :${cfg.PORT} (${dbm.getSetting('source_mode')}${setupComplete() ? '' : ', setup needed'})`);
  backup.start();
});
