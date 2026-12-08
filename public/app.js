'use strict';

const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
const initials = (s) => esc(s).replace(/[^A-Za-z0-9 ].*/, '').trim().split(/\s+/).slice(0, 3).map((w) => w[0] || '').join('').toUpperCase() || 'OB';

const THEMES = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark'], ['slate', 'Slate'], ['midnight', 'Midnight'], ['solarized', 'Solarized'], ['bfe-light', 'BFE Light'], ['bfe-dark', 'BFE Dark']];
const LANE_FIELDS = {
  pipeline: [['code', 'Code'], ['name', 'Name'], ['note', 'Status / note']],
  followups: [['company', 'Company / contact'], ['re', 'Re'], ['status', 'Status'], ['next', 'Next action'], ['updated', 'Last update']],
  shipments: [['item', 'Item'], ['source', 'Source'], ['detail', 'Detail'], ['status', 'Status'], ['updated', 'Updated']],
  orders: [['order', 'Order'], ['customer', 'Customer'], ['items', 'Items'], ['status', 'Status'], ['placed', 'Placed']],
  admin: [['item', 'Item'], ['detail', 'Detail'], ['status', 'Status'], ['updated', 'Updated']],
};
const LANE_STAGE = { pipeline: 'pipeline', followups: 'followup' };
const STAGE_DOT = { 'Planned': 'var(--faint)', 'In Development': 'var(--accent)', 'Live': 'var(--good)' };

function toneFor(text) {
  const t = (text || '').toLowerCase();
  if (/(await|no tracking|action|overdue|stalled)/.test(t)) return 'warn';
  if (/(closed|declined|resolved|on file|caught up|done|live|for sale)/.test(t)) return 'good';
  if (/(shipped|in progress|ordered|waiting|open|ongoing)/.test(t)) return 'info';
  return 'mut';
}
const pill = (text, tone) => text ? `<span class="pill ${tone || toneFor(text)}">${esc(text)}</span>` : '';

// ---- update-age badge ----
// Pull a date out of a freeform "last update" cell: prefer a leading/any ISO date,
// else an M/D[/YY] token (assume current year; if that lands in the future, use last year).
function parseUpdateDate(text) {
  if (!text) return null;
  const s = String(text);
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) { const d = new Date(+m[1], +m[2] - 1, +m[3]); return isNaN(d.getTime()) ? null : d; }
  m = s.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (m) {
    let y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : new Date().getFullYear();
    let d = new Date(y, +m[1] - 1, +m[2]);
    if (!m[3] && d.getTime() - Date.now() > 7 * 864e5) d = new Date(y - 1, +m[1] - 1, +m[2]);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}
function ageHTML(text) {
  const d = parseUpdateDate(text);
  if (!d) return '';
  let days = Math.floor((Date.now() - d.getTime()) / 864e5);
  if (days < 0) days = 0;
  const label = days === 0 ? 'today' : days + 'd ago';
  const rel = days === 0 ? 'today' : (days + ' day' + (days === 1 ? '' : 's') + ' ago');
  const cls = days >= 14 ? 'stale' : (days >= 7 ? 'aging' : 'fresh');
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `<span class="agepill ${cls}" title="Last update: ${iso} (${rel})">${label}</span>`;
}

let BOARD = null;
let WIZARD_OPEN = false;
const canEdit = () => BOARD && BOARD.role === 'editor';
const dbEdit = () => canEdit() && BOARD.settings && BOARD.settings.source_mode === 'database';

function showError(m) { const b = document.getElementById('error'); b.textContent = m || ''; b.hidden = !m; }
function alertLine(m) { const b = document.getElementById('error'); b.style.color = 'var(--good)'; b.textContent = m; b.hidden = false; setTimeout(() => { b.style.color = ''; b.hidden = true; }, 4000); }
function fmtBytes(n) { if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(0) + ' KB'; return (n / 1048576).toFixed(1) + ' MB'; }

async function api(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) { let d = ''; try { d = (await r.json()).error || ''; } catch (e) {} throw new Error(d || ('HTTP ' + r.status)); }
  return r.json();
}

