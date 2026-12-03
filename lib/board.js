'use strict';

// Normalized board shape returned to the UI (same in both modes):
//   pipeline:  [{ id, code, name, note, stage }]
//   followups: [{ id, company, re, status, next, updated, stage }]
//   shipments: [{ item, source, detail, status, updated }]
//   orders:    [{ order, customer, items, status, placed }]
//   admin:     [{ item, detail, status, updated }]
// In sheets-live mode `id` is the sheet row number; in database mode it's cards.id.

const mapping = require('./mapping');

// sheets-live: raw tab rows -> normalized board (id = sheet row for editable lanes)
function normalizeFromRaw(raw) {
  const b = mapping.assembleBoard(raw);
  return {
    pipeline: b.pipeline.map((p) => ({ id: p.rowNum, code: p.code, name: p.name, note: p.note, stage: p.stage })),
    followups: b.followups.map((f) => ({ id: f.rowNum, company: f.company, re: f.re, status: f.status, next: f.next, updated: f.updated, stage: f.stage })),
    shipments: b.shipments,
    orders: b.orders,
    admin: b.admin,
  };
}

// Flatten an assembled board (from mapping.assembleBoard) into cards rows for DB import.
function boardToCards(assembled) {
  const rows = [];
  (assembled.pipeline || []).forEach((p, i) => rows.push({ lane: 'pipeline', code: p.code || '', stage: p.stage || '', position: i, data: JSON.stringify({ name: p.name, note: p.note }) }));
  (assembled.followups || []).forEach((f, i) => rows.push({ lane: 'followups', code: '', stage: f.stage || '', position: i, data: JSON.stringify({ company: f.company, re: f.re, status: f.status, next: f.next, updated: f.updated }) }));
  (assembled.shipments || []).forEach((s, i) => rows.push({ lane: 'shipments', code: '', stage: '', position: i, data: JSON.stringify(s) }));
  (assembled.orders || []).forEach((o, i) => rows.push({ lane: 'orders', code: '', stage: '', position: i, data: JSON.stringify(o) }));
  (assembled.admin || []).forEach((a, i) => rows.push({ lane: 'admin', code: '', stage: '', position: i, data: JSON.stringify(a) }));
  return rows;
}

// database: cards rows -> normalized board (id = cards.id)
function cardsToBoard(cards) {
  const b = { pipeline: [], followups: [], shipments: [], orders: [], admin: [] };
  for (const c of cards) {
    let d = {};
    try { d = c.data ? JSON.parse(c.data) : {}; } catch (e) { d = {}; }
    if (c.lane === 'pipeline') b.pipeline.push({ id: c.id, code: c.code || '', name: d.name || '', note: d.note || '', stage: c.stage || '' });
    else if (c.lane === 'followups') b.followups.push({ id: c.id, company: d.company || '', re: d.re || '', status: d.status || '', next: d.next || '', updated: d.updated || '', stage: c.stage || '' });
    else if (c.lane === 'shipments') b.shipments.push({ id: c.id, ...d });
    else if (c.lane === 'orders') b.orders.push({ id: c.id, ...d });
    else if (c.lane === 'admin') b.admin.push({ id: c.id, ...d });
  }
  return b;
}

module.exports = { normalizeFromRaw, boardToCards, cardsToBoard };
