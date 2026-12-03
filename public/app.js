'use strict';

const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
const initials = (s) => esc(s).replace(/[^A-Za-z0-9 ].*/, '').trim().split(/\s+/).slice(0, 3).map((w) => w[0] || '').join('').toUpperCase() || 'OB';

const THEMES = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark'], ['slate', 'Slate'], ['midnight', 'Midnight'], ['solarized', 'Solarized']];
const STAGE_DOT = { 'Planned': 'var(--faint)', 'In Development': 'var(--accent)', 'Live': 'var(--good)' };

function toneFor(text) {
  const t = (text || '').toLowerCase();
  if (/(await|no tracking|action|overdue|stalled)/.test(t)) return 'warn';
  if (/(closed|declined|resolved|on file|caught up|done|live|for sale)/.test(t)) return 'good';
  if (/(shipped|in progress|ordered|waiting|open|ongoing)/.test(t)) return 'info';
  return 'mut';
}
const pill = (text, tone) => text ? `<span class="pill ${tone || toneFor(text)}">${esc(text)}</span>` : '';

let BOARD = null;
const canEdit = () => BOARD && BOARD.role === 'editor';

function showError(m) { const b = document.getElementById('error'); b.textContent = m || ''; b.hidden = !m; }

async function api(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) { let d = ''; try { d = (await r.json()).error || ''; } catch (e) {} throw new Error(d || ('HTTP ' + r.status)); }
  return r.json();
}

// ---- theme ----
function applyTheme(name) {
  const root = document.documentElement;
  if (!name || name === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', name);
  try { localStorage.setItem('ob-theme', name); } catch (e) {}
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
  try { BOARD = await api('api/board'); showError(''); render(); }
  catch (e) { showError('Could not load the board: ' + e.message); }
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
  sec.appendChild(head);
  return { sec, head };
}

function makeSortable(list, group, moveUrl) {
  if (!canEdit() || typeof Sortable === 'undefined') return;
  new Sortable(list, {
    group, animation: 150, ghostClass: 'sortable-ghost', chosenClass: 'sortable-chosen',
    onEnd: (evt) => {
      const id = evt.item.dataset.id; const stage = evt.to.dataset.stage;
      if (!stage) return;
      api(moveUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: isNaN(+id) ? id : +id, stage }) })
        .then(() => { showError(''); load(); })
        .catch((e) => { showError('Move failed: ' + e.message); load(); });
    },
  });
}

function pipeCard(p) {
  const c = el('div', 'card' + (canEdit() ? ' draggable' : '')); c.dataset.id = p.id;
  c.innerHTML = `<div class="code">${esc(p.code)}</div><div class="nm">${esc(p.name)}</div>` + (p.note ? `<div class="nt">${esc(p.note)}</div>` : '');
  return c;
}
function followRow(f) {
  const r = el('div', 'card' + (canEdit() ? ' draggable' : '')); r.dataset.id = f.id;
  const meta = [f.next, f.updated ? ('Updated ' + f.updated) : ''].filter(Boolean).join(' · ');
  r.innerHTML = `<div class="nm">${esc(f.company)}</div>` + (f.re ? `<div class="nt">${esc(f.re)}</div>` : '') + (meta ? `<div class="nt">${esc(meta)}</div>` : '') + pill(f.status);
  return r;
}
function readRow(initial, title, subtitle, meta, status) {
  const r = el('div', 'row');
  r.innerHTML = `<div class="ic">${initial}</div><div class="body"><div class="t">${esc(title)}</div>` + (subtitle ? `<div class="s">${esc(subtitle)}</div>` : '') + (meta ? `<div class="m">${esc(meta)}</div>` : '') + `</div><div class="right">${pill(status)}</div>`;
  return r;
}