// ---- favicon: uploaded logo, else an accent-colored initials badge ----
function setFavicon(s) {
  s = s || {};
  const link = document.getElementById('favicon');
  const apple = document.getElementById('favicon-apple');
  if (!link) return;
  if (s.logo_url) { const href = s.logo_url + '?v=' + Date.now(); link.href = href; if (apple) apple.href = href; return; }
  const cs = getComputedStyle(document.documentElement);
  const a = (cs.getPropertyValue('--accent') || '#4f46e5').trim();
  const b = (cs.getPropertyValue('--accent-2') || '#0ea5a3').trim();
  const txt = initials(s.board_name || 'Ops Board');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#g)"/><text x="32" y="33" dy=".35em" text-anchor="middle" font-family="'Space Grotesk',Arial,sans-serif" font-weight="700" font-size="${txt.length > 2 ? 22 : 30}" fill="#ffffff">${esc(txt)}</text></svg>`;
  const href = 'data:image/svg+xml,' + encodeURIComponent(svg);
  link.href = href; if (apple) apple.href = href;
}

// ---- theme ----
function applyTheme(name) {
  const root = document.documentElement;
  if (!name || name === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', name);
  try { localStorage.setItem('ob-theme', name); } catch (e) {}
  if (BOARD && BOARD.settings) setFavicon(BOARD.settings);
}
function initThemeSelect(defaultTheme) {
  const sel = document.getElementById('theme');
  if (!sel.options.length) {
    THEMES.forEach(([v, label]) => { const o = document.createElement('option'); o.value = v; o.textContent = label; sel.appendChild(o); });
    sel.addEventListener('change', () => applyTheme(sel.value));
  }
  let chosen = null; try { chosen = localStorage.getItem('ob-theme'); } catch (e) {}
  chosen = chosen || defaultTheme || 'system';
  sel.value = chosen; applyTheme(chosen);
}

// ---- load / render ----
async function load() {
  if (WIZARD_OPEN) return;
  try {
    BOARD = await api('api/board'); showError('');
    if (BOARD.setup_needed) { renderWizard(BOARD); return; }
    render();
  } catch (e) { showError('Could not load the board: ' + e.message); }
}

function render() {
  const s = BOARD.settings || {};
  document.getElementById('board-name').textContent = s.board_name || 'Ops Board';
  document.title = s.board_name || 'Ops Board';
  const slot = document.getElementById('logo-slot'); slot.innerHTML = '';
  if (s.logo_url) { const img = el('img', 'logo-img'); img.src = s.logo_url + '?v=' + Date.now(); img.alt = ''; slot.appendChild(img); }
  else slot.appendChild(el('span', 'logo', esc(initials(s.board_name || 'Ops Board'))));

  const sub = document.getElementById('sub');
  const when = new Date(BOARD.generatedAt || Date.now()).toLocaleString();
  const src = s.source_link ? `<a href="${esc(s.source_link)}" target="_blank" rel="noopener">data source</a>` : 'data source';
  sub.innerHTML = `${src} · ${esc(s.source_mode || '')} · ${esc(when)}`;

  document.getElementById('who').textContent = BOARD.user ? (BOARD.user + (canEdit() ? '' : ' · view only')) : (canEdit() ? '' : 'view only');
  document.getElementById('settings-btn').hidden = !BOARD.owner;
  initThemeSelect(s.default_theme);
  setFavicon(s);
  renderSections();
  document.getElementById('foot').innerHTML = canEdit()
    ? 'Changes you make here are saved to the data source.'
    : 'You have view-only access.';
}

function sectionShell(lane) {
  const sec = el('div', 'section'); sec.dataset.key = lane.key;
  const head = el('div', 'section-head');
  if (canEdit()) head.appendChild(el('span', 'grip', '&#8942;&#8942;'));
  head.appendChild(el('h2', null, esc(lane.title)));
  if (dbEdit()) { const add = el('button', 'addbtn', '+ Add'); add.addEventListener('click', () => openCardEditor(lane.key, null)); head.appendChild(add); }
  sec.appendChild(head);
  return { sec, head };
}

function makeSortable(list, group, moveUrl, stampUrl) {
  if (!canEdit() || typeof Sortable === 'undefined') return;
  new Sortable(list, {
    group, animation: 150, ghostClass: 'sortable-ghost', chosenClass: 'sortable-chosen',
    onEnd: (evt) => {
      const id = evt.item.dataset.id; const stage = evt.to.dataset.stage;
      const fromStage = evt.from.dataset.stage;
      if (!stage) return;
      const cid = isNaN(+id) ? id : +id;
      api(moveUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: cid, stage }) })
        .then(async () => {
          showError('');
          // Only offer to stamp when the stage actually changed (not an in-column reorder).
          if (stampUrl && fromStage && fromStage !== stage && confirm('Mark this follow-up as updated today?')) {
            try { await api(stampUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: cid, stage }) }); }
            catch (e) { showError('Date stamp failed: ' + e.message); }
          }
          load();
        })
        .catch((e) => { showError('Move failed: ' + e.message); load(); });
    },
  });
}