function renderLanePipeline(sec) {
  sec.querySelector('.section-head').insertBefore(el('span', 'c', BOARD.pipeline.length + ''), sec.querySelector('.section-head .hint'));
  if (canEdit()) sec.querySelector('.section-head').appendChild(el('span', 'hint', 'drag cards between stages'));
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
  if (canEdit()) sec.querySelector('.section-head').appendChild(el('span', 'hint', 'drag to close'));
  const cols = el('div', 'cols c2');
  BOARD.stages.followup.forEach((stage) => {
    const box = el('div', 'col'); box.innerHTML = `<div class="col-head">${esc(stage)}<span class="c">${BOARD.followups.filter((f) => f.stage === stage).length}</span></div>`;
    const list = el('div', 'cards'); list.dataset.stage = stage;
    BOARD.followups.filter((f) => f.stage === stage).forEach((f) => list.appendChild(followRow(f)));
    box.appendChild(list); cols.appendChild(box);
    makeSortable(list, 'fu', 'api/followup/move');
  });
  sec.appendChild(cols);
}
function renderLaneRead(sec, key) {
  const wrap = el('div', 'cards');
  const data = BOARD[key] || [];
  if (!data.length) { wrap.appendChild(el('div', 'empty', key === 'orders' ? '<div class="big">All caught up</div>Nothing to pack.' : 'Nothing here.')); sec.appendChild(wrap); return; }
  if (key === 'shipments') data.forEach((s) => wrap.appendChild(readRow(initials(s.source || s.item), s.item, s.detail, s.updated ? ('Updated ' + s.updated) : '', s.status)));
  else if (key === 'orders') data.forEach((o) => wrap.appendChild(readRow('#', o.order, (o.customer ? o.customer + ' · ' : '') + o.items, o.placed, o.status)));
  else data.forEach((a) => wrap.appendChild(readRow(initials(a.item), a.item, a.detail, a.updated ? ('Updated ' + a.updated) : '', a.status)));
  sec.appendChild(wrap);
}

function renderSections() {
  const host = document.getElementById('sections'); host.innerHTML = '';
  (BOARD.lanes || []).forEach((lane) => {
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
        const order = [...host.children].map((s) => s.dataset.key);
        api('api/lanes/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ order }) })
          .then(() => showError('')).catch((e) => { showError('Reorder failed: ' + e.message); load(); });
      },
    });
  }
}

// ---- settings modal ----
async function openSettings() {
  const ov = document.getElementById('settings-overlay');
  ov.hidden = false; ov.innerHTML = '<div class="modal"><div class="note">Loading…</div></div>';
  let data;
  try { data = await api('api/settings'); } catch (e) { ov.innerHTML = `<div class="modal"><div class="note">Couldn't load settings: ${esc(e.message)}</div></div>`; return; }
  const s = data.settings;
  const accList = (data.access || []).map((a) => `<div class="acc-row"><span class="em">${esc(a.email)}</span><span class="rl ${a.role === 'editor' ? 'editor' : 'viewer'}">${esc(a.role)}</span><button class="x" data-email="${esc(a.email)}">&#10005;</button></div>`).join('') || '<div class="note">No one added yet. Everyone who can sign in is a viewer by default.</div>';
  const themeOpts = THEMES.map(([v, l]) => `<option value="${v}"${v === s.default_theme ? ' selected' : ''}>${l}</option>`).join('');
  const li = data.lastImport;
  ov.innerHTML = `
  <div class="modal">
    <div class="modal-head"><h2>Settings</h2><button class="x" id="set-close">&#10005;</button></div>
    <div class="tabs">
      <button class="tab active" data-pane="general">General</button>
      <button class="tab" data-pane="source">Data source</button>
      <button class="tab" data-pane="access">Access</button>
      <button class="tab" data-pane="backup">Backup</button>
    </div>
    <div class="pane active" data-pane="general">
      <div class="field"><label>Board name</label><input id="f-name" value="${esc(s.board_name)}"></div>
      <div class="field"><label>Default theme</label><select id="f-theme">${themeOpts}</select></div>
      <div class="field"><label>Logo ${s.has_logo ? '(set)' : ''}</label>
        <div class="rowline"><input type="file" id="f-logo" accept="image/png,image/jpeg,image/svg+xml,image/webp">
        <button class="pbtn ghost" id="logo-remove" type="button">Remove</button></div>
        <div class="hint">png / jpg / svg / webp, max 1 MB.</div>
      </div>
      <div class="rowline"><button class="pbtn" id="save-general" type="button">Save</button></div>
    </div>
    <div class="pane" data-pane="source">
      <div class="field"><label>Mode</label><select id="f-mode">
        <option value="sheets-live"${s.source_mode === 'sheets-live' ? ' selected' : ''}>Sheets-live (read/write the Google Sheet)</option>
        <option value="database"${s.source_mode === 'database' ? ' selected' : ''}>Database (import into SQLite)</option>
      </select></div>
      <div class="field"><label>Google Sheet ID</label><input id="f-sheet" value="${esc(s.source_sheet_id)}"></div>
      <div class="field"><label>Data-source link</label><input id="f-link" value="${esc(s.source_link)}"><div class="hint">Where the "data source" label points.</div></div>
      <div class="rowline"><button class="pbtn" id="save-source" type="button">Save</button></div>
      <div class="field"><label>Import into the database</label>
        <div class="rowline">
          <select id="imp-type"><option value="google">Google Sheet</option><option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV (one lane)</option></select>
          <select id="imp-lane" hidden><option value="pipeline">pipeline</option><option value="followups">followups</option><option value="shipments">shipments</option><option value="orders">orders</option><option value="admin">admin</option></select>
          <input type="file" id="imp-file" hidden accept=".xlsx,.csv">
          <button class="pbtn" id="do-import" type="button">Import</button>
        </div>
        <div class="hint">${li ? 'Last import: ' + esc(li.source_type) + ' · ' + esc(new Date(li.ran_at).toLocaleString()) + ' · ' + li.row_count + ' rows' : 'No imports yet.'} Import replaces current database data.</div>
      </div>
    </div>
    <div class="pane" data-pane="access">
      <div class="note">Editors can change the board; everyone else who can sign in is a viewer. Owners (set in config): ${esc((data.owners || []).join(', ') || 'none')}.</div>
      <div id="acc-list">${accList}</div>
      <div class="rowline"><input id="acc-email" placeholder="email@example.com or @domain.com" style="flex:1;min-width:160px;background:var(--surface-2);border:1px solid var(--border);border-radius:9px;padding:9px 11px;color:var(--fg)"><select id="acc-role"><option value="viewer">viewer</option><option value="editor">editor</option></select><button class="pbtn" id="acc-add" type="button">Add</button></div>
    </div>
    <div class="pane" data-pane="backup">
      <div class="note">Download a backup of the SQLite database (settings, access, and — in database mode — all card data).</div>
      <div class="rowline"><button class="pbtn" id="do-export" type="button">Download backup (.db)</button></div>
    </div>
  </div>`;

  // tab switching
  ov.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    ov.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    ov.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === t.dataset.pane));
  }));
  const close = () => { ov.hidden = true; ov.innerHTML = ''; load(); };
  ov.querySelector('#set-close').addEventListener('click', close);
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });

  ov.querySelector('#save-general').addEventListener('click', async () => {
    try {
      await api('api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ board_name: ov.querySelector('#f-name').value, default_theme: ov.querySelector('#f-theme').value }) });
      const file = ov.querySelector('#f-logo').files[0];
      if (file) { const fd = new FormData(); fd.append('logo', file); await api('api/settings/logo', { method: 'POST', body: fd }); }
      close();
    } catch (e) { showError('Save failed: ' + e.message); }
  });
  ov.querySelector('#logo-remove').addEventListener('click', async () => { try { await api('api/settings/logo/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); close(); } catch (e) { showError(e.message); } });
  ov.querySelector('#save-source').addEventListener('click', async () => {
    try { await api('api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source_mode: ov.querySelector('#f-mode').value, source_sheet_id: ov.querySelector('#f-sheet').value, source_link: ov.querySelector('#f-link').value }) }); close(); }
    catch (e) { showError('Save failed: ' + e.message); }
  });

  const impType = ov.querySelector('#imp-type'), impFile = ov.querySelector('#imp-file'), impLane = ov.querySelector('#imp-lane');
  const syncImp = () => { impFile.hidden = impType.value === 'google'; impLane.hidden = impType.value !== 'csv'; };
  impType.addEventListener('change', syncImp); syncImp();
  ov.querySelector('#do-import').addEventListener('click', async () => {
    try {
      const fd = new FormData(); fd.append('source_type', impType.value);
      if (impType.value === 'google') fd.append('sheet_id', ov.querySelector('#f-sheet').value);
      else { const f = impFile.files[0]; if (!f) { showError('Pick a file to import.'); return; } fd.append('file', f); if (impType.value === 'csv') fd.append('lane', impLane.value); }
      const r = await api('api/import', { method: 'POST', body: fd });
      showError(''); alertLine('Imported ' + r.rows + ' rows.'); close();
    } catch (e) { showError('Import failed: ' + e.message); }
  });

  ov.querySelector('#acc-add').addEventListener('click', async () => {
    const email = ov.querySelector('#acc-email').value.trim(); const role = ov.querySelector('#acc-role').value;
    if (!email) return;
    try { await api('api/access', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, role }) }); openSettings(); } catch (e) { showError('Add failed: ' + e.message); }
  });
  ov.querySelectorAll('#acc-list .x').forEach((b) => b.addEventListener('click', async () => {
    try { await api('api/access/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: b.dataset.email }) }); openSettings(); } catch (e) { showError('Remove failed: ' + e.message); }
  }));
  ov.querySelector('#do-export').addEventListener('click', () => { window.location.href = 'api/export'; });
}

function alertLine(m) { const b = document.getElementById('error'); b.style.color = 'var(--good)'; b.textContent = m; b.hidden = false; setTimeout(() => { b.style.color = ''; b.hidden = true; }, 4000); }

// ---- controls ----
document.getElementById('brand').addEventListener('click', () => location.reload());
document.getElementById('refresh').addEventListener('click', load);
document.getElementById('settings-btn').addEventListener('click', openSettings);

load();
setInterval(load, 120000);