function pipeCard(p) {
  const c = el('div', 'card' + (canEdit() ? ' draggable' : '')); c.dataset.id = p.id;
  c.innerHTML = `<div class="code">${esc(p.code)}</div><div class="nm">${esc(p.name)}</div>` + (p.note ? `<div class="nt">${esc(p.note)}</div>` : '');
  if (dbEdit()) c.appendChild(actionsEl('pipeline', p));
  return c;
}
function followRow(f) {
  const r = el('div', 'card' + (canEdit() ? ' draggable' : '')); r.dataset.id = f.id;
  const meta = [f.next, f.updated ? ('Updated ' + f.updated) : ''].filter(Boolean).join(' · ');
  r.innerHTML = `<div class="nm">${esc(f.company)}</div>` + (f.re ? `<div class="nt">${esc(f.re)}</div>` : '') + (meta ? `<div class="nt">${esc(meta)}</div>` : '') + pill(f.status) + ageHTML(f.updated);
  if (dbEdit()) r.appendChild(actionsEl('followups', f));
  return r;
}
function readRow(initial, title, subtitle, meta, status, ageHtml) {
  const r = el('div', 'row');
  r.innerHTML = `<div class="ic">${initial}</div><div class="body"><div class="t">${esc(title)}</div>` + (subtitle ? `<div class="s">${esc(subtitle)}</div>` : '') + (meta ? `<div class="m">${esc(meta)}</div>` : '') + `</div><div class="right">${pill(status)}${ageHtml || ''}</div>`;
  return r;
}

function renderLanePipeline(sec) {
  sec.querySelector('.section-head').insertBefore(el('span', 'c', BOARD.pipeline.length + ''), sec.querySelector('.section-head .hint'));
  if (canEdit() && !dbEdit()) sec.querySelector('.section-head').appendChild(el('span', 'hint', 'drag cards between stages'));
  const cols = el('div', 'cols c3');
  BOARD.stages.pipeline.forEach((stage) => {
    const items = BOARD.pipeline.filter((p) => (STAGE_DOT[p.stage] ? p.stage : 'In Development') === stage);
    const col = el('div', 'col');
    col.innerHTML = `<div class="col-head"><span class="dot" style="background:${STAGE_DOT[stage]}"></span>${esc(stage)}<span class="c">${items.length}</span></div>`;
    const list = el('div', 'cards'); list.dataset.stage = stage;
    items.forEach((p) => list.appendChild(pipeCard(p)));
    col.appendChild(list); cols.appendChild(col);
    makeSortable(list, 'pipeline', 'api/pipeline/move');
  });
  sec.appendChild(cols);
}
function renderLaneFollowups(sec) {
  if (canEdit() && !dbEdit()) sec.querySelector('.section-head').appendChild(el('span', 'hint', 'drag to close'));
  const cols = el('div', 'cols c2');
  BOARD.stages.followup.forEach((stage) => {
    const box = el('div', 'col'); box.innerHTML = `<div class="col-head">${esc(stage)}<span class="c">${BOARD.followups.filter((f) => f.stage === stage).length}</span></div>`;
    const list = el('div', 'cards'); list.dataset.stage = stage;
    BOARD.followups.filter((f) => f.stage === stage).forEach((f) => list.appendChild(followRow(f)));
    box.appendChild(list); cols.appendChild(box);
    makeSortable(list, 'fu', 'api/followup/move', 'api/followup/stamp');
  });
  sec.appendChild(cols);
}
function renderLaneRead(sec, key) {
  const wrap = el('div', 'cards');
  const data = BOARD[key] || [];
  if (!data.length) { wrap.appendChild(el('div', 'empty', key === 'orders' ? '<div class="big">All caught up</div>Nothing to pack.' : 'Nothing here.')); sec.appendChild(wrap); return; }
  data.forEach((item) => {
    let r;
    if (key === 'shipments') r = readRow(initials(item.source || item.item), item.item, item.detail, item.updated ? ('Updated ' + item.updated) : '', item.status, ageHTML(item.updated));
    else if (key === 'orders') r = readRow('#', item.order, (item.customer ? item.customer + ' · ' : '') + item.items, item.placed, item.status, ageHTML(item.placed));
    else r = readRow(initials(item.item), item.item, item.detail, item.updated ? ('Updated ' + item.updated) : '', item.status, ageHTML(item.updated));
    if (dbEdit()) r.querySelector('.body').appendChild(actionsEl(key, item));
    wrap.appendChild(r);
  });
  sec.appendChild(wrap);
}

function renderSections() {
  const host = document.getElementById('sections'); host.innerHTML = '';
  const hiddenKeys = (BOARD.lanes || []).filter((l) => l.hidden).map((l) => l.key);
  (BOARD.lanes || []).filter((l) => !l.hidden).forEach((lane) => {
    const { sec } = sectionShell(lane);
    if (lane.key === 'pipeline') renderLanePipeline(sec);
    else if (lane.key === 'followups') renderLaneFollowups(sec);
    else renderLaneRead(sec, lane.key);
    host.appendChild(sec);
  });
  if (canEdit() && typeof Sortable !== 'undefined') {
    new Sortable(host, {
      handle: '.grip', animation: 150, ghostClass: 'sortable-ghost',
      onEnd: () => {
        // hidden sections keep their place at the end so un-hiding is predictable
        const order = [...host.children].map((s) => s.dataset.key).concat(hiddenKeys);
        api('api/lanes/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ order }) })
          .then(() => showError('')).catch((e) => { showError('Reorder failed: ' + e.message); load(); });
      },
    });
  }
}

// ---- card CRUD (database mode) ----
function actionsEl(lane, card) {
  const w = el('div', 'card-actions');
  const ed = el('button', 'mini', 'Edit'); ed.addEventListener('click', (e) => { e.stopPropagation(); openCardEditor(lane, card); });
  const dl = el('button', 'mini danger', 'Delete'); dl.addEventListener('click', (e) => { e.stopPropagation(); doDeleteCard(card.id); });
  w.appendChild(ed); w.appendChild(dl); return w;
}
function doDeleteCard(id) {
  if (!confirm('Delete this card?')) return;
  api('api/cards/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    .then(() => load()).catch((e) => showError('Delete failed: ' + e.message));
}
function openCardEditor(lane, card) {
  const ov = el('div', 'overlay');
  const fields = LANE_FIELDS[lane] || [];
  const stageList = LANE_STAGE[lane] ? (BOARD.stages[LANE_STAGE[lane]] || []) : null;
  const val = (k) => esc((card && card[k] != null) ? card[k] : '');
  const inputs = fields.map(([k, label]) => `<div class="field"><label>${esc(label)}</label><input data-k="${k}" value="${val(k)}"></div>`).join('');
  const stageSel = stageList ? `<div class="field"><label>Stage</label><select data-stage>${stageList.map((s) => `<option${(card && card.stage === s) ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></div>` : '';
  ov.innerHTML = `<div class="modal"><div class="modal-head"><h2>${card ? 'Edit' : 'Add'} ${esc(lane)} card</h2><button class="x" data-close>&#10005;</button></div>
    <div class="pane active">${inputs}${stageSel}
    <div class="rowline"><button class="pbtn" data-save>${card ? 'Save' : 'Add'}</button><button class="pbtn ghost" data-close>Cancel</button></div></div></div>`;
  document.body.appendChild(ov);
  const close = () => ov.remove();
  ov.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  ov.querySelector('[data-save]').addEventListener('click', async () => {
    const vals = {}; ov.querySelectorAll('[data-k]').forEach((i) => { vals[i.dataset.k] = i.value.trim(); });
    const stage = stageList ? ov.querySelector('[data-stage]').value : '';
    let data;
    if (lane === 'pipeline') data = { name: vals.name || '', note: vals.note || '' };
    else if (lane === 'followups') data = { company: vals.company || '', re: vals.re || '', status: vals.status || '', next: vals.next || '', updated: vals.updated || '' };
    else { data = {}; fields.forEach(([k]) => { data[k] = vals[k] || ''; }); }
    const payload = { lane, code: lane === 'pipeline' ? (vals.code || '') : '', stage, data };
    try {
      if (card) await api('api/cards/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: card.id, ...payload }) });
      else await api('api/cards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      close(); load();
    } catch (e) { showError('Save failed: ' + e.message); }
  });
}

// ---- first-run setup wizard ----
const SOURCE_RADIOS = `
  <label class="radio"><input type="radio" name="src" value="blank" checked> <span><b>Database</b> — start blank, add cards on the board</span></label>
  <label class="radio"><input type="radio" name="src" value="import"> <span><b>Database</b> — import data (Google Sheet, Excel, or CSV)</span></label>
  <label class="radio"><input type="radio" name="src" value="sheet"> <span><b>Google Sheet</b> — connect an existing sheet</span></label>
  <label class="radio"><input type="radio" name="src" value="create"> <span><b>Google Sheet</b> — create a new one for me</span></label>`;

function renderWizard(info) {
  WIZARD_OPEN = true;
  const ov = document.getElementById('settings-overlay');
  ov.hidden = false;
  if (!info.user) {
    ov.innerHTML = '<div class="modal"><div class="modal-head"><h2>Set up this board</h2></div><div class="note">Sign in through your proxy first — the first person to sign in becomes the owner.</div></div>';
    return;
  }
  const themeOpts = THEMES.map(([v, l]) => `<option value="${v}"${v === 'system' ? ' selected' : ''}>${l}</option>`).join('');
  ov.innerHTML = `
  <div class="modal">
    <div class="modal-head"><h2>Welcome — set up your board</h2></div>
    <div class="pane active">
      <div class="note">Signed in as <b>${esc(info.user)}</b>. Finishing makes you the owner.</div>
      <div class="field"><label>Board name</label><input id="w-name" value="Ops Board"></div>
      <div class="field"><label>Theme</label><select id="w-theme">${themeOpts}</select></div>
      <div class="field"><label>Data source</label><div class="radios">${SOURCE_RADIOS}</div></div>
      <div class="field" data-when="sheet" hidden><label>Google Sheet link or ID</label><input id="w-sheet" placeholder="https://docs.google.com/spreadsheets/d/…"></div>
      <div class="note" data-when="import" hidden>You'll choose the file or sheet to import right after finishing.</div>
      <div class="field"><label class="chk"><input type="checkbox" id="w-bk" checked> Enable daily database backups (recommended)</label></div>
      <div class="rowline"><button class="pbtn" id="w-finish">Finish setup</button></div>
    </div>
  </div>`;
  const revealer = () => {
    const v = ov.querySelector('input[name=src]:checked').value;
    ov.querySelectorAll('[data-when]').forEach((n) => { n.hidden = n.dataset.when !== v; });
  };
  ov.querySelectorAll('input[name=src]').forEach((r) => r.addEventListener('change', revealer)); revealer();
  ov.querySelector('#w-theme').addEventListener('change', (e) => applyTheme(e.target.value));
  ov.querySelector('#w-finish').addEventListener('click', async () => {
    const kindSel = ov.querySelector('input[name=src]:checked').value;
    const kind = kindSel === 'create' ? 'create-sheet' : kindSel;
    const payload = {
      board_name: ov.querySelector('#w-name').value.trim() || 'Ops Board',
      default_theme: ov.querySelector('#w-theme').value,
      source: { kind, sheet_url: (ov.querySelector('#w-sheet') || {}).value || '' },
      backup: ov.querySelector('#w-bk').checked ? { enabled: true } : {},
    };
    if (kind === 'sheet' && !payload.source.sheet_url.trim()) { showError('Enter a Google Sheet link or ID.'); return; }
    try {
      const r = await api('api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      WIZARD_OPEN = false; ov.hidden = true; ov.innerHTML = '';
      if (r.sheet_url) { alertLine('New Google Sheet created & connected.'); window.open(r.sheet_url, '_blank'); }
      await load();
      if (kindSel === 'import') { alertLine('Board ready — now pick what to import.'); openSettings('source'); }
    } catch (e) { showError('Setup failed: ' + e.message); }
  });
}

// ---- settings modal ----
async function openSettings(focusPane) {
  const ov = document.getElementById('settings-overlay');
  ov.hidden = false; ov.innerHTML = '<div class="modal"><div class="note">Loading…</div></div>';
  let data, bk;
  try { [data, bk] = await Promise.all([api('api/settings'), api('api/backups')]); }
  catch (e) { ov.innerHTML = `<div class="modal"><div class="note">Couldn't load settings: ${esc(e.message)}</div></div>`; return; }
  const s = data.settings;
  const themeOpts = THEMES.map(([v, l]) => `<option value="${v}"${v === s.default_theme ? ' selected' : ''}>${l}</option>`).join('');
  const li = data.lastImport;
  const lanesHtml = (data.lanes || []).map((l) => `<div class="lane-row" data-lane="${esc(l.key)}">
      <input type="checkbox" class="lane-show"${l.hidden ? '' : ' checked'} title="Show this section">
      <input class="lane-title" maxlength="60" value="${esc(l.title)}" aria-label="Name for ${esc(l.key)} section">
    </div>`).join('');

  // owners + grants
  const envOwners = (data.owners && data.owners.env) || [];
  const managed = (data.owners && data.owners.managed) || [];
  const ownersHtml =
    envOwners.map((e) => `<div class="acc-row"><span class="em">${esc(e)}</span><span class="rl owner">owner · config</span></div>`).join('') +
    managed.map((o) => `<div class="acc-row"><span class="em">${esc(o.email)}</span><span class="rl owner">owner</span><button class="x" data-owner="${esc(o.email)}" title="Remove owner">&#10005;</button></div>`).join('');
  const grantsHtml = (data.access || []).map((a) => `<div class="acc-row"><span class="em">${esc(a.email)}</span><span class="rl ${a.role === 'editor' ? 'editor' : 'viewer'}">${esc(a.role)}</span><button class="x" data-email="${esc(a.email)}" title="Remove">&#10005;</button></div>`).join('') || '<div class="note">No one added yet. Everyone who can sign in is a viewer by default.</div>';

  const srcSummary = s.source_mode === 'database'
    ? 'Database (SQLite on this server)'
    : ('Google Sheet' + (s.source_link ? ` · <a href="${esc(s.source_link)}" target="_blank" rel="noopener">open</a>` : ''));

  const backupsHtml = (bk.backups || []).length
    ? bk.backups.map((b) => `<div class="acc-row"><span class="em">${esc(b.name)}</span><span class="note">${fmtBytes(b.size)} · ${esc(new Date(b.mtime).toLocaleString())}</span><button class="mini" data-dl="${esc(b.name)}">Download</button></div>`).join('')
    : '<div class="note">No backups yet.</div>';

  ov.innerHTML = `
  <div class="modal">
    <div class="modal-head"><h2>Settings</h2><button class="x" id="set-close">&#10005;</button></div>
    <div class="tabs">
      <button class="tab active" data-pane="general">General</button>
      <button class="tab" data-pane="source">Data source</button>
      <button class="tab" data-pane="access">Access</button>
      <button class="tab" data-pane="backup">Backups</button>
    </div>

    <div class="pane active" data-pane="general">
      <div class="field"><label>Board name</label><input id="f-name" value="${esc(s.board_name)}"></div>
      <div class="field"><label>Default theme</label><select id="f-theme">${themeOpts}</select></div>
      <div class="field"><label>Logo ${s.has_logo ? '(set)' : ''}</label>
        <div class="rowline"><input type="file" id="f-logo" accept="image/png,image/jpeg,image/svg+xml,image/webp">
        <button class="pbtn ghost" id="logo-remove" type="button">Remove</button></div>
        <div class="hint">png / jpg / svg / webp, max 1 MB. Also used as the browser tab icon.</div>
      </div>
      <div class="field"><label>Sections</label>
        <div class="lane-set">${lanesHtml}</div>
        <div class="hint">Rename a section or untick it to hide it. Leave a name blank to go back to the default. Hidden sections keep their cards.</div>
      </div>
      <div class="rowline"><button class="pbtn" id="save-general" type="button">Save</button></div>
    </div>

    <div class="pane" data-pane="source">
      <div class="note">Current source: <b>${srcSummary}</b></div>
      <div class="field"><label>Set or switch the data source</label><div class="radios">${SOURCE_RADIOS}</div></div>
      <div class="field" data-when="sheet" hidden><label>Google Sheet link or ID</label><input id="src-sheet" value="${esc(s.source_sheet_id)}" placeholder="https://docs.google.com/spreadsheets/d/…"></div>
      <div class="field" data-when="import" hidden><label>Import source (replaces all database data)</label>
        <div class="rowline">
          <select id="imp-type"><option value="google">Google Sheet</option><option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV (one lane)</option></select>
          <input id="imp-sheet" placeholder="Sheet link / ID (blank = current)" style="flex:1;min-width:150px;background:var(--surface-2);border:1px solid var(--border);border-radius:9px;padding:9px 11px;color:var(--fg)">
          <select id="imp-lane" hidden><option value="pipeline">pipeline</option><option value="followups">followups</option><option value="shipments">shipments</option><option value="orders">orders</option><option value="admin">admin</option></select>
          <input type="file" id="imp-file" hidden accept=".xlsx,.csv">
        </div>
        <div class="hint">${li ? 'Last import: ' + esc(li.source_type) + ' · ' + esc(new Date(li.ran_at).toLocaleString()) + ' · ' + li.row_count + ' rows.' : 'No imports yet.'}</div>
      </div>
      <div class="rowline"><button class="pbtn" id="src-apply" type="button">Apply</button></div>
    </div>

    <div class="pane" data-pane="access">
      <div class="field"><label>Owners</label>
        <div id="own-list">${ownersHtml || '<div class="note">No owners yet.</div>'}</div>
        <div class="rowline"><input id="own-email" placeholder="owner@example.com" style="flex:1;min-width:160px;background:var(--surface-2);border:1px solid var(--border);border-radius:9px;padding:9px 11px;color:var(--fg)"><button class="pbtn" id="own-add" type="button">Add owner</button></div>
        <div class="hint">Owners can change settings, access, and backups. "config" owners come from the deploy environment.</div>
      </div>
      <div class="field"><label>Editors &amp; viewers</label>
        <div class="note">Editors can change the board; everyone else who can sign in is a viewer.</div>
        <div id="acc-list">${grantsHtml}</div>
        <div class="rowline"><input id="acc-email" placeholder="email@example.com or @domain.com" style="flex:1;min-width:160px;background:var(--surface-2);border:1px solid var(--border);border-radius:9px;padding:9px 11px;color:var(--fg)"><select id="acc-role"><option value="viewer">viewer</option><option value="editor">editor</option></select><button class="pbtn" id="acc-add" type="button">Add</button></div>
      </div>
    </div>

    <div class="pane" data-pane="backup">
      <div class="field"><label class="chk"><input type="checkbox" id="bk-enabled"${bk.enabled ? ' checked' : ''}> Enable scheduled daily backups</label></div>
      <div class="rowline">
        <div class="field"><label>Daily at</label><input id="bk-time" type="time" value="${esc(bk.time || '03:00')}"></div>
        <div class="field"><label>Keep daily</label><input id="bk-daily" type="number" min="0" value="${bk.retain.daily}"></div>
        <div class="field"><label>Keep weekly</label><input id="bk-weekly" type="number" min="0" value="${bk.retain.weekly}"></div>
        <div class="field"><label>Keep monthly</label><input id="bk-monthly" type="number" min="0" value="${bk.retain.monthly}"></div>
      </div>
      <div class="rowline"><button class="pbtn" id="bk-save" type="button">Save schedule</button><button class="pbtn ghost" id="bk-now" type="button">Back up now</button></div>
      <div class="field"><label>Backups on disk</label><div id="bk-list">${backupsHtml}</div>
        <div class="hint">${bk.last ? 'Last backup: ' + esc(new Date(bk.last).toLocaleString()) : 'No automatic backup yet.'} Stored under the data volume (/data/backups).</div>
      </div>
      <div class="field"><label>Restore</label>
        <div class="rowline"><input type="file" id="bk-file" accept=".db"><button class="pbtn danger" id="bk-restore" type="button">Restore from file</button></div>
        <div class="hint">Replaces ALL current data with the uploaded backup. A safety backup is taken first.</div>
      </div>
      <div class="field"><label>Export</label><div class="rowline"><button class="pbtn ghost" id="do-export" type="button">Download current database (.db)</button></div></div>
    </div>
  </div>`;

  // tab switching
  const tabs = ov.querySelectorAll('.tab');
  tabs.forEach((t) => t.addEventListener('click', () => {
    tabs.forEach((x) => x.classList.toggle('active', x === t));
    ov.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === t.dataset.pane));
  }));
  if (focusPane) { const t = [...tabs].find((x) => x.dataset.pane === focusPane); if (t) t.click(); }

  const close = () => { ov.hidden = true; ov.innerHTML = ''; load(); };
  ov.querySelector('#set-close').addEventListener('click', close);
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });

  // General
  ov.querySelector('#save-general').addEventListener('click', async () => {
    try {
      await api('api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ board_name: ov.querySelector('#f-name').value, default_theme: ov.querySelector('#f-theme').value }) });
      const lanes = [...ov.querySelectorAll('.lane-row')].map((r) => ({ key: r.dataset.lane, title: r.querySelector('.lane-title').value, hidden: !r.querySelector('.lane-show').checked }));
      if (lanes.length) await api('api/lanes/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lanes }) });
      const file = ov.querySelector('#f-logo').files[0];
      if (file) { const fd = new FormData(); fd.append('logo', file); await api('api/settings/logo', { method: 'POST', body: fd }); }
      close();
    } catch (e) { showError('Save failed: ' + e.message); }
  });
  ov.querySelector('#logo-remove').addEventListener('click', async () => { try { await api('api/settings/logo/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); close(); } catch (e) { showError(e.message); } });

  // Data source chooser
  const srcReveal = () => { const v = ov.querySelector('input[name=src]:checked').value; ov.querySelectorAll('[data-pane="source"] [data-when]').forEach((n) => { n.hidden = n.dataset.when !== v; }); };
  ov.querySelectorAll('input[name=src]').forEach((r) => r.addEventListener('change', srcReveal)); srcReveal();
  const impType = ov.querySelector('#imp-type'), impFile = ov.querySelector('#imp-file'), impLane = ov.querySelector('#imp-lane'), impSheet = ov.querySelector('#imp-sheet');
  const syncImp = () => { impFile.hidden = impType.value === 'google'; impSheet.hidden = impType.value !== 'google'; impLane.hidden = impType.value !== 'csv'; };
  impType.addEventListener('change', syncImp); syncImp();
  ov.querySelector('#src-apply').addEventListener('click', async () => {
    const v = ov.querySelector('input[name=src]:checked').value;
    try {
      if (v === 'blank') {
        if (!confirm('Start a fresh empty database and switch to Database mode? Existing database cards are cleared.')) return;
        await api('api/source/create-db', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        close();
      } else if (v === 'create') {
        if (!confirm('Create a new formatted Google Sheet (shared to owners) and use it as the source?')) return;
        const r = await api('api/source/create-sheet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        alertLine('Sheet created & set as source.'); window.open(r.url, '_blank'); close();
      } else if (v === 'sheet') {
        const id = ov.querySelector('#src-sheet').value.trim();
        if (!id) { showError('Enter a Google Sheet link or ID.'); return; }
        await api('api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source_mode: 'sheets-live', source_sheet_id: id }) });
        close();
      } else if (v === 'import') {
        await api('api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source_mode: 'database' }) });
        const fd = new FormData(); fd.append('source_type', impType.value);
        if (impType.value === 'google') fd.append('sheet_id', impSheet.value);
        else { const f = impFile.files[0]; if (!f) { showError('Pick a file to import.'); return; } fd.append('file', f); if (impType.value === 'csv') fd.append('lane', impLane.value); }
        const r = await api('api/import', { method: 'POST', body: fd });
        alertLine('Imported ' + r.rows + ' rows.'); close();
      }
    } catch (e) { showError('Apply failed: ' + e.message); }
  });

  // Access — owners
  ov.querySelector('#own-add').addEventListener('click', async () => {
    const email = ov.querySelector('#own-email').value.trim(); if (!email) return;
    try { await api('api/owners', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) }); openSettings('access'); } catch (e) { showError('Add failed: ' + e.message); }
  });
  ov.querySelectorAll('#own-list .x').forEach((b) => b.addEventListener('click', async () => {
    try { await api('api/owners/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: b.dataset.owner }) }); openSettings('access'); } catch (e) { showError('Remove failed: ' + e.message); }
  }));
  // Access — editors/viewers
  ov.querySelector('#acc-add').addEventListener('click', async () => {
    const email = ov.querySelector('#acc-email').value.trim(); const role = ov.querySelector('#acc-role').value;
    if (!email) return;
    try { await api('api/access', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, role }) }); openSettings('access'); } catch (e) { showError('Add failed: ' + e.message); }
  });
  ov.querySelectorAll('#acc-list .x').forEach((b) => b.addEventListener('click', async () => {
    try { await api('api/access/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: b.dataset.email }) }); openSettings('access'); } catch (e) { showError('Remove failed: ' + e.message); }
  }));

  // Backups
  ov.querySelector('#bk-save').addEventListener('click', async () => {
    try {
      await api('api/backups/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        enabled: ov.querySelector('#bk-enabled').checked,
        time: ov.querySelector('#bk-time').value,
        daily: ov.querySelector('#bk-daily').value, weekly: ov.querySelector('#bk-weekly').value, monthly: ov.querySelector('#bk-monthly').value,
      }) });
      alertLine('Backup schedule saved.');
    } catch (e) { showError('Save failed: ' + e.message); }
  });
  ov.querySelector('#bk-now').addEventListener('click', async () => {
    try { const r = await api('api/backups/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); alertLine('Backup done (' + r.name + ').'); openSettings('backup'); } catch (e) { showError('Backup failed: ' + e.message); }
  });
  ov.querySelectorAll('#bk-list [data-dl]').forEach((b) => b.addEventListener('click', () => { window.location.href = 'api/backups/download?name=' + encodeURIComponent(b.dataset.dl); }));
  ov.querySelector('#bk-restore').addEventListener('click', async () => {
    const f = ov.querySelector('#bk-file').files[0];
    if (!f) { showError('Pick a .db backup file.'); return; }
    if (!confirm('Restore from this file? All current data is replaced (a safety backup is taken first).')) return;
    try { const fd = new FormData(); fd.append('file', f); await api('api/backups/restore', { method: 'POST', body: fd }); alertLine('Restored.'); close(); } catch (e) { showError('Restore failed: ' + e.message); }
  });
  ov.querySelector('#do-export').addEventListener('click', () => { window.location.href = 'api/export'; });
}

// ---- controls ----
document.getElementById('brand').addEventListener('click', () => location.reload());
document.getElementById('refresh').addEventListener('click', load);
document.getElementById('settings-btn').addEventListener('click', () => openSettings());

load();
setInterval(load, 120000);
